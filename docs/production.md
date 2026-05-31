# Production Notes

Reality Check Agent is organized as a production-oriented local agent platform.

## Runtime Model

- `src/run.mjs` is the executable CLI entrypoint.
- `src/cli.mjs` owns commands and user-facing output.
- `src/platform/agents.mjs` defines the agent graph.
- `src/platform/orchestrator.mjs` schedules agents by dependency level.
- `src/platform/model.mjs` wraps OpenAI-compatible chat completions with timeout and retry.
- `src/platform/summary.mjs` extracts and validates structured output.
- `src/platform/views.mjs` renders Markdown and HTML dashboards.
- `src/server/http.mjs` exposes the API and Web console.
- `src/server/service.mjs` owns workspace APIs and the persistent local job queue.

## Production Guarantees Added

- DAG validation catches missing dependencies and cycles before a run.
- Execution is dependency-aware, so dependent agents never race their inputs.
- Parallelism is limited by `REALITY_CONCURRENCY`.
- Model calls have timeout, retry, cancellation, and one structured-output repair pass when agent JSON does not match its schema.
- Every run writes `reports/run.json` with config, events, agent results, usage, schema status, resume state, and selected-agent scope.
- Every workspace can produce `summary.json`, `dashboard.md`, and `dashboard.html`.
- Portfolio comparison writes aggregate reports under root `reports/`.
- HTTP API supports workspace creation, run enqueueing, cancellation, retry, resume, rerun-from-agent, job status, summaries, filtered history queries, local history pruning, audit events, metrics, and portfolio refresh.
- Jobs, runs, and audit events persist to `reports/reality-check.sqlite` using Node SQLite. Legacy `reports/jobs.json` and `reports/audit.jsonl` are migrated when present.
- Optional `REALITY_API_TOKEN` protects all `/api/*` routes with Bearer auth.
- The ready endpoint validates prompt presence, graph validity, and report-directory writability.
- JSON request bodies are capped by `REALITY_MAX_BODY_BYTES`; CORS is opt-in via `REALITY_ALLOWED_ORIGINS`.
- `.env` is loaded automatically by CLI and server entrypoints when present.
- Browser console supports workspace/job visibility, launching offline or model-backed runs, selectable reruns from any agent, job cancellation, retries, and run detail inspection.
- `npm test` covers graph scheduling, final schema validation, offline workflow output, and HTTP API behavior.

## Operational Commands

```bash
npm run doctor
npm run plan
npm run server
npm run demo
npm run summarize -- workspaces/demo
npm run compare
npm run lint -- --strict
npm test
```

## Model Run

```bash
set OPENAI_API_KEY=sk-...
set REALITY_MODEL=gpt-4.1
set REALITY_RETRIES=2
set REALITY_TIMEOUT_MS=120000
set REALITY_CONCURRENCY=3
npm run run -- workspaces/demo
npm run run -- workspaces/demo --resume
npm run run -- workspaces/demo --from validation-plan
```

## Deployment

Local Docker deployment:

```bash
copy .env.example .env
cd deploy
docker compose up --build
```

The compose file mounts `workspaces/` and `reports/` as writable volumes so run outputs survive container restarts.

## Extension Points

To add an agent:

1. Add a prompt under `prompts/`.
2. Add the agent definition in `src/platform/agents.mjs`.
3. Add or update tests if the graph shape changes.
4. Run `npm run doctor`, `npm run plan`, and `npm test`.

To swap providers:

- Set `OPENAI_BASE_URL` to any OpenAI-compatible endpoint.
- Set `REALITY_MODEL` to the provider model name.

## Remaining SaaS Work

This is now a complete local production platform. To run it as a multi-tenant SaaS, add authentication, durable database-backed job queues, object storage, encrypted secrets management, rate limits, audit logs, and tenant isolation.








