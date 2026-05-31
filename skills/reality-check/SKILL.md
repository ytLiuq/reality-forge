---
name: reality-check
description: Run a sharp multi-agent product idea audit that produces an idea autopsy, competitor teardown, user reality check, attack plan, validation plan, and final decision.
---

# Reality Check

Use this skill when the user wants to evaluate a product idea, dissect competitors, decide whether to build an MVP, or produce a harsh but useful validation plan.

## Workflow

1. Read the workspace materials:
   - `inputs/idea.md`
   - `constraints.md`
   - `competitors/*.md`
   - `research/*.md`
2. Run the first wave:
   - Idea Autopsy Agent
   - Competitor Teardown Agent
   - User Reality Agent
3. Run the second wave:
   - Scope Cutter / Attack Plan Agent
   - Validation Planner Agent
4. Run the Evidence Auditor Agent.
5. Run the Final Judge Agent.
6. Write reports under `reports/`.

## Output Paths

- `reports/01-idea-autopsy.md`
- `reports/02-competitor-teardown.md`
- `reports/03-user-reality.md`
- `reports/04-attack-plan.md`
- `reports/05-validation-plan.md`
- `reports/06-evidence-audit.md`
- `reports/07-final-decision.md`
- `reports/index.md`

## Standards

- Be concrete and sharp.
- Avoid generic startup advice.
- Separate `Evidence`, `Inference`, and `Speculation`.
- Prefer a smaller wedge over a bigger product.
- Every recommendation must imply a next action.
- The final decision must be one of: `continue`, `shrink`, `pivot`, `pause`, `kill`.
- Every model-backed report should end with a `Structured Summary` JSON block.
