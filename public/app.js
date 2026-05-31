const state = { info: null, workspaces: [], jobs: [], audit: [], history: [], metrics: null, expandedJobId: null };
const views = [...document.querySelectorAll(".view")];
const nav = [...document.querySelectorAll("nav button")];

nav.forEach((button) => button.addEventListener("click", () => show(button.dataset.view)));
document.querySelector("#refresh").addEventListener("click", refresh);
document.querySelector("#portfolio").addEventListener("click", refreshPortfolio);
document.querySelector("#createForm").addEventListener("submit", createWorkspace);

await refresh();
setInterval(refreshJobs, 3000);

function show(id) {
  nav.forEach((button) => button.classList.toggle("active", button.dataset.view === id));
  views.forEach((view) => view.classList.toggle("active", view.id === id));
  document.querySelector("#title").textContent = nav.find((button) => button.dataset.view === id)?.textContent ?? "Overview";
}

async function refresh() {
  try {
    const [info, workspaces, jobs, audit, metrics, history] = await Promise.all([api("/api/info"), api("/api/workspaces"), api("/api/jobs"), api("/api/audit"), api("/api/metrics"), api("/api/history/runs")]);
    state.info = info;
    state.workspaces = workspaces.workspaces;
    state.jobs = jobs.jobs;
    state.audit = audit.events;
    state.metrics = metrics;
    state.history = history.runs;
    render();
  } catch (error) {
    document.querySelector("#status").textContent = error.message;
  }
}

async function refreshJobs() {
  const [jobs, history] = await Promise.all([api("/api/jobs"), api("/api/history/runs")]);
  state.jobs = jobs.jobs;
  state.history = history.runs;
  renderJobs();
  renderHistory();
  if (state.jobs.some((job) => job.status === "running" || job.status === "queued")) {
    const workspaces = await api("/api/workspaces");
    state.workspaces = workspaces.workspaces;
    renderWorkspaces();
  }
}

function render() {
  document.querySelector("#status").textContent = `${state.info.config.model} / API key ${state.info.config.apiKey}`;
  document.querySelector("#metrics").innerHTML = [
    metric("Workspaces", state.metrics?.workspaces?.total ?? state.workspaces.length),
    metric("Avg Score", state.metrics?.workspaces?.averageRealityScore ?? "n/a"),
    metric("Active Jobs", state.metrics?.jobs?.active ?? 0),
    metric("Failed Jobs", state.metrics?.jobs?.failed ?? 0),
  ].join("");
  document.querySelector("#agents").innerHTML = state.info.agents.map((agent) => `<article><strong>${agent.id}</strong><span>${agent.name}</span><small>${agent.dependsOn.length ? `after ${agent.dependsOn.join(", ")}` : "first wave"}</small></article>`).join("");
  renderWorkspaces();
  renderJobs();
  renderAudit();
  renderHistory();
}

function renderWorkspaces() {
  const agentOptions = state.info.agents.map((agent) => `<option value="${escapeAttr(agent.id)}">${escapeHtml(agent.id)}</option>`).join("");
  document.querySelector("#workspaceRows").innerHTML = state.workspaces.map((workspace) => `
    <tr>
      <td><button class="link" data-summary="${escapeAttr(workspace.name)}">${escapeHtml(workspace.name)}</button></td>
      <td><span class="pill ${escapeAttr(workspace.decision)}">${escapeHtml(workspace.decision)}</span></td>
      <td>${escapeHtml(workspace.reality_score ?? "n/a")}</td>
      <td>${escapeHtml(workspace.status)}</td>
      <td>${escapeHtml(workspace.lastRun ?? "n/a")}</td>
      <td class="row-actions">
        <button data-run="${escapeAttr(workspace.name)}" data-offline="true">Offline</button>
        <button data-run="${escapeAttr(workspace.name)}" data-offline="false">Model</button>
        <button data-resume="${escapeAttr(workspace.name)}">Resume</button>
        <select data-agent-for="${escapeAttr(workspace.name)}" aria-label="Start agent">${agentOptions}</select>
        <button data-rerun="${escapeAttr(workspace.name)}">Rerun</button>
        <button data-reports="${escapeAttr(workspace.name)}">Reports</button>
        <button data-export="${escapeAttr(workspace.name)}">Export</button>
      </td>
    </tr>
  `).join("");
  document.querySelectorAll("[data-run]").forEach((button) => button.addEventListener("click", () => startRun(button.dataset.run, button.dataset.offline === "true")));
  document.querySelectorAll("[data-resume]").forEach((button) => button.addEventListener("click", () => resumeRun(button.dataset.resume)));
  document.querySelectorAll("[data-rerun]").forEach((button) => button.addEventListener("click", () => rerunFrom(button.dataset.rerun)));
  document.querySelectorAll("[data-summary]").forEach((button) => button.addEventListener("click", () => loadSummary(button.dataset.summary)));
  document.querySelectorAll("[data-reports]").forEach((button) => button.addEventListener("click", () => loadReports(button.dataset.reports)));
  document.querySelectorAll("[data-export]").forEach((button) => button.addEventListener("click", () => exportWorkspace(button.dataset.export)));
}

