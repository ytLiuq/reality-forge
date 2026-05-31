export function renderWorkspaceDashboard(summary) {
  const risks = summary.top_risks.length > 0 ? summary.top_risks.map((risk) => `- ${risk}`).join("\n") : "- No structured risks found.";
  return `# Reality Check Dashboard: ${summary.workspace}\n\n## Verdict\n\n- Decision: **${summary.decision}**\n- Reality Score: **${summary.reality_score ?? "n/a"}**\n- Confidence: **${summary.confidence ?? "n/a"}**\n- Status: \`${summary.status}\`\n- Schema: \`${summary.schema_validation.valid ? "valid" : "invalid"}\`\n- Run: \`${summary.run?.id ?? "n/a"}\`\n\n## Idea\n\n${summary.idea || "No idea summary found."}\n\n## MVP\n\n${summary.mvp || "No structured MVP found."}\n\n## Core Risk\n\n${summary.core_risk || "No structured core risk found."}\n\n## Next Action\n\n${summary.next_action || "No structured next action found."}\n\n## Top Risks\n\n${risks}\n\n## Schema Issues\n\n${summary.schema_validation.valid ? "- None." : summary.schema_validation.errors.map((error) => `- ${error}`).join("\n")}\n`;
}

export function renderPortfolioDashboard(summaries) {
  const rows = summaries.map((summary) => `| ${escapeTable(summary.workspace)} | ${summary.decision} | ${summary.reality_score ?? "n/a"} | ${summary.confidence ?? "n/a"} | ${summary.schema_validation.valid ? "valid" : "invalid"} | ${escapeTable(summary.next_action || "n/a")} |`).join("\n");
  return `# Reality Check Portfolio\n\nGenerated: ${new Date().toISOString()}\n\n| Workspace | Decision | Score | Confidence | Schema | Next Action |\n|---|---:|---:|---:|---|---|\n${rows}\n\n## Notes\n\n- Workspaces with missing final structured JSON are ranked lower.\n- A high score with weak evidence should still be treated skeptically.\n`;
}

export function renderWorkspaceHtml(summary) {
  const risks = summary.top_risks.length > 0 ? summary.top_risks.map((risk) => `<li>${escapeHtml(risk)}</li>`).join("") : "<li>No structured risks found.</li>";
  const schemaIssues = summary.schema_validation.valid ? "<li>None.</li>" : summary.schema_validation.errors.map((error) => `<li>${escapeHtml(error)}</li>`).join("");
  return htmlPage({
    title: `Reality Check: ${summary.workspace}`,
    body: `
      <section class="hero">
        <div><p class="eyebrow">Reality Check</p><h1>${escapeHtml(summary.workspace)}</h1><p>${escapeHtml(summary.idea || "No idea summary found.")}</p></div>
        <div class="score ${decisionClass(summary.decision)}"><span>${escapeHtml(summary.decision)}</span><strong>${summary.reality_score ?? "n/a"}</strong><small>Reality Score</small></div>
      </section>
      <section class="grid">${metricCard("Confidence", summary.confidence ?? "n/a")}${metricCard("Schema", summary.schema_validation.valid ? "valid" : "invalid")}${metricCard("Status", summary.status)}</section>
      ${section("MVP", summary.mvp || "No structured MVP found.")}
      ${section("Core Risk", summary.core_risk || "No structured core risk found.")}
      ${section("Next Action", summary.next_action || "No structured next action found.")}
      <section><h2>Top Risks</h2><ul>${risks}</ul></section>
      <section><h2>Schema Issues</h2><ul>${schemaIssues}</ul></section>
    `,
  });
}

export function renderPortfolioHtml(summaries) {
  const rows = summaries.map((summary) => `<tr><td>${escapeHtml(summary.workspace)}</td><td><span class="pill ${decisionClass(summary.decision)}">${escapeHtml(summary.decision)}</span></td><td>${summary.reality_score ?? "n/a"}</td><td>${summary.confidence ?? "n/a"}</td><td>${summary.schema_validation.valid ? "valid" : "invalid"}</td><td>${escapeHtml(summary.next_action || "n/a")}</td></tr>`).join("");
  return htmlPage({
    title: "Reality Check Portfolio",
    body: `<section class="hero"><div><p class="eyebrow">Reality Check</p><h1>Portfolio</h1><p>Ranked idea workspaces by decision strength and reality score.</p></div><div class="score"><span>Ideas</span><strong>${summaries.length}</strong><small>valid workspaces</small></div></section><section><table><thead><tr><th>Workspace</th><th>Decision</th><th>Score</th><th>Confidence</th><th>Schema</th><th>Next Action</th></tr></thead><tbody>${rows}</tbody></table></section>`,
  });
}

function section(title, value) {
  return `<section><h2>${escapeHtml(title)}</h2><p>${escapeHtml(value)}</p></section>`;
}

function metricCard(label, value) {
  return `<div class="card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`;
}

function htmlPage({ title, body }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>:root{color-scheme:light;--bg:#f7f7f4;--surface:#fff;--ink:#1d1f21;--muted:#62666b;--line:#dcddd7;--accent:#b5332b;--accent-2:#245c4f;--amber:#9a6713;--shadow:0 18px 45px rgba(20,24,28,.08)}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;line-height:1.55}main{width:min(1120px,calc(100% - 32px));margin:0 auto;padding:32px 0 56px}section{background:var(--surface);border:1px solid var(--line);border-radius:8px;box-shadow:var(--shadow);margin-top:16px;padding:22px}.hero{display:grid;grid-template-columns:1fr minmax(180px,240px);gap:20px;align-items:stretch;background:#23272b;color:#fff;border-color:#23272b}.eyebrow{color:#bcd8cf;font-size:12px;font-weight:700;letter-spacing:0;text-transform:uppercase;margin:0 0 8px}h1,h2{letter-spacing:0;line-height:1.15}h1{font-size:36px;margin:0 0 12px}h2{font-size:19px;margin:0 0 10px}p{margin:0;color:inherit}section:not(.hero) p,li,td{color:var(--muted)}.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;background:transparent;border:0;box-shadow:none;padding:0}.card,.score{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:18px}.score{display:flex;min-height:160px;flex-direction:column;justify-content:center;color:var(--ink);text-align:center}.score span,.card span{color:var(--muted);font-size:13px;font-weight:700;text-transform:uppercase}.score strong,.card strong{display:block;font-size:42px;line-height:1.1;margin:6px 0}.score small{color:var(--muted)}.continue{border-color:var(--accent-2)}.shrink,.pivot,.pause{border-color:var(--amber)}.kill,.unknown{border-color:var(--accent)}.pill{display:inline-block;border:1px solid var(--line);border-radius:999px;padding:2px 10px;color:var(--ink);font-size:13px;font-weight:700}a{color:var(--accent-2)}ul{margin:0;padding-left:20px}table{width:100%;border-collapse:collapse;font-size:14px}th,td{border-bottom:1px solid var(--line);padding:12px 10px;text-align:left;vertical-align:top}th{color:var(--ink);font-size:12px;text-transform:uppercase}@media(max-width:760px){main{width:min(100% - 20px,1120px);padding-top:16px}.hero,.grid{grid-template-columns:1fr}h1{font-size:28px}table{display:block;overflow-x:auto;white-space:nowrap}}</style></head><body><main>${body}</main></body></html>\n`;
}

function decisionClass(decision) {
  return ["continue", "shrink", "pivot", "pause", "kill"].includes(decision) ? decision : "unknown";
}

function escapeTable(value) {
  return String(value).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function escapeHtml(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
