import { promises as fs } from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import process from "node:process";
import { AGENTS, validateAgentGraph } from "./platform/agents.mjs";
import { loadEnvFile } from "./platform/env.mjs";
import { ROOT, WORKSPACES_DIR, loadRuntimeConfig, resolveWorkspaceArg } from "./platform/config.mjs";
import { ensureDir, pathExists, slugify, writeIfMissing } from "./platform/files.mjs";
import { buildExecutionLevels, runWorkflow, validateWorkspaceOrThrow } from "./platform/orchestrator.mjs";
import { compareWorkspaces, lintWorkspace, printLintResult, summarizeWorkspace } from "./platform/summary.mjs";

export async function main(argv = process.argv.slice(2)) {
  await loadEnvFile();
  const [command, ...args] = argv;
  if (!command || command === "help" || command === "--help") return printHelp();
  if (command === "doctor") return doctor();
  if (command === "init") return initWorkspace(args[0]);
  if (command === "new") return newWorkspaceWizard(args[0]);
  if (command === "validate") return validateWorkspace(resolveWorkspaceArg(args[0]));
  if (command === "plan") return printExecutionPlan();
  if (command === "run") {
    const workspace = resolveWorkspaceArg(args[0]);
    const config = loadRuntimeConfig();
    const run = await runWorkflow(workspace, { offline: args.includes("--offline"), resume: args.includes("--resume"), startFrom: readFlagValue(args, "--from"), config, maxPromptChars: config.maxPromptChars });
    if (run.mode === "offline") {
      console.log(`Offline prompt packets written to ${path.join(workspace, "reports", "_agent-prompts")}`);
      console.log("Set OPENAI_API_KEY and rerun without --offline to generate model-backed reports.");
    } else {
      await summarizeWorkspace(workspace);
      console.log(`Reports written to ${path.join(workspace, "reports")}`);
    }
    return;
  }
  if (command === "summarize") {
    const summary = await summarizeWorkspace(resolveWorkspaceArg(args[0]));
    console.log(`Summary written for ${summary.workspace}.`);
    return;
  }
  if (command === "compare") {
    const explicit = args.filter((arg) => !arg.startsWith("--"));
    const workspaces = explicit.length > 0 ? explicit.map((arg) => resolveWorkspaceArg(arg)) : await listWorkspaceDirs();
    const summaries = await compareWorkspaces(workspaces);
    console.log(`Portfolio report written for ${summaries.length} workspace(s).`);
    return;
  }
  if (command === "lint") return lintCommand(args);
  throw new Error(`Unknown command: ${command}`);
}

function printHelp() {
  console.log(`Reality Check Agent Platform\n\nUsage:\n  node src/run.mjs doctor\n  node src/run.mjs plan\n  node src/run.mjs init <name>\n  node src/run.mjs new [name]\n  node src/run.mjs validate <workspace>\n  node src/run.mjs run <workspace> [--offline] [--resume] [--from <agent-id>]\n  node src/run.mjs summarize <workspace>\n  node src/run.mjs compare [workspace ...]\n  node src/run.mjs lint [workspace] [--strict]\n\nEnvironment for model-backed runs:\n  OPENAI_API_KEY\n  OPENAI_BASE_URL       default: https://api.openai.com/v1\n  REALITY_MODEL         default: gpt-4.1\n  REALITY_TEMPERATURE   default: 0.2\n  REALITY_TIMEOUT_MS    default: 120000\n  REALITY_RETRIES       default: 2\n  REALITY_CONCURRENCY   default: 3\n  REALITY_MAX_PROMPT_CHARS default: 120000\n`);
}

async function doctor() {
  const config = loadRuntimeConfig();
  const graph = validateAgentGraph();
  const promptChecks = await Promise.all(AGENTS.map(async (agent) => ({ agent: agent.id, exists: await pathExists(path.join(ROOT, "prompts", agent.prompt)) })));
  console.log("Reality Check Doctor");
  console.log(`  root=${ROOT}`);
  console.log(`  node=${process.version}`);
  console.log(`  graph=${graph.valid ? "valid" : "invalid"}`);
  for (const error of graph.errors) console.log(`    - ${error}`);
  for (const check of promptChecks) console.log(`  prompt:${check.agent}=${check.exists ? "ok" : "missing"}`);
  console.log(`  model=${config.model}`);
  console.log(`  baseUrl=${config.baseUrl}`);
  console.log(`  apiKey=${config.apiKey ? "set" : "missing"}`);
  if (!graph.valid || promptChecks.some((check) => !check.exists)) process.exitCode = 1;
}

function printExecutionPlan() {
  const graph = validateAgentGraph();
  if (!graph.valid) throw new Error(`Invalid agent graph:\n${graph.errors.join("\n")}`);
  console.log("Execution plan:");
  buildExecutionLevels(AGENTS).forEach((level, index) => {
    console.log(`  ${index + 1}. ${level.map((agent) => agent.id).join(", ")}`);
  });
}