function renderJobs() {
  const target = document.querySelector("#jobList");
  target.innerHTML = state.jobs.length ? state.jobs.map((job) => renderJob(job)).join("") : `<div class="empty">No jobs yet.</div>`;
  document.querySelectorAll("[data-retry]").forEach((button) => button.addEventListener("click", () => retryJob(button.dataset.retry)));
  document.querySelectorAll("[data-cancel]").forEach((button) => button.addEventListener("click", () => cancelJob(button.dataset.cancel)));
  document.querySelectorAll("[data-detail]").forEach((button) => button.addEventListener("click", () => toggleJobDetail(button.dataset.detail)));
}

function renderJob(job) {
  const active = job.status === "queued" || job.status === "running";
  const expanded = state.expandedJobId === job.id;
  return `
    <article class="job">
      <div><strong>${escapeHtml(job.id)}</strong><span>${escapeHtml(job.status)}</span></div>
      <p>${escapeHtml(job.workspace)}</p>
      <small>${job.resume ? "resume" : "full"}${job.startFrom ? ` / from ${escapeHtml(job.startFrom)}` : ""}${job.sourceJobId ? ` / retry of ${escapeHtml(job.sourceJobId)}` : ""}</small>
      ${job.error ? `<p class="error">${escapeHtml(job.error)}</p>` : ""}
      <div class="job-actions">
        <button data-detail="${escapeAttr(job.id)}">${expanded ? "Hide Details" : "Details"}</button>
        <button data-retry="${escapeAttr(job.id)}">Retry</button>
        ${active ? `<button data-cancel="${escapeAttr(job.id)}">Cancel</button>` : ""}
      </div>
      ${expanded ? renderRunDetail(job) : ""}
    </article>
  `;
}

function renderRunDetail(job) {
  const run = job.run;
  if (!run) return `<div class="run-detail"><p>No run payload yet.</p></div>`;
  const rows = (run.agentResults ?? []).map((result) => `
    <tr>
      <td>${escapeHtml(result.agent)}</td>
      <td>${escapeHtml(result.status)}</td>
      <td>${escapeHtml(result.repaired ? "yes" : "no")}</td>
      <td>${escapeHtml(result.schema?.valid ?? "n/a")}</td>
      <td>${escapeHtml(totalTokens(result.usage))}</td>
    </tr>
  `).join("");
  return `
    <div class="run-detail">
      <div class="summary-grid small-grid">
        ${metric("Run", run.id)}${metric("Mode", run.mode)}${metric("Status", run.status)}${metric("Agents", (run.selectedAgents ?? []).join(", ") || "all")}
      </div>
      <table class="mini-table"><thead><tr><th>Agent</th><th>Status</th><th>Repair</th><th>Schema</th><th>Tokens</th></tr></thead><tbody>${rows || `<tr><td colspan="5">No agent results yet.</td></tr>`}</tbody></table>
    </div>
  `;
}

function renderAudit() {
  const target = document.querySelector("#auditList");
  if (!target) return;
  target.innerHTML = state.audit.length ? state.audit.map((event) => `<article class="job"><div><strong>${escapeHtml(event.type)}</strong><span>${escapeHtml(event.at ?? "")}</span></div><p>${escapeHtml(event.workspace ?? event.job ?? "platform")}</p>${event.error ? `<p class="error">${escapeHtml(event.error)}</p>` : ""}</article>`).join("") : `<div class="empty">No audit events yet.</div>`;
}

function renderHistory() {
  const target = document.querySelector("#historyList");
  if (!target) return;
  target.innerHTML = state.history.length ? state.history.map((run) => `
    <article class="job">
      <div><strong>${escapeHtml(run.id)}</strong><span>${escapeHtml(run.status)}</span></div>
      <p>${escapeHtml(run.workspace)}</p>
      <small>${escapeHtml(run.mode)}${run.startFrom ? ` / from ${escapeHtml(run.startFrom)}` : ""}${run.resume ? " / resume" : ""}</small>
    </article>
  `).join("") : `<div class="empty">No run history yet.</div>`;
}

