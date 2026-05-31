import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import path from "node:path";
import { createAppServer } from "../src/server/http.mjs";
import { WORKSPACES_DIR } from "../src/platform/config.mjs";

const workspaceName = `server-test-${Date.now()}`;
const workspacePath = path.join(WORKSPACES_DIR, workspaceName);
const server = createAppServer();
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
const base = `http://127.0.0.1:${address.port}`;
try {
  const health = await getJson(`${base}/api/health`);
  assert.equal(health.ok, true);

  const ready = await getJson(`${base}/api/ready`);
  assert.equal(ready.ok, true);

  const metrics = await getJson(`${base}/api/metrics`);
  assert.equal(typeof metrics.workspaces.total, "number");

  const jobsBefore = await getJson(`${base}/api/history/jobs`);
  assert.equal(Array.isArray(jobsBefore.jobs), true);

  const info = await getJson(`${base}/api/info`);
  assert.equal(Array.isArray(info.agents), true);
  assert.equal(info.agents.length > 0, true);

  const workspaces = await getJson(`${base}/api/workspaces`);
  assert.equal(Array.isArray(workspaces.workspaces), true);

  const create = await postJson(`${base}/api/workspaces`, {
    name: workspaceName,
    idea: "A server-side test workspace for platform verification.",
    constraints: ["Local test", "No model call"],
  });
  assert.equal(create.workspace.name, workspaceName);

  const job = await postJson(`${base}/api/workspaces/${workspaceName}/runs`, { offline: true });
  assert.equal(["queued", "running", "completed"].includes(job.job.status), true);

  await waitFor(async () => {
    const current = await getJson(`${base}/api/jobs/${job.job.id}`);
    return current.job.status === "completed";
  });

  const historyJobs = await getJson(`${base}/api/history/jobs`);
  assert.equal(historyJobs.jobs.some((item) => item.id === job.job.id), true);

  const runs = await getJson(`${base}/api/history/runs?workspace=${workspaceName}`);
  assert.equal(Array.isArray(runs.runs), true);
  assert.equal(runs.runs.length > 0, true);
  const filteredRuns = await getJson(`${base}/api/history/runs?workspace=${workspaceName}&mode=offline&status=offline`);
  assert.equal(filteredRuns.runs.every((item) => item.mode === "offline" && item.status === "offline"), true);

  const runDetails = await getJson(`${base}/api/history/runs/${runs.runs[0].id}`);
  assert.equal(runDetails.run.id, runs.runs[0].id);

  const resumeJob = await postJson(`${base}/api/workspaces/${workspaceName}/resume`, { offline: true });
  assert.equal(["queued", "running", "completed"].includes(resumeJob.job.status), true);

  await waitFor(async () => {
    const current = await getJson(`${base}/api/jobs/${resumeJob.job.id}`);
    return current.job.status === "completed";
  });

  const rerunJob = await postJson(`${base}/api/workspaces/${workspaceName}/rerun`, { offline: true, fromAgent: "validation-plan" });
  assert.equal(rerunJob.job.startFrom, "validation-plan");

  await waitFor(async () => {
    const current = await getJson(`${base}/api/jobs/${rerunJob.job.id}`);
    return current.job.status === "completed";
  });
  const fromValidationRuns = await getJson(`${base}/api/history/runs?workspace=${workspaceName}&startFrom=validation-plan`);
  assert.equal(fromValidationRuns.runs.some((item) => item.startFrom === "validation-plan"), true);

  const retryJob = await postJson(`${base}/api/jobs/${job.job.id}/retry`, {});
  assert.equal(retryJob.job.sourceJobId, job.job.id);

  await waitFor(async () => {
    const current = await getJson(`${base}/api/jobs/${retryJob.job.id}`);
    return current.job.status === "completed";
  });

  const cancelCompleted = await postJson(`${base}/api/jobs/${job.job.id}/cancel`, {});
  assert.equal(cancelCompleted.job.status, "completed");

  const pruned = await postJson(`${base}/api/history/prune`, { keepJobs: 1000, keepRuns: 1000, keepAudit: 1000 });
  assert.equal(typeof pruned.result.before.jobs, "number");
  assert.equal(typeof pruned.result.after.runs, "number");

  const reports = await getJson(`${base}/api/workspaces/${workspaceName}/reports`);
  assert.equal(Array.isArray(reports.reports), true);

  const bundle = await getJson(`${base}/api/workspaces/${workspaceName}/export`);
  assert.equal(bundle.bundle.workspace, workspaceName);
  assert.equal(Array.isArray(bundle.bundle.files), true);

  const audit = await getJson(`${base}/api/audit`);
  assert.equal(Array.isArray(audit.events), true);

  const oversized = await fetch(`${base}/api/workspaces`, { method: "POST", headers: { "content-type": "application/json" }, body: "x".repeat(1024 * 1024 + 2) });
  assert.equal(oversized.status, 413);
} finally {
  await new Promise((resolve) => server.close(resolve));
  await rm(workspacePath, { recursive: true, force: true });
}

process.env.REALITY_API_TOKEN = "test-token";
const secureServer = createAppServer();
await new Promise((resolve) => secureServer.listen(0, "127.0.0.1", resolve));
const secureBase = `http://127.0.0.1:${secureServer.address().port}`;
try {
  const denied = await fetch(`${secureBase}/api/info`);
  assert.equal(denied.status, 401);
  const allowed = await fetch(`${secureBase}/api/info`, { headers: { authorization: "Bearer test-token" } });
  assert.equal(allowed.status, 200);
} finally {
  delete process.env.REALITY_API_TOKEN;
  await new Promise((resolve) => secureServer.close(resolve));
}

console.log("server tests passed");

async function getJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} ${response.status} ${await response.text()}`);
  return response.json();
}

async function postJson(url, body) {
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`${url} ${response.status} ${await response.text()}`);
  return response.json();
}

async function waitFor(fn) {
  const started = Date.now();
  while (Date.now() - started < 5000) {
    if (await fn()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Timed out waiting for condition.");
}






