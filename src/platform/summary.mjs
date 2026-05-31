import path from "node:path";
import { AGENTS } from "./agents.mjs";
import { REPORTS_DIR } from "./config.mjs";
import { ensureDir, listMarkdownFiles, pathExists, readOptional, writeJson, wordCount, relativeToRoot, relativeToWorkspace } from "./files.mjs";
import { renderPortfolioDashboard, renderPortfolioHtml, renderWorkspaceDashboard, renderWorkspaceHtml } from "./views.mjs";
import { validateWorkspaceOrThrow } from "./orchestrator.mjs";
import { promises as fs } from "node:fs";

export async function summarizeWorkspace(workspace) {
  await validateWorkspaceOrThrow(workspace);
  const reportsDir = path.join(workspace, "reports");
  await ensureDir(reportsDir);
  const summary = await buildWorkspaceSummary(workspace);
  await writeJson(path.join(reportsDir, "summary.json"), summary);
  await fs.writeFile(path.join(reportsDir, "dashboard.md"), renderWorkspaceDashboard(summary), "utf8");
  await fs.writeFile(path.join(reportsDir, "dashboard.html"), renderWorkspaceHtml(summary), "utf8");
  return summary;
}

export async function compareWorkspaces(workspaces) {
  if (workspaces.length === 0) throw new Error("No workspaces found to compare.");
  const summaries = [];
  for (const workspace of workspaces) {
    await validateWorkspaceOrThrow(workspace);
    summaries.push(await buildWorkspaceSummary(workspace));
  }
  summaries.sort(compareSummaries);
  await ensureDir(REPORTS_DIR);
  await writeJson(path.join(REPORTS_DIR, "portfolio-summary.json"), summaries);
  await fs.writeFile(path.join(REPORTS_DIR, "portfolio.md"), renderPortfolioDashboard(summaries), "utf8");
  await fs.writeFile(path.join(REPORTS_DIR, "portfolio.html"), renderPortfolioHtml(summaries), "utf8");
  return summaries;
}

export async function buildWorkspaceSummary(workspace) {
  const workspaceName = path.basename(workspace);
  const ideaText = await readFirstExisting([path.join(workspace, "inputs", "idea.md"), path.join(workspace, "brief.md")]);
  const finalReport = await readOptional(path.join(workspace, "reports", "07-final-decision.md"));
  const evidenceReport = await readOptional(path.join(workspace, "reports", "06-evidence-audit.md"));
  const run = await readRun(path.join(workspace, "reports", "run.json"));
  const finalJson = extractLastJsonBlock(finalReport);
  const evidenceJson = extractLastJsonBlock(evidenceReport);
  const fallbackDecision = finalReport ? inferDecisionFromText(finalReport) : "unknown";
  const schema = validateFinalSummary(finalJson);
  return {
    workspace: workspaceName,
    path: workspace,
    generatedAt: new Date().toISOString(),
    idea: extractHeadingSummary(ideaText),
    decision: normalizeDecision(finalJson?.decision) ?? fallbackDecision,
    confidence: normalizeNumber(finalJson?.confidence),
    reality_score: normalizeInteger(finalJson?.reality_score),
    next_action: normalizeString(finalJson?.next_action),
    core_risk: normalizeString(finalJson?.core_risk),
    mvp: normalizeString(finalJson?.mvp),
    top_risks: normalizeStringArray(finalJson?.top_risks),
    evidence: evidenceJson ?? null,
    reports: Object.fromEntries(AGENTS.map((agent) => [agent.id, `reports/${agent.output}`])),
    run,
    schema_validation: schema,
    status: finalJson ? "model_summary" : finalReport ? "unstructured_report" : "missing_final_report",
  };
}

export async function lintWorkspace(workspace) {
  const issues = [];
  const warnings = [];
  const required = [path.join(workspace, "inputs", "idea.md"), path.join(workspace, "constraints.md")];
  for (const file of required) {
    if (!(await pathExists(file))) issues.push(`Missing required file: ${relativeToRoot(file)}`);
  }
  const idea = await readOptional(path.join(workspace, "inputs", "idea.md"));
  const constraints = await readOptional(path.join(workspace, "constraints.md"));
  if (wordCount(idea) < 30) warnings.push("inputs/idea.md is thin; add target user, problem, and why now.");
  if (wordCount(constraints) < 12) warnings.push("constraints.md is thin; add time, budget, technical and go-to-market constraints.");

  const competitorFiles = await listMarkdownFiles(path.join(workspace, "competitors"));
  const researchFiles = await listMarkdownFiles(path.join(workspace, "research"));
  if (competitorFiles.length === 0) warnings.push("No competitor notes found under competitors/.");
  if (researchFiles.length === 0) warnings.push("No user/market research notes found under research/.");

  for (const agent of AGENTS) {
    const report = path.join(workspace, "reports", agent.output);
    if (!(await pathExists(report))) warnings.push(`Missing generated report: ${relativeToWorkspace(workspace, report)}`);
  }
  const summary = await buildWorkspaceSummary(workspace);
  if (!summary.schema_validation.valid) {
    issues.push(...summary.schema_validation.errors.map((error) => `Final summary schema: ${error}`));
  }
  return { workspace, summary, issues, warnings };
}

