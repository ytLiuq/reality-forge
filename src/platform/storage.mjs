import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { REPORTS_DIR } from "./config.mjs";
import { ensureDir, readJsonOptional } from "./files.mjs";

const DB_PATH = path.join(REPORTS_DIR, "reality-check.sqlite");
let db = null;
let ready = null;

export async function getDatabase() {
  if (db) return db;
  if (!ready) ready = initDatabase();
  await ready;
  return db;
}

export async function initDatabase(file = DB_PATH) {
  await ensureDir(path.dirname(file));
  db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      workspace TEXT NOT NULL,
      offline INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      started_at TEXT,
      completed_at TEXT,
      error TEXT,
      run_id TEXT,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_jobs_workspace_created ON jobs(workspace, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_jobs_status_created ON jobs(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      job_id TEXT,
      workspace TEXT NOT NULL,
      mode TEXT,
      status TEXT,
      started_at TEXT,
      completed_at TEXT,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_runs_workspace_started ON runs(workspace, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_runs_status_started ON runs(status, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_runs_mode_started ON runs(mode, started_at DESC);

    CREATE TABLE IF NOT EXISTS audit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at TEXT NOT NULL,
      type TEXT NOT NULL,
      workspace TEXT,
      job_id TEXT,
      run_id TEXT,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_events(at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_type_at ON audit_events(type, at DESC);
  `);
  ensureColumn("runs", "start_from", "TEXT");
  ensureColumn("runs", "resume", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn("jobs", "start_from", "TEXT");
  ensureColumn("jobs", "resume", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn("jobs", "source_job_id", "TEXT");
  db.exec("CREATE INDEX IF NOT EXISTS idx_runs_start_from_started ON runs(start_from, started_at DESC)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_jobs_start_from_created ON jobs(start_from, created_at DESC)");
  await migrateLegacyFiles();
  return db;
}

export async function upsertJob(job) {
  const database = await getDatabase();
  database.prepare(`
    INSERT INTO jobs (id, workspace, offline, status, created_at, started_at, completed_at, error, run_id, start_from, resume, source_job_id, payload_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      workspace=excluded.workspace,
      offline=excluded.offline,
      status=excluded.status,
      started_at=excluded.started_at,
      completed_at=excluded.completed_at,
      error=excluded.error,
      run_id=excluded.run_id,
      start_from=excluded.start_from,
      resume=excluded.resume,
      source_job_id=excluded.source_job_id,
      payload_json=excluded.payload_json
  `).run(job.id, job.workspace, job.offline ? 1 : 0, job.status, job.createdAt, job.startedAt, job.completedAt, job.error, job.run?.id ?? null, job.startFrom ?? null, job.resume ? 1 : 0, job.sourceJobId ?? null, JSON.stringify(job));
  if (job.run?.id) await upsertRun(job.run, { jobId: job.id, workspace: job.workspace });
}

export async function listJobs({ workspace = null, status = null, offline = null, limit = 500 } = {}) {
  const database = await getDatabase();
  const { where, params } = buildWhere([
    ["workspace", workspace],
    ["status", status],
    ["offline", offline == null ? null : offline ? 1 : 0],
  ]);
  return database.prepare(`SELECT payload_json FROM jobs ${where} ORDER BY created_at DESC LIMIT ?`).all(...params, normalizeLimit(limit)).map(rowToJson);
}

export async function getJob(id) {
  const database = await getDatabase();
  const row = database.prepare("SELECT payload_json FROM jobs WHERE id = ?").get(id);
  return row ? rowToJson(row) : null;
}

export async function upsertRun(run, { jobId = null, workspace = run.workspace } = {}) {
  const database = await getDatabase();
  database.prepare(`
    INSERT INTO runs (id, job_id, workspace, mode, status, started_at, completed_at, start_from, resume, payload_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      job_id=excluded.job_id,
      workspace=excluded.workspace,
      mode=excluded.mode,
      status=excluded.status,
      started_at=excluded.started_at,
      completed_at=excluded.completed_at,
      start_from=excluded.start_from,
      resume=excluded.resume,
      payload_json=excluded.payload_json
  `).run(run.id, jobId, workspace, run.mode ?? null, run.status ?? null, run.startedAt ?? null, run.completedAt ?? null, run.startFrom ?? null, run.resume ? 1 : 0, JSON.stringify(run));
}

export async function listRuns({ workspace = null, status = null, mode = null, startFrom = null, from = null, to = null, limit = 100 } = {}) {
  const database = await getDatabase();
  const filters = [
    ["workspace", workspace],
    ["status", status],
    ["mode", mode],
    ["start_from", startFrom],
  ];
  const { whereParts, params } = buildWhereParts(filters);
  if (from) {
    whereParts.push("started_at >= ?");
    params.push(from);
  }
  if (to) {
    whereParts.push("started_at <= ?");
    params.push(to);
  }
  const where = whereParts.length ? `WHERE ${whereParts.join(" AND ")}` : "";
  return database.prepare(`SELECT payload_json FROM runs ${where} ORDER BY started_at DESC LIMIT ?`).all(...params, normalizeLimit(limit)).map(rowToJson);
}

export async function getRun(id) {
  const database = await getDatabase();
  const row = database.prepare("SELECT payload_json FROM runs WHERE id = ?").get(id);
  return row ? rowToJson(row) : null;
}

export async function insertAudit(event) {
  const database = await getDatabase();
  const record = { at: new Date().toISOString(), ...event };
  database.prepare("INSERT INTO audit_events (at, type, workspace, job_id, run_id, payload_json) VALUES (?, ?, ?, ?, ?, ?)")
    .run(record.at, record.type ?? "event", record.workspace ?? null, record.job ?? record.jobId ?? null, record.run ?? record.runId ?? null, JSON.stringify(record));
  return record;
}

export async function listAudit({ limit = 100 } = {}) {
  const database = await getDatabase();
  return database.prepare("SELECT payload_json FROM audit_events ORDER BY at DESC LIMIT ?").all(normalizeLimit(limit)).map(rowToJson);
}

export async function pruneStorage({ keepJobs = 500, keepRuns = 500, keepAudit = 1000 } = {}) {
  const database = await getDatabase();
  const before = await storageStats();
  pruneTable(database, "jobs", "created_at", keepJobs);
  pruneTable(database, "runs", "started_at", keepRuns);
  pruneTable(database, "audit_events", "at", keepAudit);
  database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  const after = await storageStats();
  return { before, after };
}

export async function storageStats() {
  const database = await getDatabase();
  const one = (sql) => database.prepare(sql).get()?.count ?? 0;
  return {
    path: DB_PATH,
    jobs: one("SELECT COUNT(*) AS count FROM jobs"),
    runs: one("SELECT COUNT(*) AS count FROM runs"),
    auditEvents: one("SELECT COUNT(*) AS count FROM audit_events"),
  };
}

async function migrateLegacyFiles() {
  const jobs = await readJsonOptional(path.join(REPORTS_DIR, "jobs.json"));
  if (Array.isArray(jobs)) {
    for (const job of jobs) await upsertJob(job);
  }
  const auditPath = path.join(REPORTS_DIR, "audit.jsonl");
  let auditRaw = "";
  try {
    const { promises: fs } = await import("node:fs");
    auditRaw = await fs.readFile(auditPath, "utf8");
  } catch {
    return;
  }
  const database = db;
  const existing = database.prepare("SELECT COUNT(*) AS count FROM audit_events").get()?.count ?? 0;
  if (existing > 0) return;
  for (const line of auditRaw.split(/\r?\n/).filter(Boolean)) {
    try {
      const event = JSON.parse(line);
      database.prepare("INSERT INTO audit_events (at, type, workspace, job_id, run_id, payload_json) VALUES (?, ?, ?, ?, ?, ?)")
        .run(event.at ?? new Date().toISOString(), event.type ?? "event", event.workspace ?? null, event.job ?? event.jobId ?? null, event.run ?? event.runId ?? null, JSON.stringify(event));
    } catch {
      // Ignore malformed legacy audit lines.
    }
  }
}

function ensureColumn(table, name, type) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name);
  if (!columns.includes(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
}

function buildWhere(filters) {
  const { whereParts, params } = buildWhereParts(filters);
  return { where: whereParts.length ? `WHERE ${whereParts.join(" AND ")}` : "", params };
}

function buildWhereParts(filters) {
  const whereParts = [];
  const params = [];
  for (const [column, value] of filters) {
    if (value == null || value === "") continue;
    whereParts.push(`${column} = ?`);
    params.push(value);
  }
  return { whereParts, params };
}

function pruneTable(database, table, orderColumn, keep) {
  const limit = normalizeLimit(keep);
  database.prepare(`DELETE FROM ${table} WHERE rowid NOT IN (SELECT rowid FROM ${table} ORDER BY ${orderColumn} DESC LIMIT ?)`)
    .run(limit);
}

function normalizeLimit(value) {
  const parsed = Number.parseInt(String(value ?? 100), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 100;
  return Math.min(parsed, 5000);
}

function rowToJson(row) {
  return JSON.parse(row.payload_json);
}
