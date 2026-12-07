import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

function signingSecret() {
  return String(process.env.QBO_WORKER_SECRET || process.env.QBO_TOKEN_ENCRYPTION_KEY || "").trim();
}

export function signQboAssistantSnapshot(snapshot) {
  const secret = signingSecret();
  if (!secret) return "";
  return createHmac("sha256", secret).update(JSON.stringify(snapshot || {})).digest("hex");
}

export function verifyQboAssistantSnapshot(snapshot, signature) {
  const expected = signQboAssistantSnapshot(snapshot);
  const supplied = String(signature || "").trim().toLowerCase();
  if (!expected || !/^[a-f0-9]{64}$/.test(supplied)) return false;
  return timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(supplied, "hex"));
}
