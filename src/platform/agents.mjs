export const AGENTS = [
  {
    id: "idea-autopsy",
    name: "Idea Autopsy Agent",
    prompt: "01-idea-autopsy.md",
    output: "01-idea-autopsy.md",
    dependsOn: [],
  },
  {
    id: "competitor-teardown",
    name: "Competitor Teardown Agent",
    prompt: "02-competitor-teardown.md",
    output: "02-competitor-teardown.md",
    dependsOn: [],
  },
  {
    id: "user-reality",
    name: "User Reality Agent",
    prompt: "03-user-reality.md",
    output: "03-user-reality.md",
    dependsOn: [],
  },
  {
    id: "attack-plan",
    name: "Scope Cutter And Attack Plan Agent",
    prompt: "04-attack-plan.md",
    output: "04-attack-plan.md",
    dependsOn: ["idea-autopsy", "competitor-teardown", "user-reality"],
  },
  {
    id: "validation-plan",
    name: "Validation Planner Agent",
    prompt: "05-validation-plan.md",
    output: "05-validation-plan.md",
    dependsOn: ["attack-plan"],
  },
  {
    id: "evidence-auditor",
    name: "Evidence Auditor Agent",
    prompt: "06-evidence-audit.md",
    output: "06-evidence-audit.md",
    dependsOn: ["idea-autopsy", "competitor-teardown", "user-reality", "attack-plan", "validation-plan"],
  },
  {
    id: "final-decision",
    name: "Final Judge Agent",
    prompt: "07-final-decision.md",
    output: "07-final-decision.md",
    dependsOn: ["evidence-auditor"],
  },
];

export function getAgentById(id, agents = AGENTS) {
  return agents.find((agent) => agent.id === id) ?? null;
}

export function getAgentByOutput(output, agents = AGENTS) {
  return agents.find((agent) => agent.output === output) ?? null;
}

export function validateAgentGraph(agents = AGENTS) {
  const errors = [];
  const ids = new Set();
  for (const agent of agents) {
    if (!agent.id) errors.push("Agent is missing id.");
    if (ids.has(agent.id)) errors.push(`Duplicate agent id: ${agent.id}`);
    ids.add(agent.id);
    if (!agent.prompt) errors.push(`Agent ${agent.id} is missing prompt.`);
    if (!agent.output) errors.push(`Agent ${agent.id} is missing output.`);
  }
  for (const agent of agents) {
    for (const dep of agent.dependsOn ?? []) {
      if (!ids.has(dep)) errors.push(`Agent ${agent.id} depends on unknown agent ${dep}.`);
    }
  }
  detectCycles(agents, errors);
  return { valid: errors.length === 0, errors };
}

function detectCycles(agents, errors) {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const visiting = new Set();
  const visited = new Set();
  const stack = [];

  function visit(agent) {
    if (visited.has(agent.id)) return;
    if (visiting.has(agent.id)) {
      const start = stack.indexOf(agent.id);
      const cycle = stack.slice(start).concat(agent.id).join(" -> ");
      errors.push(`Agent graph has cycle: ${cycle}`);
      return;
    }
    visiting.add(agent.id);
    stack.push(agent.id);
    for (const dep of agent.dependsOn ?? []) {
      const next = byId.get(dep);
      if (next) visit(next);
    }
    stack.pop();
    visiting.delete(agent.id);
    visited.add(agent.id);
  }

  for (const agent of agents) visit(agent);
}