async function initWorkspace(name) {
  if (!name) throw new Error("Provide a workspace name, for example: npm run init -- my-idea");
  const dir = await createWorkspaceScaffold(name);
  console.log(`Created workspace: ${dir}`);
}

async function newWorkspaceWizard(name) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const workspaceName = name || (await ask(rl, "Workspace name", "my-product-idea"));
    const dir = await createWorkspaceScaffold(workspaceName);
    const idea = await ask(rl, "One-sentence idea", "A sharp product idea");
    const targetUsers = await ask(rl, "Target users", "A specific user segment");
    const problem = await ask(rl, "Pain/problem", "The costly problem they have");
    const features = await ask(rl, "Initial features", "Feature 1; Feature 2; Feature 3");
    const constraints = await ask(rl, "Constraints", "Solo developer; 2 weeks; low budget");
    const competitors = await ask(rl, "Known competitors", "Competitor A; Competitor B");
    await fs.writeFile(path.join(dir, "inputs", "idea.md"), `# Idea\n\n${idea}\n\n## Target Users\n\n${targetUsers}\n\n## Problem\n\n${problem}\n\n## Initial Features\n\n${features.split(";").map((item) => `- ${item.trim()}`).filter((line) => line !== "-").join("\n")}\n\n## Why This Might Matter\n\nAdd the strongest reason this should exist.\n`, "utf8");
    await fs.writeFile(path.join(dir, "constraints.md"), `# Constraints\n\n${constraints.split(";").map((item) => `- ${item.trim()}`).filter((line) => line !== "-").join("\n")}\n`, "utf8");
    await fs.writeFile(path.join(dir, "competitors", "competitor-notes.md"), `# Competitor Notes\n\n${competitors.split(";").map((item) => `- ${item.trim()}`).filter((line) => line !== "-").join("\n")}\n`, "utf8");
    console.log(`Created guided workspace: ${dir}`);
  } finally {
    rl.close();
  }
}

async function ask(rl, label, fallback) {
  const answer = await rl.question(`${label} [${fallback}]: `);
  return answer.trim() || fallback;
}

async function createWorkspaceScaffold(name) {
  const dir = path.join(WORKSPACES_DIR, slugify(name));
  await ensureDir(path.join(dir, "inputs"));
  await ensureDir(path.join(dir, "competitors"));
  await ensureDir(path.join(dir, "research"));
  await ensureDir(path.join(dir, "reports"));
  await writeIfMissing(path.join(dir, "inputs", "idea.md"), `# Idea\n\nDescribe the project in one sharp paragraph.\n\n## Target Users\n\n- \n\n## Initial Features\n\n- \n\n## Why This Might Matter\n\n\n`);
  await writeIfMissing(path.join(dir, "constraints.md"), `# Constraints\n\n- Solo developer.\n- Time budget:\n- Money budget:\n- Technical preferences:\n- Things to avoid:\n`);
  await writeIfMissing(path.join(dir, "competitors", "competitor-notes.md"), `# Competitor Notes\n\nAdd competitor links, homepage copy, pricing, user reviews, or your manual notes.\n`);
  await writeIfMissing(path.join(dir, "research", "user-quotes.md"), `# User Quotes\n\nAdd interviews, sales notes, support tickets, survey data, or objections.\n`);
  return dir;
}

async function validateWorkspace(workspace) {
  try {
    await validateWorkspaceOrThrow(workspace);
    console.log(`Workspace looks ready: ${workspace}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

async function lintCommand(args) {
  const strict = args.includes("--strict");
  const target = args.find((arg) => !arg.startsWith("--"));
  const workspaces = target ? [resolveWorkspaceArg(target)] : await listWorkspaceDirs();
  if (workspaces.length === 0) throw new Error("No valid workspaces found to lint.");
  let issueCount = 0;
  for (const workspace of workspaces) {
    const result = await lintWorkspace(workspace);
    issueCount += result.issues.length;
    printLintResult(result);
  }
  if (strict && issueCount > 0) process.exitCode = 1;
}

async function listWorkspaceDirs() {
  if (!(await pathExists(WORKSPACES_DIR))) return [];
  const entries = await fs.readdir(WORKSPACES_DIR, { withFileTypes: true });
  const valid = [];
  for (const entry of entries.filter((item) => item.isDirectory())) {
    const workspace = path.join(WORKSPACES_DIR, entry.name);
    if ((await pathExists(path.join(workspace, "inputs", "idea.md"))) && (await pathExists(path.join(workspace, "constraints.md")))) valid.push(workspace);
  }
  return valid;
}



function readFlagValue(args, flag) {
  const index = args.indexOf(flag);
  if (index === -1) return null;
  return args[index + 1] && !args[index + 1].startsWith("--") ? args[index + 1] : null;
}
