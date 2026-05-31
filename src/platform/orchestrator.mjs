import { promises as fs } from "node:fs";
import path from "node:path";
import { AGENTS, validateAgentGraph } from "./agents.mjs";
import { PROMPT_DIR } from "./config.mjs";
import { ensureDir, pathExists, readOptional, writeJson } from "./files.mjs";
import { callChatCompletion } from "./model.mjs";
import { schemaRepairInstruction, validateAgentSummary } from "./schemas.mjs";
import { extractLastJsonBlock } from "./summary.mjs";
import { upsertRun } from "./storage.mjs";

export async function runWorkflow(workspace, options) {
  throwIfCanceled(options.signal);
  const allAgents = options.agents ?? AGENTS;
  const graph = validateAgentGraph(allAgents);
  if (!graph.valid) throw new Error(`Invalid agent graph:\n${graph.errors.join("\n")}`);
  await validateWorkspaceOrThrow(workspace);
  await ensureDir(path.join(workspace, "reports"));
  const context = await loadWorkspaceContext(workspace, options.maxPromptChars);
  const selectedAgents = selectAgentsForRun(allAgents, options);
  const run = createRunRecord(workspace, { ...options, selectedAgents });
  await writeRunRecord(workspace, run);

  if (options.offline || !options.config.apiKey) {
    await writeOfflinePackets(workspace, context, selectedAgents, run, allAgents);
    await writeReportIndex(workspace, { mode: "offline", agents: selectedAgents, run, allAgents });
    run.status = "offline";
    run.completedAt = new Date().toISOString();
    await writeRunRecord(workspace, run);
    return run;
  }

  const completed = options.resume ? await completedAgentIds(workspace, allAgents) : new Set();
  const runnableAgents = selectedAgents.filter((agent) => !completed.has(agent.id));
  run.events.push({ type: "run_plan", selectedAgents: selectedAgents.map((agent) => agent.id), skippedAgents: [...completed], startFrom: options.startFrom ?? null, resume: Boolean(options.resume), at: new Date().toISOString() });
  await writeRunRecord(workspace, run);

  const levels = buildExecutionLevels(runnableAgents, allAgents);
  for (const [index, level] of levels.entries()) {
    throwIfCanceled(options.signal);
    run.events.push({ type: "level_started", level: index + 1, agents: level.map((agent) => agent.id), at: new Date().toISOString() });
    await writeRunRecord(workspace, run);
    await runLimited(level, options.config.concurrency, async (agent) => {
      throwIfCanceled(options.signal);
      const result = await runAgent(workspace, context, agent, options, run);
      run.agentResults.push(result);
      await writeRunRecord(workspace, run);
    });
  }
  await writeReportIndex(workspace, { mode: "model", agents: selectedAgents, run, allAgents });
  run.status = "completed";
  run.completedAt = new Date().toISOString();
  await writeRunRecord(workspace, run);
  return run;
}

export async function runAgent(workspace, context, agent, options, run) {
  throwIfCanceled(options.signal);
  const startedAt = new Date().toISOString();
  const prompt = await readPrompt(agent.prompt);
  const dependencyReports = await readDependencyReports(workspace, agent.dependsOn ?? [], options.agents ?? AGENTS);
  const task = buildAgentTask({ context, agent, prompt, dependencyReports });
  run.events.push({ type: "agent_started", agent: agent.id, at: startedAt });
  let response = await callChatCompletion(task, options.config, {
    signal: options.signal,
    onRetry: ({ attempt, delay, error }) => {
      run.events.push({ type: "agent_retry", agent: agent.id, attempt, delay, error: error.message, at: new Date().toISOString() });
    },
  });
  let json = extractLastJsonBlock(response.content);
  let validation = validateAgentSummary(agent, json);
  let repaired = false;

  if (!validation.valid && !options.disableRepair) {
    run.events.push({ type: "agent_repair_started", agent: agent.id, errors: validation.errors, at: new Date().toISOString() });
    const repairPrompt = `${task}\n\n## Previous Invalid Report\n\n${response.content}\n\n## Repair Instruction\n\n${schemaRepairInstruction(agent, validation)}`;
    throwIfCanceled(options.signal);
    response = await callChatCompletion(repairPrompt, options.config, {
      signal: options.signal,
      onRetry: ({ attempt, delay, error }) => {
        run.events.push({ type: "agent_repair_retry", agent: agent.id, attempt, delay, error: error.message, at: new Date().toISOString() });
      },
    });
    json = extractLastJsonBlock(response.content);
    validation = validateAgentSummary(agent, json);
    repaired = true;
  }

  const outputPath = path.join(workspace, "reports", agent.output);
  await fs.writeFile(outputPath, response.content, "utf8");
  return {
    agent: agent.id,
    name: agent.name,
    output: `reports/${agent.output}`,
    startedAt,
    completedAt: new Date().toISOString(),
    status: validation.valid ? "completed" : "completed_with_schema_warnings",
    schema: validation,
    model: response.model,
    usage: response.usage,
    attempt: response.attempt,
    repaired,
    responseId: response.responseId,
  };
}

