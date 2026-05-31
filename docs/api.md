# HTTP API

Start the platform server:

```bash
npm run server
```

Default URL: `http://127.0.0.1:8787`.

Configuration is loaded from environment variables and from `.env` when present. If `REALITY_API_TOKEN` is set, all `/api/*` requests must include:

```text
Authorization: Bearer <REALITY_API_TOKEN>
```

## Endpoints

- `GET /api/health` returns process health.
- `GET /api/ready` validates agent graph, prompt files, and report-directory writability.
- `GET /api/info` returns platform config, agent graph, storage stats, and jobs.
- `GET /api/metrics` returns workspace, job, and audit counters for dashboards.
- `GET /api/audit?limit=100` returns recent SQLite-backed audit events.
- `GET /api/workspaces` lists valid workspaces.
- `POST /api/workspaces` creates a workspace from JSON.
- `POST /api/workspaces/:name/runs` enqueues a run. Body: `{ "offline": true }`.
- `POST /api/workspaces/:name/resume` resumes a workspace by skipping already valid agent reports. Body: `{ "offline": true }`.
- `POST /api/workspaces/:name/rerun` reruns from an agent and all downstream dependents. Body: `{ "fromAgent": "validation-plan", "offline": true }`.
- `GET /api/workspaces/:name/summary` returns summary data.
- `POST /api/workspaces/:name/summarize` rebuilds summary/dashboard files.
- `GET /api/workspaces/:name/reports` lists report files.
- `GET /api/workspaces/:name/export` exports a JSON bundle of workspace text artifacts.
- `GET /api/workspaces/:name/files/:path` reads a workspace file.
- `GET /api/jobs` lists recent persisted jobs from SQLite.
- `GET /api/jobs/:id` returns one job.
- `POST /api/jobs/:id/cancel` cancels a queued job or requests cancellation for a running job.
- `POST /api/jobs/:id/retry` enqueues a retry using the original job settings.
- `GET /api/history/jobs?workspace=demo&status=completed&offline=true&limit=100` returns filtered SQLite-backed job history.
- `GET /api/history/runs?workspace=demo&mode=model&status=completed&startFrom=validation-plan&from=2026-01-01T00:00:00.000Z&to=2026-12-31T23:59:59.999Z&limit=100` returns filtered SQLite-backed run history.
- `GET /api/history/runs/:id` returns one stored run payload.
- `POST /api/history/prune` prunes old local job/run/audit rows. Body: `{ "keepJobs": 500, "keepRuns": 500, "keepAudit": 1000 }`.
- `POST /api/portfolio/refresh` rebuilds portfolio reports.

## Example

```bash
curl http://127.0.0.1:8787/api/health
curl -X POST http://127.0.0.1:8787/api/workspaces/demo/runs -H "content-type: application/json" -d '{"offline":true}'
curl -X POST http://127.0.0.1:8787/api/workspaces/demo/rerun -H "content-type: application/json" -d '{"offline":true,"fromAgent":"validation-plan"}'
curl -X POST http://127.0.0.1:8787/api/jobs/job_id/cancel -H "content-type: application/json" -d '{}'
```

With token auth:

```bash
curl http://127.0.0.1:8787/api/info -H "Authorization: Bearer $REALITY_API_TOKEN"
```

The Web console is served from `/`.

## HTTP Controls

- `REALITY_MAX_BODY_BYTES` limits JSON request bodies. Default: `1048576`.
- `REALITY_ALLOWED_ORIGINS` is a comma-separated CORS allowlist. Use `*` for local broad access.
- Every response includes `x-request-id`.
