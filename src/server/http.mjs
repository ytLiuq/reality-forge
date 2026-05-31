import { createServer } from "node:http";
import { promises as fs } from "node:fs";
import path from "node:path";
import { loadEnvFile } from "../platform/env.mjs";
import { AGENTS, validateAgentGraph } from "../platform/agents.mjs";
import { PROMPT_DIR, ROOT } from "../platform/config.mjs";
import { appendAudit } from "../platform/audit.mjs";
import { pathExists } from "../platform/files.mjs";
import { auditEvents, cancelJob, createWorkspaceFromPayload, exportWorkspaceBundle, getWorkspaceFile, getWorkspaceSummary, JobQueue, jobHistory, listWorkspaceReports, listWorkspaces, platformInfo, platformMetrics, pruneHistory, refreshPortfolio, resolveWorkspaceName, resumeWorkspace, retryJob, rerunWorkspaceFrom, runDetails, runHistory, summarizeWorkspaceByName } from "./service.mjs";

await loadEnvFile();
const queue = new JobQueue();
const PUBLIC_DIR = path.join(ROOT, "public");
const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;

export function createAppServer() {
  return createServer(async (req, res) => {
    const requestId = createRequestId();
    res.setHeader("x-request-id", requestId);
    setCors(req, res);
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    try {
      if (!authorize(req, res)) return;
      await route(req, res, requestId);
    } catch (error) {
      await appendAudit({ type: "http_error", requestId, method: req.method, url: req.url, error: error instanceof Error ? error.message : String(error) });
      const status = error?.statusCode ?? (error?.code === "WORKSPACE_BUSY" ? 409 : 500);
      sendJson(res, status, { error: error instanceof Error ? error.message : String(error), requestId, job: error?.job ?? undefined });
    }
  });
}

async function route(req, res, requestId) {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname === "/api/health") return sendJson(res, 200, { ok: true, time: new Date().toISOString(), requestId });
  if (url.pathname === "/api/ready") return sendJson(res, 200, await readiness(requestId));
  if (url.pathname === "/api/info") return sendJson(res, 200, await platformInfo(queue));
  if (url.pathname === "/api/metrics") return sendJson(res, 200, await platformMetrics(queue));
  if (url.pathname === "/api/history/jobs" && req.method === "GET") {
    const workspaceName = url.searchParams.get("workspace");
    const workspace = workspaceName ? resolveWorkspaceName(workspaceName) : null;
    return sendJson(res, 200, { jobs: await jobHistory({
      workspace,
      status: url.searchParams.get("status"),
      offline: parseOptionalBoolean(url.searchParams.get("offline")),
      limit: Number.parseInt(url.searchParams.get("limit") ?? "100", 10),
    }) });
  }
  if (url.pathname === "/api/history/runs" && req.method === "GET") {
    const workspaceName = url.searchParams.get("workspace");
    const workspace = workspaceName ? resolveWorkspaceName(workspaceName) : null;
    return sendJson(res, 200, { runs: await runHistory({
      workspace,
      status: url.searchParams.get("status"),
      mode: url.searchParams.get("mode"),
      startFrom: url.searchParams.get("startFrom"),
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to"),
      limit: Number.parseInt(url.searchParams.get("limit") ?? "100", 10),
    }) });
  }
  if (url.pathname === "/api/history/prune" && req.method === "POST") {
    const body = await readJson(req);
    return sendJson(res, 200, { result: await pruneHistory({ keepJobs: body?.keepJobs, keepRuns: body?.keepRuns, keepAudit: body?.keepAudit }) });
  }
  const runRoute = url.pathname.match(/^\/api\/history\/runs\/([^/]+)$/);
  if (runRoute && req.method === "GET") {
    const run = await runDetails(runRoute[1]);
    return run ? sendJson(res, 200, { run }) : sendJson(res, 404, { error: "run not found" });
  }
  if (url.pathname === "/api/audit") return sendJson(res, 200, { events: await auditEvents({ limit: Number.parseInt(url.searchParams.get("limit") ?? "100", 10) }) });
  if (url.pathname === "/api/workspaces" && req.method === "GET") return sendJson(res, 200, { workspaces: await listWorkspaces() });
  if (url.pathname === "/api/workspaces" && req.method === "POST") return sendJson(res, 201, { workspace: await createWorkspaceFromPayload(await readJson(req)) });

  const workspaceResume = url.pathname.match(/^\/api\/workspaces\/([^/]+)\/resume$/);
  if (workspaceResume && req.method === "POST") {
    const body = await readJson(req);
    const job = await resumeWorkspace(queue, workspaceResume[1], { offline: Boolean(body?.offline) });
    return job ? sendJson(res, 202, { job }) : sendJson(res, 404, { error: "workspace not found" });
  }

  const workspaceRerun = url.pathname.match(/^\/api\/workspaces\/([^/]+)\/rerun$/);
  if (workspaceRerun && req.method === "POST") {
    const body = await readJson(req);
    const job = await rerunWorkspaceFrom(queue, workspaceRerun[1], { fromAgent: body?.fromAgent ?? null, offline: Boolean(body?.offline) });
    return job ? sendJson(res, 202, { job }) : sendJson(res, 404, { error: "workspace not found" });
  }
