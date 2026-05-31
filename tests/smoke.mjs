import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AGENTS, validateAgentGraph } from "../src/platform/agents.mjs";
import { buildExecutionLevels, runWorkflow, selectAgentsForRun } from "../src/platform/orchestrator.mjs";
import { loadRuntimeConfig } from "../src/platform/config.mjs";
import { extractLastJsonBlock, validateFinalSummary } from "../src/platform/summary.mjs";

const graph = validateAgentGraph(AGENTS);
assert.equal(graph.valid, true, graph.errors.join("\n"));

const levels = buildExecutionLevels(AGENTS).map((level) => level.map((agent) => agent.id));
assert.deepEqual(selectAgentsForRun(AGENTS, { startFrom: "validation-plan" }).map((agent) => agent.id), ["validation-plan", "evidence-auditor", "final-decision"]);

assert.deepEqual(levels, [
  ["idea-autopsy", "competitor-teardown", "user-reality"],
  ["attack-plan"],
  ["validation-plan"],
  ["evidence-auditor"],
  ["final-decision"],
]);

const json = extractLastJsonBlock("hello\n```json\n{\"decision\":\"shrink\",\"confidence\":0.5,\"reality_score\":50,\"next_action\":\"test\",\"core_risk\":\"risk\",\"mvp\":\"mvp\",\"top_risks\":[\"a\"]}\n```\n");
assert.equal(validateFinalSummary(json).valid, true);

const tmp = await mkdtemp(path.join(os.tmpdir(), "reality-check-"));
try {
  await mkdir(path.join(tmp, "inputs"), { recursive: true });
  await mkdir(path.join(tmp, "competitors"), { recursive: true });
  await mkdir(path.join(tmp, "research"), { recursive: true });
  await writeFile(path.join(tmp, "inputs", "idea.md"), "# Idea\n\nA narrow product idea with a target user and measurable pain.", "utf8");
  await writeFile(path.join(tmp, "constraints.md"), "# Constraints\n\n- Two weeks\n- Low budget\n- Solo builder\n", "utf8");
  const config = loadRuntimeConfig({});
  const run = await runWorkflow(tmp, { offline: true, config, maxPromptChars: 120000 });
  assert.equal(run.status, "offline");
  const runJson = JSON.parse(await readFile(path.join(tmp, "reports", "run.json"), "utf8"));
  assert.equal(runJson.agentResults.length, AGENTS.length);
  const finalReport = await readFile(path.join(tmp, "reports", "07-final-decision.md"), "utf8");
  assert.match(finalReport, /offline packet generated/);
} finally {
  await rm(tmp, { recursive: true, force: true });
}

console.log("smoke tests passed");

