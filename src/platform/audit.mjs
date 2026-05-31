import { insertAudit, listAudit } from "./storage.mjs";

export async function appendAudit(event) {
  return insertAudit(event);
}

export async function readAudit({ limit = 100 } = {}) {
  return listAudit({ limit });
}
