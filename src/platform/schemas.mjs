import { validateFinalSummary } from "./summary.mjs";

const AGENT_SUMMARY_FIELDS = {
  "idea-autopsy": ["verdict", "top_death_risks", "self_indulgent_features", "missing_evidence", "recommended_next_step"],
  "competitor-teardown": ["competitor_landscape", "openings", "risks", "recommended_positioning"],
  "user-reality": ["user_reality_verdict", "target_user", "paying_trigger", "switching_risks", "recommended_next_step"],
  "attack-plan": ["narrow_wedge", "cut_features", "attack_plan", "success_metric", "recommended_next_step"],
  "validation-plan": ["validation_goal", "seven_day_test", "fourteen_day_test", "kill_criteria", "success_criteria"],
  "evidence-auditor": ["evidence_audit_verdict", "claims_with_strong_evidence", "claims_based_on_inference", "claims_that_are_speculation", "missing_inputs_that_would_change_the_decision"],
};

export function validateAgentSummary(agent, value) {
  if (agent.id === "final-decision") return validateFinalSummary(value);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { valid: false, errors: ["Missing structured JSON summary."] };
  }
  const required = AGENT_SUMMARY_FIELDS[agent.id] ?? [];
  const errors = [];
  for (const field of required) {
    const current = value[field];
    if (typeof current === "string" && current.trim()) continue;
    if (Array.isArray(current) && current.length > 0) continue;
    if (current && typeof current === "object" && Object.keys(current).length > 0) continue;
    errors.push(`${field} is required in the Structured Summary JSON.`);
  }
  return { valid: errors.length === 0, errors };
}

export function schemaRepairInstruction(agent, validation) {
  const required = agent.id === "final-decision"
    ? ["decision", "confidence", "reality_score", "next_action", "core_risk", "mvp", "top_risks"]
    : AGENT_SUMMARY_FIELDS[agent.id] ?? [];
  return `The previous report did not satisfy the structured summary contract for ${agent.id}.

Errors:
${validation.errors.map((error) => `- ${error}`).join("\n")}

Rewrite the full Markdown report for ${agent.output}. Preserve the substantive analysis, use plain ASCII punctuation, and end with a fenced json Structured Summary object containing these required fields: ${required.join(", ")}.
Return only the corrected Markdown report.`;
}