const workspaceRun = url.pathname.match(/^\/api\/workspaces\/([^/]+)\/runs$/);
  if (workspaceRun && req.method === "POST") {
    const body = await readJson(req);
    const workspace = resolveWorkspaceName(workspaceRun[1]);
    const job = await queue.enqueue({ workspace, offline: Boolean(body?.offline) });
    return sendJson(res, 202, { job });
  }

  const workspaceSummarize = url.pathname.match(/^\/api\/workspaces\/([^/]+)\/summarize$/);
  if (workspaceSummarize && req.method === "POST") {
    const summary = await summarizeWorkspaceByName(workspaceSummarize[1]);
    return summary ? sendJson(res, 200, { summary }) : sendJson(res, 404, { error: "workspace not found" });
  }

  const workspaceReports = url.pathname.match(/^\/api\/workspaces\/([^/]+)\/reports$/);
  if (workspaceReports && req.method === "GET") {
    const reports = await listWorkspaceReports(workspaceReports[1]);
    return reports ? sendJson(res, 200, { reports }) : sendJson(res, 404, { error: "workspace not found" });
  }

  const workspaceExport = url.pathname.match(/^\/api\/workspaces\/([^/]+)\/export$/);
  if (workspaceExport && req.method === "GET") {
    const bundle = await exportWorkspaceBundle(workspaceExport[1]);
    return bundle ? sendJson(res, 200, { bundle }) : sendJson(res, 404, { error: "workspace not found" });
  }

  const workspaceSummary = url.pathname.match(/^\/api\/workspaces\/([^/]+)\/summary$/);
  if (workspaceSummary && req.method === "GET") {
    const summary = await getWorkspaceSummary(workspaceSummary[1]);
    return summary ? sendJson(res, 200, { summary }) : sendJson(res, 404, { error: "workspace not found" });
  }

  const workspaceFile = url.pathname.match(/^\/api\/workspaces\/([^/]+)\/files\/(.+)$/);
  if (workspaceFile && req.method === "GET") {
    const content = await getWorkspaceFile(workspaceFile[1], decodeURIComponent(workspaceFile[2]));
    return content == null ? sendJson(res, 404, { error: "file not found" }) : sendText(res, 200, content, "text/plain; charset=utf-8");
  }

  const jobCancelRoute = url.pathname.match(/^\/api\/jobs\/([^/]+)\/cancel$/);
  if (jobCancelRoute && req.method === "POST") {
    const job = await cancelJob(queue, jobCancelRoute[1]);
    return job ? sendJson(res, 202, { job }) : sendJson(res, 404, { error: "job not found" });
  }
  const jobRetryRoute = url.pathname.match(/^\/api\/jobs\/([^/]+)\/retry$/);
  if (jobRetryRoute && req.method === "POST") {
    const job = await retryJob(queue, jobRetryRoute[1]);
    return job ? sendJson(res, 202, { job }) : sendJson(res, 404, { error: "job not found" });
  }
