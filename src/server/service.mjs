import { promises as fs } from "node:fs";
import path from "node:path";
import { AGENTS } from "../platform/agents.mjs";
import { REPORTS_DIR, ROOT, WORKSPACES_DIR, loadRuntimeConfig } from "../platform/config.mjs";
import { appendAudit, readAudit } from "../platform/audit.mjs";
import { ensureDir, pathExists, readJsonOptional, readOptional, slugify, writeIfMissing } from "../platform/files.mjs";
import { runWorkflow } from "../platform/orchestrator.mjs";
import { buildWorkspaceSummary, compareWorkspaces, summarizeWorkspace } from "../platform/summary.mjs";
import { getJob, getRun, listJobs, listRuns, pruneStorage, storageStats, upsertJob } from "../platform/storage.mjs";

export class JobQueue {
  constructor() {
    this.jobs = new Map();
    this.queue = [];
    this.active = false;
    this.controllers = new Map();
    this.ready = this.load();
  }

  async enqueue({ workspace, offline = false, startFrom = null, resume = false, sourceJobId = null }) {
    await this.ready;
    const active = this.findActiveWorkspaceJob(workspace);
    if (active) {
      const error = new Error(`Workspace already has active job: ${active.id}`);
      error.code = "WORKSPACE_BUSY";
      error.job = active;
      throw error;
    }
    const id = `job_${new Date().toISOString().replace(/[:.]/g, "-")}_${Math.random().toString(16).slice(2, 8)}`;
    const job = {
      id,
      workspace,
      offline,
      startFrom,
      resume,
      sourceJobId,
      status: "queued",
      createdAt: new Date().toISOString(),
      startedAt: null,
      completedAt: null,
      error: null,
      run: null,
    };
    this.jobs.set(id, job);
    this.queue.push(job);
    await this.persist(job);
    await appendAudit({ type: "job_queued", job: id, workspace, offline, startFrom, resume, sourceJobId });
    this.drain();
    return job;
  }

  async cancel(id) {
    await this.ready;
    const job = this.jobs.get(id) ?? await getJob(id);
    if (!job) return null;
    if (!["queued", "running"].includes(job.status)) return job;
    if (job.status === "queued") {
      this.queue = this.queue.filter((item) => item.id !== id);
      job.status = "canceled";
      job.completedAt = new Date().toISOString();
      job.error = "Canceled before start.";
      this.jobs.set(id, job);
      this.controllers.delete(job.id);
      await this.persist(job);
      await appendAudit({ type: "job_canceled", job: id, workspace: job.workspace, phase: "queued" });
      return job;
    }
    this.controllers.get(id)?.abort();
    await appendAudit({ type: "job_cancel_requested", job: id, workspace: job.workspace });
    return job;
  }

  async get(id) {
    await this.ready;
    return this.jobs.get(id) ?? await getJob(id);
  }

  findActiveWorkspaceJob(workspace) {
    return [...this.jobs.values()].find((job) => job.workspace === workspace && ["queued", "running"].includes(job.status)) ?? null;
  }

  async list() {
    await this.ready;
    return listJobs();
  }

  async load() {
    const stored = await listJobs();
    for (const job of stored) {
      const normalized = { ...job };
      if (normalized.status === "running" || normalized.status === "queued") {
        normalized.status = "interrupted";
        normalized.completedAt = normalized.completedAt ?? new Date().toISOString();
        normalized.error = normalized.error ?? "Server restarted before this job finished.";
        await upsertJob(normalized);
      }
      this.jobs.set(normalized.id, normalized);
    }
  }

  async persist(job = null) {
    if (job) {
      await upsertJob(job);
      return;
    }
    for (const item of this.jobs.values()) await upsertJob(item);
  }

  async drain() {
    if (this.active) return;
    this.active = true;
    try {
      while (this.queue.length > 0) {
        const job = this.queue.shift();
        await this.run(job);
      }
    } finally {
      this.active = false;
    }
  }

  async run(job) {
    const controller = new AbortController();
    this.controllers.set(job.id, controller);
    job.status = "running";
    job.startedAt = new Date().toISOString();
    await this.persist(job);
    await appendAudit({ type: "job_started", job: job.id, workspace: job.workspace });
    try {
      const config = loadRuntimeConfig();
      job.run = await runWorkflow(job.workspace, { offline: job.offline, startFrom: job.startFrom, resume: job.resume, config, maxPromptChars: config.maxPromptChars, signal: controller.signal });
      await summarizeWorkspace(job.workspace);
      job.status = "completed";
      job.completedAt = new Date().toISOString();
      await appendAudit({ type: "job_completed", job: job.id, workspace: job.workspace, run: job.run?.id ?? null });
    } catch (error) {
      if (error?.code === "JOB_CANCELED") {
        job.status = "canceled";
        job.error = "Job canceled.";
        job.completedAt = new Date().toISOString();
        await appendAudit({ type: "job_canceled", job: job.id, workspace: job.workspace, phase: "running" });
      } else {
        job.status = "failed";
        job.error = error instanceof Error ? error.message : String(error);
        job.completedAt = new Date().toISOString();
        await appendAudit({ type: "job_failed", job: job.id, workspace: job.workspace, error: job.error });
      }
    } finally {
      this.controllers.delete(job.id);
      await this.persist(job);
    }
  }
}

