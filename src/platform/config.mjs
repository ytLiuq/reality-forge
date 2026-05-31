import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const PROMPT_DIR = path.join(ROOT, "prompts");
export const WORKSPACES_DIR = path.join(ROOT, "workspaces");
export const REPORTS_DIR = path.join(ROOT, "reports");

export function loadRuntimeConfig(env = process.env) {
  return {
    apiKey: env.OPENAI_API_KEY ?? "",
    baseUrl: stripTrailingSlash(env.OPENAI_BASE_URL ?? "https://api.openai.com/v1"),
    model: env.REALITY_MODEL ?? "gpt-4.1",
    temperature: parseNumber(env.REALITY_TEMPERATURE, 0.2),
    timeoutMs: parseInteger(env.REALITY_TIMEOUT_MS, 120000),
    retries: parseInteger(env.REALITY_RETRIES, 2),
    concurrency: Math.max(1, parseInteger(env.REALITY_CONCURRENCY, 3)),
    maxPromptChars: Math.max(8000, parseInteger(env.REALITY_MAX_PROMPT_CHARS, 120000)),
  };
}

export function resolveWorkspaceArg(value, cwd = process.cwd()) {
  if (!value) return path.join(WORKSPACES_DIR, "demo");
  return path.resolve(cwd, value);
}

function stripTrailingSlash(value) {
  return String(value).replace(/\/+$/, "");
}

function parseNumber(value, fallback) {
  const parsed = Number.parseFloat(value ?? "");
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseInteger(value, fallback) {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}
