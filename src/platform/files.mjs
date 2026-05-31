import { promises as fs } from "node:fs";
import path from "node:path";
import { ROOT } from "./config.mjs";

export async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}

export async function writeIfMissing(file, content) {
  if (await pathExists(file)) return false;
  await ensureDir(path.dirname(file));
  await fs.writeFile(file, content, "utf8");
  return true;
}

export async function pathExists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

export async function readOptional(file) {
  try {
    return await fs.readFile(file, "utf8");
  } catch {
    return "";
  }
}

export async function readJsonOptional(file) {
  const raw = await readOptional(file);
  if (!raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function writeJson(file, value) {
  await ensureDir(path.dirname(file));
  await fs.writeFile(file, JSON.stringify(value, null, 2) + "\n", "utf8");
}

export async function listMarkdownFiles(dir) {
  if (!(await pathExists(dir))) return [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".md"))
    .map((entry) => path.join(dir, entry.name))
    .sort();
}

export function slugify(value) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-")
    .replace(/^-+|-+$/g, "") || "workspace";
}

export function relativeToRoot(file) {
  return path.relative(ROOT, file).replace(/\\/g, "/");
}

export function relativeToWorkspace(workspace, file) {
  return path.relative(workspace, file).replace(/\\/g, "/");
}

export function wordCount(text) {
  if (!text) return 0;
  const asciiWords = text.match(/[A-Za-z0-9_'-]+/g) ?? [];
  const cjkChars = text.match(/[\u4e00-\u9fff]/g) ?? [];
  return asciiWords.length + cjkChars.length;
}