async function loadReports(name) {
  const data = await api(`/api/workspaces/${encodeURIComponent(name)}/reports`);
  const target = document.querySelector("#summary");
  target.classList.remove("hidden");
  target.innerHTML = `<h2>${escapeHtml(name)} Reports</h2><div class="report-list">${data.reports.map((report) => `<a href="/api/workspaces/${encodeURIComponent(name)}/files/${encodeURIComponent(report.path)}" target="_blank">${escapeHtml(report.name)}</a><span>${escapeHtml(report.size)} bytes</span>`).join("")}</div>`;
}

async function exportWorkspace(name) {
  const data = await api(`/api/workspaces/${encodeURIComponent(name)}/export`);
  const blob = new Blob([JSON.stringify(data.bundle, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name}-export.json`;
  link.click();
  URL.revokeObjectURL(url);
}

async function startRun(name, offline) {
  if (!offline && !confirm(`Start a model run for ${name}? This will call the configured model API.`)) return;
  await api(`/api/workspaces/${encodeURIComponent(name)}/runs`, { method: "POST", body: JSON.stringify({ offline }) });
  show("jobs");
  await refresh();
}

async function resumeRun(name) {
  if (!confirm(`Resume model run for ${name}? Already valid agent reports will be skipped.`)) return;
  await api(`/api/workspaces/${encodeURIComponent(name)}/resume`, { method: "POST", body: JSON.stringify({ offline: false }) });
  show("jobs");
  await refresh();
}

async function rerunFrom(name) {
  const fromAgent = document.querySelector(`[data-agent-for="${cssEscape(name)}"]`)?.value;
  if (!fromAgent) return;
  if (!confirm(`Rerun ${name} from ${fromAgent}? This will call the configured model API for that agent and downstream agents.`)) return;
  await api(`/api/workspaces/${encodeURIComponent(name)}/rerun`, { method: "POST", body: JSON.stringify({ offline: false, fromAgent }) });
  show("jobs");
  await refresh();
}

async function retryJob(id) {
  if (!confirm(`Retry job ${id}?`)) return;
  await api(`/api/jobs/${encodeURIComponent(id)}/retry`, { method: "POST", body: "{}" });
  show("jobs");
  await refresh();
}

async function cancelJob(id) {
  if (!confirm(`Cancel job ${id}?`)) return;
  await api(`/api/jobs/${encodeURIComponent(id)}/cancel`, { method: "POST", body: "{}" });
  await refresh();
}

function toggleJobDetail(id) {
  state.expandedJobId = state.expandedJobId === id ? null : id;
  renderJobs();
}

async function loadSummary(name) {
  const data = await api(`/api/workspaces/${encodeURIComponent(name)}/summary`);
  const summary = data.summary;
  const target = document.querySelector("#summary");
  target.classList.remove("hidden");
  target.innerHTML = `<h2>${escapeHtml(summary.workspace)}</h2><div class="summary-grid">${metric("Decision", summary.decision)}${metric("Score", summary.reality_score ?? "n/a")}${metric("Confidence", summary.confidence ?? "n/a")}</div><h3>Idea</h3><p>${escapeHtml(summary.idea || "No idea summary")}</p><h3>MVP</h3><p>${escapeHtml(summary.mvp || "No MVP yet")}</p><h3>Next Action</h3><p>${escapeHtml(summary.next_action || "No next action yet")}</p>`;
}

async function createWorkspace(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const payload = Object.fromEntries(form.entries());
  await api("/api/workspaces", { method: "POST", body: JSON.stringify(payload) });
  event.currentTarget.reset();
  show("workspaces");
  await refresh();
}

async function refreshPortfolio() {
  await api("/api/portfolio/refresh", { method: "POST", body: "{}" });
  await refresh();
}

function metric(label, value) {
  return `<article class="metric"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></article>`;
}

function totalTokens(usage) {
  if (!usage) return "n/a";
  return usage.total_tokens ?? usage.totalTokens ?? usage.completion_tokens ?? "n/a";
}

async function api(path, options = {}) {
  const token = document.querySelector("#token")?.value?.trim();
  const headers = { "content-type": "application/json", ...(options.headers ?? {}) };
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(path, { ...options, headers });
  if (!response.ok) throw new Error((await response.json()).error ?? response.statusText);
  return response.json();
}

function cssEscape(value) {
  if (globalThis.CSS?.escape) return CSS.escape(value);
  return String(value).replace(/[^a-zA-Z0-9_-]/g, "\\$&");
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/`/g, "&#96;");
}
