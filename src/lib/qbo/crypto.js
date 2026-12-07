import { playgroundContext } from "@/lib/playground/context";
import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";

function keyMaterial() {
  const raw = String(playgroundContext()?.mode === "playground" ? (process.env.NEXTAUTH_SECRET || "rebuildit-playground-test-token-key") : (process.env.QBO_TOKEN_ENCRYPTION_KEY || process.env.AUTH_SECRET || "")).trim();
  if (!raw || raw.length < 16) return null;
  return createHash("sha256").update(raw).digest();
}

export function isQboTokenEncryptionConfigured() {
  return Boolean(keyMaterial());
}

export function encryptQboSecret(value) {
  const key = keyMaterial();
  if (!key) {
    throw new Error("QBO_TOKEN_ENCRYPTION_KEY or AUTH_SECRET is required before storing QuickBooks tokens.");
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(String(value || ""), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export function decryptQboSecret(value) {
  const key = keyMaterial();
  if (!key) {
    throw new Error("QBO token encryption key is not configured.");
  }
  const [version, ivRaw, tagRaw, ciphertextRaw] = String(value || "").split(".");
  if (version !== "v1" || !ivRaw || !tagRaw || !ciphertextRaw) {
    throw new Error("Unsupported encrypted QuickBooks token format.");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivRaw, "base64url"));
  decipher.setAuthTag(Buffer.from(tagRaw, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextRaw, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

export function timingSafeStringEqual(left, right) {
  const leftBuffer = Buffer.from(String(left || ""));
  const rightBuffer = Buffer.from(String(right || ""));
  if (leftBuffer.length !== rightBuffer.length) return false;
  return timingSafeEqual(leftBuffer, rightBuffer);
}