export async function writeOfflinePackets(workspace, context, agents = AGENTS, run = null, allAgents = agents) {
  const promptOut = path.join(workspace, "reports", "_agent-prompts");
  await ensureDir(promptOut);
  for (const agent of agents) {
    const prompt = await readPrompt(agent.prompt);
    const dependencyReports = await readDependencyReports(workspace, agent.dependsOn ?? [], allAgents);
    const task = buildAgentTask({ context, agent, prompt, dependencyReports });
    await fs.writeFile(path.join(promptOut, `${agent.id}.md`), task, "utf8");
    const reportPath = path.join(workspace, "reports", agent.output);
    await fs.writeFile(reportPath, offlineReport(agent), "utf8");
    run?.agentResults.push({ agent: agent.id, name: agent.name, output: `reports/${agent.output}`, status: "offline_packet", schema: { valid: false, errors: ["Offline packet only."] } });
  }
}

export function buildExecutionLevels(agents = AGENTS, allAgents = agents) {
  const remaining = new Map(agents.map((agent) => [agent.id, agent]));
  const runnableIds = new Set(remaining.keys());
  const completed = new Set(allAgents.filter((agent) => !runnableIds.has(agent.id)).map((agent) => agent.id));
  const levels = [];
  while (remaining.size > 0) {
    const ready = [...remaining.values()].filter((agent) => (agent.dependsOn ?? []).every((dep) => completed.has(dep)));
    if (ready.length === 0) throw new Error("Agent graph could not be scheduled. Check for cycles or missing dependencies.");
    levels.push(ready);
    for (const agent of ready) {
      remaining.delete(agent.id);
      completed.add(agent.id);
    }
  }
  return levels;
}

export function selectAgentsForRun(agents = AGENTS, options = {}) {
  if (!options.startFrom) return agents;
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  if (!byId.has(options.startFrom)) throw new Error(`Unknown startFrom agent: ${options.startFrom}`);
  const selected = new Set([options.startFrom]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const agent of agents) {
      if (selected.has(agent.id)) continue;
      if ((agent.dependsOn ?? []).some((dep) => selected.has(dep))) {
        selected.add(agent.id);
        changed = true;
      }
    }
  }
  return agents.filter((agent) => selected.has(agent.id));
}

function throwIfCanceled(signal) {
  if (!signal?.aborted) return;
  const error = new Error("Job canceled.");
  error.code = "JOB_CANCELED";
  throw error;
}

async function completedAgentIds(workspace, agents = AGENTS) {
  const completed = new Set();
  for (const agent of agents) {
    const report = await readOptional(path.join(workspace, "reports", agent.output));
    const validation = validateAgentSummary(agent, extractLastJsonBlock(report));
    if (validation.valid) completed.add(agent.id);
  }
  return completed;
}

export async function validateWorkspaceOrThrow(workspace) {
  const required = [path.join(workspace, "inputs", "idea.md"), path.join(workspace, "constraints.md")];
  for (const file of required) {
    if (!(await pathExists(file))) throw new Error(`Missing required file: ${file}`);
  }
}

export async function loadWorkspaceContext(workspace, maxChars = 120000) {
  const sections = [];
  sections.push(await readNamedFile("constraints.md", path.join(workspace, "constraints.md")));
  sections.push(await readMarkdownDir("inputs", path.join(workspace, "inputs")));
  sections.push(await readMarkdownDir("competitors", path.join(workspace, "competitors")));
  sections.push(await readMarkdownDir("research", path.join(workspace, "research")));
  const context = sections.filter(Boolean).join("\n\n---\n\n");
  if (context.length <= maxChars) return context;
  return `${context.slice(0, maxChars)}\n\n[TRUNCATED: workspace material exceeded ${maxChars} characters.]`;
}

