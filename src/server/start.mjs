#!/usr/bin/env node
import process from "node:process";
import { loadEnvFile } from "../platform/env.mjs";

await loadEnvFile();
const { createAppServer } = await import("./http.mjs");
const port = Number.parseInt(process.env.PORT ?? "8787", 10);
const host = process.env.HOST ?? "127.0.0.1";
const server = createAppServer();
server.listen(port, host, () => {
  console.log(`Reality Check Agent Platform listening at http://${host}:${port}`);
});