import { promises as fs } from "node:fs";
import path from "node:path";
import { ROOT } from "./config.mjs";

export async function loadEnvFile(file = path.join(ROOT, ".env"), env = process.env) {
  let raw = "";
  try {
    raw = await fs.readFile(file, "utf8");
  } catch {
    return { loaded: false, file, keys: [] };
  }
  const keys = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index <= 0) continue;
    const key = trimmed.slice(0, index).trim();
    const value = unquote(trimmed.slice(index + 1).trim());
    if (!key || Object.prototype.hasOwnProperty.call(env, key)) continue;
    env[key] = value;
    keys.push(key);
  }
  return { loaded: true, file, keys };
}

function unquote(value) {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  return value;
}