export async function listWorkspaces() {
  await ensureDir(WORKSPACES_DIR);
  const entries = await fs.readdir(WORKSPACES_DIR, { withFileTypes: true });
  const workspaces = [];
  for (const entry of entries.filter((item) => item.isDirectory())) {
    const workspace = path.join(WORKSPACES_DIR, entry.name);
    if (!(await isWorkspace(workspace))) continue;
    const summary = await readJsonOptional(path.join(workspace, "reports", "summary.json"));
    const run = await readJsonOptional(path.join(workspace, "reports", "run.json"));
    workspaces.push({
      name: entry.name,
      path: workspace,
      hasSummary: Boolean(summary),
      decision: summary?.decision ?? "unknown",
      reality_score: summary?.reality_score ?? null,
      status: summary?.status ?? "not_summarized",
      lastRun: run?.id ?? null,
      updatedAt: run?.completedAt ?? run?.startedAt ?? null,
    });
  }
  return workspaces.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
}

export async function createWorkspaceFromPayload(payload) {
  const name = slugify(payload?.name ?? "new-idea");
  const workspace = path.join(WORKSPACES_DIR, name);
  await ensureDir(path.join(workspace, "inputs"));
  await ensureDir(path.join(workspace, "competitors"));
  await ensureDir(path.join(workspace, "research"));
  await ensureDir(path.join(workspace, "reports"));
  await writeIfMissing(path.join(workspace, "inputs", "idea.md"), renderIdea(payload));
  await writeIfMissing(path.join(workspace, "constraints.md"), renderConstraints(payload));
  await writeIfMissing(path.join(workspace, "competitors", "competitor-notes.md"), renderNotes("Competitor Notes", payload?.competitors));
  await writeIfMissing(path.join(workspace, "research", "user-quotes.md"), renderNotes("User Research", payload?.research));
  await appendAudit({ type: "workspace_created", workspace, name });
  return { name, path: workspace };
}

export async function getWorkspaceSummary(name) {
  const workspace = resolveWorkspaceName(name);
  if (!(await isWorkspace(workspace))) return null;
  const summaryPath = path.join(workspace, "reports", "summary.json");
  if (await pathExists(summaryPath)) return readJsonOptional(summaryPath);
  return buildWorkspaceSummary(workspace);
}

export async function getWorkspaceFile(name, file) {
  const workspace = resolveWorkspaceName(name);
  if (!(await isWorkspace(workspace))) return null;
  const safe = path.normalize(file).replace(/^([/\\])+/, "");
  const target = path.resolve(workspace, safe);
  if (!target.startsWith(workspace)) return null;
  return readOptional(target);
}

export async function refreshPortfolio() {
  const workspaces = (await listWorkspaces()).map((item) => item.path);
  if (workspaces.length === 0) return [];
  const summaries = await compareWorkspaces(workspaces);
  await appendAudit({ type: "portfolio_refreshed", workspaceCount: workspaces.length });
  return summaries;
}

export async function summarizeWorkspaceByName(name) {
  const workspace = resolveWorkspaceName(name);
  if (!(await isWorkspace(workspace))) return null;
  await appendAudit({ type: "workspace_summarized", workspace });
  return summarizeWorkspace(workspace);
}

export async function listWorkspaceReports(name) {
  const workspace = resolveWorkspaceName(name);
  if (!(await isWorkspace(workspace))) return null;
  const reportsDir = path.join(workspace, "reports");
  if (!(await pathExists(reportsDir))) return [];
  const entries = await fs.readdir(reportsDir, { withFileTypes: true });
  const reports = [];
  for (const entry of entries.filter((item) => item.isFile())) {
    const file = path.join(reportsDir, entry.name);
    const stat = await fs.stat(file);
    reports.push({ name: entry.name, path: `reports/${entry.name}`, size: stat.size, updatedAt: stat.mtime.toISOString() });
  }
  return reports.sort((a, b) => a.name.localeCompare(b.name));
}

export async function exportWorkspaceBundle(name) {
  const workspace = resolveWorkspaceName(name);
  if (!(await isWorkspace(workspace))) return null;
  const files = await collectWorkspaceFiles(workspace);
  const summary = await getWorkspaceSummary(name);
  const bundle = {
    exportedAt: new Date().toISOString(),
    workspace: name,
    path: workspace,
    summary,
    files,
  };
  await appendAudit({ type: "workspace_exported", workspace, fileCount: files.length });
  return bundle;
}