const jobRoute = url.pathname.match(/^\/api\/jobs\/([^/]+)$/);
  if (jobRoute && req.method === "GET") {
    const job = await queue.get(jobRoute[1]);
    return job ? sendJson(res, 200, { job }) : sendJson(res, 404, { error: "job not found" });
  }
  if (url.pathname === "/api/jobs" && req.method === "GET") return sendJson(res, 200, { jobs: await queue.list() });
  if (url.pathname === "/api/portfolio/refresh" && req.method === "POST") return sendJson(res, 200, { summaries: await refreshPortfolio() });

  return serveStatic(req, res, url.pathname);
}

async function readiness(requestId) {
  const graph = validateAgentGraph();
  const prompts = await Promise.all(AGENTS.map(async (agent) => ({ agent: agent.id, ok: await pathExists(path.join(PROMPT_DIR, agent.prompt)) })));
  const writable = await canWrite(path.join(ROOT, "reports"));
  const ok = graph.valid && prompts.every((prompt) => prompt.ok) && writable;
  return { ok, requestId, graph, prompts, writableReports: writable };
}

async function canWrite(dir) {
  try {
    await fs.mkdir(dir, { recursive: true });
    const probe = path.join(dir, `.write-probe-${Date.now()}`);
    await fs.writeFile(probe, "ok", "utf8");
    await fs.unlink(probe);
    return true;
  } catch {
    return false;
  }
}

function parseOptionalBoolean(value) {
  if (value == null || value === "") return null;
  return value === "true" || value === "1";
}

function authorize(req, res) {
  const token = process.env.REALITY_API_TOKEN;
  if (!token) return true;
  const url = req.url ?? "/";
  if (!url.startsWith("/api/")) return true;
  const header = req.headers.authorization ?? "";
  if (header === `Bearer ${token}`) return true;
  sendJson(res, 401, { error: "unauthorized" });
  return false;
}

function setCors(req, res) {
  const allowed = (process.env.REALITY_ALLOWED_ORIGINS ?? "").split(",").map((item) => item.trim()).filter(Boolean);
  const origin = req.headers.origin;
  if (origin && (allowed.includes("*") || allowed.includes(origin))) {
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("vary", "Origin");
    res.setHeader("access-control-allow-headers", "content-type, authorization");
    res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
  }
}

async function serveStatic(req, res, pathname) {
  if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res, 405, { error: "method not allowed" });
  const requested = pathname === "/" ? "/index.html" : pathname;
  const target = path.resolve(PUBLIC_DIR, `.${decodeURIComponent(requested)}`);
  if (!target.startsWith(PUBLIC_DIR)) return sendJson(res, 403, { error: "forbidden" });
  try {
    const content = await fs.readFile(target);
    res.writeHead(200, { "content-type": contentType(target), "cache-control": "no-store" });
    if (req.method !== "HEAD") res.end(content);
    else res.end();
  } catch {
    sendJson(res, 404, { error: "not found" });
  }
}

async function readJson(req) {
  const maxBytes = Number.parseInt(process.env.REALITY_MAX_BODY_BYTES ?? String(DEFAULT_MAX_BODY_BYTES), 10);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const error = new Error(`Request body exceeds ${maxBytes} bytes.`);
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const error = new Error("Invalid JSON request body.");
    error.statusCode = 400;
    throw error;
  }
}

function sendJson(res, status, value) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value, null, 2));
}

function sendText(res, status, value, type) {
  res.writeHead(status, { "content-type": type });
  res.end(value);
}

function createRequestId() {
  return `req_${Date.now().toString(36)}_${Math.random().toString(16).slice(2, 8)}`;
}

function contentType(file) {
  if (file.endsWith(".html")) return "text/html; charset=utf-8";
  if (file.endsWith(".css")) return "text/css; charset=utf-8";
  if (file.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (file.endsWith(".json")) return "application/json; charset=utf-8";
  return "application/octet-stream";
}






