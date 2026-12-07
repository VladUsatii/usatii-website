import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { neon } from "@/lib/database";

export function bankEncryptionReady() {
  return /^[a-f0-9]{64}$/i.test(process.env.PLAID_BANK_ENCRYPTION_KEY || "");
}

function key() {
  if (!bankEncryptionReady()) throw new Error("Bank encryption key is missing.");
  return Buffer.from(process.env.PLAID_BANK_ENCRYPTION_KEY, "hex");
}

export function sealBankValue(value, scope) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(scope));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
}

export function openBankValue(value, scope) {
  const bytes = Buffer.from(value, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key(), bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(scope));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8"));
}

let schema;
export async function bankDatabase() {
  const sql = neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);
  schema ||= sql`CREATE TABLE IF NOT EXISTS employee_payout_banks (
    environment TEXT NOT NULL, staff_user_id BIGINT NOT NULL, linked_bank TEXT,
    pending_session TEXT, pending_until TIMESTAMPTZ, finish_claim UUID,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (environment, staff_user_id)
  )`.catch(error => { schema = null; throw error; });
  await schema;
  return sql;
}

export async function linkedPayoutBank(environment, staffId) {
  if (!bankEncryptionReady()) return null;
  const sql = await bankDatabase();
  const [row] = await sql`SELECT linked_bank FROM employee_payout_banks WHERE environment=${environment} AND staff_user_id=${staffId}`;
  return row?.linked_bank ? openBankValue(row.linked_bank, `bank:${environment}:${staffId}`) : null;
}