async function collectWorkspaceFiles(workspace) {
  const files = [];
  async function walk(dir) {
    if (!(await pathExists(dir))) return;
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const target = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "_agent-prompts") continue;
        await walk(target);
      } else if (entry.isFile()) {
        const relative = path.relative(workspace, target).replace(/\\/g, "/");
        const stat = await fs.stat(target);
        const textLike = /\.(md|json|txt|html|css|js)$/i.test(entry.name);
        files.push({ path: relative, size: stat.size, updatedAt: stat.mtime.toISOString(), content: textLike ? await fs.readFile(target, "utf8") : null });
      }
    }
  }
  await walk(workspace);
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
export function resolveWorkspaceName(name) {
  return path.join(WORKSPACES_DIR, slugify(name));
}

export async function isWorkspace(workspace) {
  return (await pathExists(path.join(workspace, "inputs", "idea.md"))) && (await pathExists(path.join(workspace, "constraints.md")));
}

export async function platformInfo(queue) {
  const config = loadRuntimeConfig();
  return {
    root: ROOT,
    agents: AGENTS.map(({ id, name, output, dependsOn }) => ({ id, name, output, dependsOn })),
    config: {
      baseUrl: config.baseUrl,
      model: config.model,
      temperature: config.temperature,
      timeoutMs: config.timeoutMs,
      retries: config.retries,
      concurrency: config.concurrency,
      apiKey: config.apiKey ? "set" : "missing",
      apiToken: process.env.REALITY_API_TOKEN ? "set" : "missing",
    },
    jobs: await queue.list(),
    storage: await storageStats(),
  };
}

export async function platformMetrics(queue) {
  const [workspaces, jobs, audit] = await Promise.all([listWorkspaces(), queue.list(), readAudit({ limit: 250 })]);
  const jobStatus = countBy(jobs, (job) => job.status);
  const decisions = countBy(workspaces, (workspace) => workspace.decision ?? "unknown");
  const scores = workspaces.map((workspace) => workspace.reality_score).filter((score) => typeof score === "number");
  return {
    generatedAt: new Date().toISOString(),
    workspaces: {
      total: workspaces.length,
      withSummary: workspaces.filter((workspace) => workspace.hasSummary).length,
      decisions,
      averageRealityScore: scores.length ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null,
    },
    jobs: {
      total: jobs.length,
      status: jobStatus,
      active: jobs.filter((job) => ["queued", "running"].includes(job.status)).length,
      failed: jobs.filter((job) => job.status === "failed").length,
    },
    audit: {
      sampled: audit.length,
      byType: countBy(audit, (event) => event.type ?? "unknown"),
    },
  };
}

function countBy(items, getKey) {
  return items.reduce((acc, item) => {
    const key = getKey(item);
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, {});
}
export async function cancelJob(queue, id) {
  return queue.cancel(id);
}

export async function retryJob(queue, id) {
  const job = await queue.get(id);
  if (!job) return null;
  return queue.enqueue({ workspace: job.workspace, offline: job.offline, startFrom: job.startFrom ?? null, resume: job.resume ?? false, sourceJobId: job.id });
}

export async function rerunWorkspaceFrom(queue, name, { fromAgent, offline = false } = {}) {
  const workspace = resolveWorkspaceName(name);
  if (!(await isWorkspace(workspace))) return null;
  return queue.enqueue({ workspace, offline, startFrom: fromAgent ?? null, resume: false });
}

export async function resumeWorkspace(queue, name, { offline = false } = {}) {
  const workspace = resolveWorkspaceName(name);
  if (!(await isWorkspace(workspace))) return null;
  return queue.enqueue({ workspace, offline, resume: true });
}
export async function jobHistory({ workspace = null, status = null, offline = null, limit = 100 } = {}) {
  return listJobs({ workspace, status, offline, limit });
}

export async function runHistory({ workspace = null, status = null, mode = null, startFrom = null, from = null, to = null, limit = 100 } = {}) {
  return listRuns({ workspace, status, mode, startFrom, from, to, limit });
}

export async function runDetails(id) {
  return getRun(id);
}
export async function pruneHistory(options) {
  const result = await pruneStorage(options);
  await appendAudit({ type: "storage_pruned", before: result.before, after: result.after });
  return result;
}

export async function auditEvents(options) {
  return readAudit(options);
}

function renderIdea(payload = {}) {
  return `# Idea\n\n${payload.idea || "Describe the project in one sharp paragraph."}\n\n## Target Users\n\n${payload.targetUsers || "- "}\n\n## Problem\n\n${payload.problem || ""}\n\n## Initial Features\n\n${list(payload.features)}\n\n## Why This Might Matter\n\n${payload.why || ""}\n`;
}

function renderConstraints(payload = {}) {
  return `# Constraints\n\n${list(payload.constraints || ["Time budget:", "Money budget:", "Technical preferences:", "Things to avoid:"])}\n`;
}

function renderNotes(title, value) {
  return `# ${title}\n\n${list(value)}\n`;
}

function list(value) {
  if (Array.isArray(value)) return value.map((item) => `- ${String(item).trim()}`).filter((line) => line !== "-").join("\n") || "- ";
  if (typeof value === "string" && value.trim()) {
    return value.includes("\n") ? value.trim() : value.split(";").map((item) => `- ${item.trim()}`).filter((line) => line !== "-").join("\n");
  }
  return "- ";
}








