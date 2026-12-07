import "server-only";
import { neon } from "@/lib/database";

const db = () => neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);
export const fail = (message, status) =>
  Object.assign(new Error(message), { status });

async function database() {
  const sql = db();
  const [existing] =
    await sql`SELECT to_regclass('time_reimbursements') AS relation`;
  if (existing.relation) return sql;
  await sql.transaction((tx) => [
    tx`SELECT pg_advisory_xact_lock(53912248)`,
    tx`CREATE TABLE IF NOT EXISTS time_reimbursements (
    id uuid PRIMARY KEY, worker_kind text NOT NULL, worker_id bigint NOT NULL,
    worker_name text NOT NULL, shift_id bigint NOT NULL, category text NOT NULL,
    items jsonb NOT NULL, notes text NOT NULL, receipt bytea NOT NULL,
    status text NOT NULL DEFAULT 'Submitted', version integer NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  ]);
  return sql;
}

export async function submitClaim(kind, user, claim, bytes) {
  const sql = await database();
  const shift =
    kind === "installer"
      ? await sql`SELECT id FROM installer_clock_events WHERE id=${claim.shiftId} AND installer_id=${user.id} AND action='clock_in'`
      : await sql`SELECT id FROM employee_time_events WHERE id=${claim.shiftId} AND staff_user_id=${user.id} AND action='clock_in'`;
  if (!shift.length) throw fail("Your shift could not be found.", 404);
  const rows =
    await sql`INSERT INTO time_reimbursements(id, worker_kind, worker_id, worker_name, shift_id, category, items, notes, receipt)
    VALUES (${claim.id}, ${kind}, ${user.id}, ${user.name || user.email || kind}, ${claim.shiftId}, ${claim.category},
      ${JSON.stringify(claim.items)}::jsonb, ${claim.notes}, decode(${bytes.toString("base64")}, 'base64'))
    ON CONFLICT (id) DO NOTHING RETURNING id`;
  if (!rows.length) {
    const existing =
      await sql`SELECT id FROM time_reimbursements WHERE id=${claim.id} AND worker_kind=${kind} AND worker_id=${user.id} AND shift_id=${claim.shiftId}`;
    if (!existing.length) throw fail("Please start a new reimbursement.", 409);
  }
  return { id: claim.id, ok: true };
}

export async function listClaims() {
  const sql = await database();
  const rows =
    await sql`SELECT id, worker_kind, worker_id::text, worker_name, shift_id::text, category, items, notes, status, version, created_at, updated_at
    FROM time_reimbursements ORDER BY created_at DESC, id`;
  return rows.map((row) => ({
    ...row,
    receiptUrl: "/api/dashboard/accounting/reimbursements/?receipt=" + row.id,
  }));
}

export async function receiptImage(id) {
  const sql = await database();
  const [row] =
    await sql`SELECT encode(receipt,'base64') AS image FROM time_reimbursements WHERE id=${id}`;
  if (!row) throw fail("Receipt no longer available.", 404);
  return Buffer.from(row.image, "base64");
}

export async function changeClaim(claim, remove) {
  const sql = await database();
  const rows = remove
    ? await sql`DELETE FROM time_reimbursements WHERE id=${claim.id} AND version=${claim.version} RETURNING id`
    : await sql`UPDATE time_reimbursements SET category=${claim.category}, notes=${claim.notes}, items=${JSON.stringify(claim.items)}::jsonb,
        status=${claim.status}, version=version+1, updated_at=now() WHERE id=${claim.id} AND version=${claim.version} RETURNING id`;
  if (!rows.length)
    throw fail(
      "This reimbursement changed. Reload it before trying again.",
      409,
    );
}
