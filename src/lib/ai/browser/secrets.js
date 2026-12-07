import "server-only";

import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";

function encryptionKey() {
  const configured = String(process.env.AI_BROWSER_SECRET_KEY || process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || "").trim();
  if (!configured) throw Object.assign(new Error("AI_BROWSER_SECRET_KEY (or AUTH_SECRET) is required for browser credential handoff."), { code: "BROWSER_SECRET_KEY_MISSING" });
  return createHash("sha256").update(configured).digest();
}

export function encryptBrowserSecret(value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { reference: `browser_secret_${randomUUID()}`, ciphertext: Buffer.concat([iv, tag, encrypted]).toString("base64url") };
}

export function decryptBrowserSecret(ciphertext) {
  const bytes = Buffer.from(String(ciphertext || ""), "base64url");
  if (bytes.length < 29) throw Object.assign(new Error("Browser secret is invalid."), { code: "BROWSER_SECRET_INVALID" });
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8"));
}