export async function readMarkdownDir(label, dir) {
  if (!(await pathExists(dir))) return "";
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".md")).map((entry) => entry.name).sort();
  const chunks = [];
  for (const file of files) chunks.push(await readNamedFile(`${label}/${file}`, path.join(dir, file)));
  return chunks.join("\n\n");
}

export async function readNamedFile(name, file) {
  if (!(await pathExists(file))) return "";
  const content = await fs.readFile(file, "utf8");
  return `# Source: ${name}\n\n${content.trim()}`;
}

export async function readPrompt(name) {
  return fs.readFile(path.join(PROMPT_DIR, name), "utf8");
}

export async function readDependencyReports(workspace, dependencyIds, agents = AGENTS) {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const chunks = [];
  for (const id of dependencyIds) {
    const agent = byId.get(id);
    if (!agent) continue;
    const file = path.join(workspace, "reports", agent.output);
    if (await pathExists(file)) chunks.push(await readNamedFile(`reports/${agent.output}`, file));
  }
  return chunks.join("\n\n---\n\n");
}

export function buildAgentTask({ context, agent, prompt, dependencyReports }) {
  return `# ${agent.name} Task\n\n${prompt}\n\n## Workspace Material\n\n${context}\n\n${dependencyReports ? `## Prior Reports\n\n${dependencyReports}\n\n` : ""}## Execution Instruction\n\nProduce only the Markdown report for \`${agent.output}\`.\nBe specific, sharp, and evidence-aware.\nUse plain ASCII punctuation and avoid smart quotes, arrows, decorative symbols, or unusual Unicode characters.\nEnd with a \"Structured Summary\" section containing a fenced JSON object.\n`;
}

export async function writeReportIndex(workspace, { mode, agents = AGENTS, run = null, allAgents = AGENTS }) {
  const reportLines = agents.map((agent) => `- [${agent.output}](./${agent.output}) - ${agent.name}`).join("\n");
  const levels = buildExecutionLevels(agents, allAgents).map((level, index) => `${index + 1}. ${level.map((agent) => agent.name).join(", ")}`).join("\n");
  const content = `# Reality Check Report Index\n\nGenerated: ${new Date().toISOString()}\nMode: ${mode}\nRun ID: ${run?.id ?? "n/a"}\n\n## Reports\n\n${reportLines}\n\n## Execution Plan\n\n${levels}\n\n## Report Contract\n\nEach model-backed report should end with a \`Structured Summary\` JSON block so future UI and scoring tools can parse the result.\n`;
  await fs.writeFile(path.join(workspace, "reports", "index.md"), content, "utf8");
}

export async function writeRunRecord(workspace, run) {
  await writeJson(path.join(workspace, "reports", "run.json"), run);
  await upsertRun(run, { workspace });
}

function createRunRecord(workspace, options) {
  return {
    id: `run_${new Date().toISOString().replace(/[:.]/g, "-")}`,
    workspace,
    status: "running",
    mode: options.offline || !options.config.apiKey ? "offline" : "model",
    startedAt: new Date().toISOString(),
    completedAt: null,
    startFrom: options.startFrom ?? null,
    resume: Boolean(options.resume),
    selectedAgents: options.selectedAgents?.map((agent) => agent.id) ?? null,
    config: {
      baseUrl: options.config.baseUrl,
      model: options.config.model,
      temperature: options.config.temperature,
      timeoutMs: options.config.timeoutMs,
      retries: options.config.retries,
      concurrency: options.config.concurrency,
      maxPromptChars: options.config.maxPromptChars,
    },
    agentResults: [],
    events: [],
  };
}

function offlineReport(agent) {
  return `# ${agent.name}\n\nStatus: offline packet generated.\n\nThe executable prompt for this agent is available at:\n\n\`reports/_agent-prompts/${agent.id}.md\`\n\nRun with OPENAI_API_KEY and without --offline to generate the full report.\n`;
}

async function runLimited(items, concurrency, worker) {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    while (queue.length > 0) {
      const item = queue.shift();
      await worker(item);
    }
  });
  await Promise.all(workers);
}