export function printLintResult(result) {
  const name = path.basename(result.workspace);
  const status = result.issues.length === 0 ? "PASS" : "FAIL";
  console.log(`\n[${status}] ${name}`);
  console.log(`  decision=${result.summary.decision} score=${result.summary.reality_score ?? "n/a"} status=${result.summary.status}`);
  if (result.issues.length > 0) {
    console.log("  Issues:");
    for (const issue of result.issues) console.log(`    - ${issue}`);
  }
  if (result.warnings.length > 0) {
    console.log("  Warnings:");
    for (const warning of result.warnings) console.log(`    - ${warning}`);
  }
}

export function extractLastJsonBlock(markdown) {
  if (!markdown) return null;
  const matches = [...markdown.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  for (const match of matches.reverse()) {
    const raw = match[1]?.trim();
    if (!raw || !raw.startsWith("{")) continue;
    try {
      return JSON.parse(raw);
    } catch {
      continue;
    }
  }
  return null;
}

export function validateFinalSummary(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { valid: false, errors: ["Missing final structured JSON summary."] };
  const errors = [];
  const decisions = ["continue", "shrink", "pivot", "pause", "kill"];
  if (!decisions.includes(value.decision)) errors.push("decision must be one of continue, shrink, pivot, pause, kill.");
  if (typeof value.confidence !== "number" || value.confidence < 0 || value.confidence > 1) errors.push("confidence must be a number between 0 and 1.");
  if (!Number.isInteger(value.reality_score) || value.reality_score < 0 || value.reality_score > 100) errors.push("reality_score must be an integer between 0 and 100.");
  for (const key of ["next_action", "core_risk", "mvp"]) {
    if (typeof value[key] !== "string" || !value[key].trim()) errors.push(`${key} must be a non-empty string.`);
  }
  if (!Array.isArray(value.top_risks) || value.top_risks.length === 0) errors.push("top_risks must be a non-empty string array.");
  else if (value.top_risks.some((item) => typeof item !== "string" || !item.trim())) errors.push("top_risks must contain only non-empty strings.");
  return { valid: errors.length === 0, errors };
}

export function compareSummaries(left, right) {
  const decisionRank = { continue: 5, shrink: 4, pivot: 3, pause: 2, kill: 1, unknown: 0 };
  const leftRank = decisionRank[left.decision] ?? 0;
  const rightRank = decisionRank[right.decision] ?? 0;
  if (rightRank !== leftRank) return rightRank - leftRank;
  return (right.reality_score ?? -1) - (left.reality_score ?? -1);
}

async function readFirstExisting(files) {
  for (const file of files) {
    const content = await readOptional(file);
    if (content) return content;
  }
  return "";
}

async function readRun(file) {
  const raw = await readOptional(file);
  if (!raw.trim()) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

function extractHeadingSummary(markdown) {
  if (!markdown) return "";
  const lines = markdown.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const firstContent = lines.find((line) => !line.startsWith("#") && !line.startsWith("-"));
  return firstContent ?? lines.find((line) => line.startsWith("# "))?.replace(/^#\s+/, "") ?? "";
}

function inferDecisionFromText(text) {
  const lower = text.toLowerCase();
  for (const decision of ["continue", "shrink", "pivot", "pause", "kill"]) {
    if (lower.includes(decision)) return decision;
  }
  return "unknown";
}

function normalizeDecision(value) {
  return ["continue", "shrink", "pivot", "pause", "kill"].includes(value) ? value : null;
}

function normalizeNumber(value) {
  const number = typeof value === "number" ? value : Number.parseFloat(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeInteger(value) {
  const number = typeof value === "number" ? value : Number.parseInt(value, 10);
  return Number.isFinite(number) ? Math.round(number) : null;
}

function normalizeString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

function normalizeStringArray(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim()) : [];
}
