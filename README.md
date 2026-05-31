# RealityForge

RealityForge is a file-driven multi-agent platform for killing weak product ideas early, tearing down competitors, and turning surviving opportunities into a narrow MVP validation plan.

It runs as a CLI, a local HTTP API, and a browser console. The platform includes dependency-aware scheduling, run metadata, model retries, output validation, a job queue, and Markdown/HTML dashboards.

## Quick Start

```bash
npm run doctor
npm run plan
npm run demo
npm run summarize -- workspaces/demo
npm run compare
npm test
```

Start the Web console and API. The server loads `.env` automatically and persists jobs, runs, and audit events to `reports/reality-check.sqlite`:

```bash
npm run server
```

Open `http://127.0.0.1:8787`.

## Workspaces

Each idea lives in a workspace:

```text
workspaces/<idea-name>/
  inputs/
    idea.md
    target-users.md
    user-notes.md
  competitors/
    competitor-a.md
  research/
    user-quotes.md
  constraints.md
  reports/
```

Required:

- `inputs/idea.md`
- `constraints.md`

Create a workspace:

```bash
npm run init -- my-idea
npm run new -- my-idea
```

## Run Modes

Offline mode creates prompt packets and report placeholders:

```bash
node src/run.mjs run workspaces/my-idea --offline
```

Model-backed mode calls an OpenAI-compatible endpoint:

```bash
copy .env.deepseek.example .env
# Edit .env and fill OPENAI_API_KEY
node src/run.mjs run workspaces/my-idea
```

Resume a partially completed workspace or rerun from a downstream agent:

```bash
node src/run.mjs run workspaces/my-idea --resume
node src/run.mjs run workspaces/my-idea --from validation-plan
```

The Web console also supports selectable reruns from any agent, job retry/cancel, and run detail inspection.

## Runtime Controls

```text
OPENAI_API_KEY              API key
OPENAI_BASE_URL             Defaults to https://api.openai.com/v1
REALITY_MODEL               Defaults to gpt-4.1
REALITY_TEMPERATURE         Defaults to 0.2
REALITY_TIMEOUT_MS          Defaults to 120000
REALITY_RETRIES             Defaults to 2
REALITY_CONCURRENCY         Defaults to 3
REALITY_MAX_PROMPT_CHARS    Defaults to 120000
HOST                        Defaults to 127.0.0.1
PORT                        Defaults to 8787
REALITY_API_TOKEN           Optional Bearer token for /api/* routes
```

## Outputs

Workspace reports:

```text
reports/
  01-idea-autopsy.md
  02-competitor-teardown.md
  03-user-reality.md
  04-attack-plan.md
  05-validation-plan.md
  06-evidence-audit.md
  07-final-decision.md
  index.md
  run.json
  summary.json
  dashboard.md
  dashboard.html
```

Portfolio reports:

```text
reports/
  portfolio-summary.json
  portfolio.md
  portfolio.html
```

## Multi-Agent Flow

```mermaid
flowchart TD
  O["Orchestrator"] --> A["Idea Autopsy Agent"]
  O --> C["Competitor Teardown Agent"]
  O --> U["User Reality Agent"]
  A --> S["Scope Cutter Agent"]
  C --> S
  U --> S
  S --> V["Validation Planner Agent"]
  A --> E["Evidence Auditor Agent"]
  C --> E
  U --> E
  S --> E
  V --> E
  E --> J["Final Judge Agent"]
  J --> R["Final Reports"]
```

The first wave runs in parallel. Later agents run only after their dependencies are complete.

## Platform Layout

```text
src/run.mjs                    executable CLI entrypoint
src/cli.mjs                    CLI commands
src/platform/agents.mjs        agent graph
src/platform/orchestrator.mjs  dependency-aware scheduler
src/platform/model.mjs         OpenAI-compatible model client
src/platform/summary.mjs       structured output extraction and validation
src/platform/views.mjs         dashboard rendering
src/server/http.mjs            HTTP router and static serving
src/server/service.mjs         workspace service and job queue
src/server/start.mjs           server entrypoint
public/                        Web console
tests/                         smoke and API tests
docs/production.md             production notes
docs/api.md                    HTTP API reference
deploy/docker-compose.yml      Docker compose deployment
```

## Quality Checks

```bash
npm run lint -- workspaces/demo
npm run lint -- --strict
npm test
```

`lint --strict` exits non-zero when required files or final structured JSON are missing. Offline demo reports intentionally do not pass final-summary strict validation until a model-backed run is completed.

## Docker

```bash
copy .env.example .env
cd deploy
docker compose up --build
```

## PilotDeck Usage

Copy or reference `skills/reality-check/SKILL.md` from a PilotDeck WorkSpace. Then ask PilotDeck:

```text
Use the Reality Check skill on workspaces/demo and write all reports into reports/.
```






