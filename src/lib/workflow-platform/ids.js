import { randomUUID } from "node:crypto";

export function workFlowId() {
  return randomUUID();
}

export function workFlowRank(index = 0) {
  const value = Math.max(0, Math.floor(Number(index) || 0));
  return value.toString(36).padStart(12, "0");
}

export function stableWorkFlowKey(value, fallback = "field") {
  const normalized = String(value || "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
  return normalized || fallback;
}
