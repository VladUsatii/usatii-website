import 'server-only';
import { neon } from '@/lib/database';
import { applyManagedShifts } from './managed-shifts';
let ready;
const db = () => neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);
export async function ensureTimeManagementSchema() {
  if (!ready) ready = (async () => {
    const sql = db();
    await sql`CREATE TABLE IF NOT EXISTS timecard_revisions (
      id BIGSERIAL PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('employee','installer')), person_id BIGINT NOT NULL,
      revision INTEGER NOT NULL, shift_key TEXT NOT NULL, removed BOOLEAN NOT NULL DEFAULT FALSE, data JSONB NOT NULL,
      reason TEXT NOT NULL, actor_user_id BIGINT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(kind,person_id,revision)
    )`;
    await sql`CREATE TABLE IF NOT EXISTS employee_time_locations (
      id BIGSERIAL PRIMARY KEY, staff_user_id BIGINT NOT NULL, latitude DOUBLE PRECISION NOT NULL,
      longitude DOUBLE PRECISION NOT NULL, accuracy_meters DOUBLE PRECISION, captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS employee_time_locations_staff_idx ON employee_time_locations(staff_user_id,captured_at DESC)`;
    await sql`CREATE TABLE IF NOT EXISTS timecard_pay_groups(code TEXT PRIMARY KEY)`;
    await sql`CREATE TABLE IF NOT EXISTS timecard_pay_group_members(kind TEXT NOT NULL,person_id BIGINT NOT NULL,code TEXT NOT NULL REFERENCES timecard_pay_groups(code),PRIMARY KEY(kind,person_id))`;
    await sql`CREATE TABLE IF NOT EXISTS timecard_government_jobs (
      id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL UNIQUE, rate_cents INTEGER NOT NULL CHECK(rate_cents>0),
      actor_user_id BIGINT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  })().catch(error => { ready=null; throw error; });
  return ready;
}
export async function managedRevisions(kind, personId) {
  await ensureTimeManagementSchema();
  return db()`SELECT * FROM timecard_revisions WHERE kind=${kind} AND person_id=${personId} ORDER BY revision`;
}
export async function managedTimeDetail(kind, personId, shifts, start, end) {
  const revisions = await managedRevisions(kind, personId);
  const notices = revisions.filter(row => row.removed && new Date(row.created_at) >= start && new Date(row.created_at) < end)
    .map(row => ({id:String(row.id),message:row.data?.correctionSummary || "Removed shift. Reason: " + row.reason}));
  return {shifts:applyManagedShifts(shifts,revisions), notices};
}
export async function governmentJobs() {
  await ensureTimeManagementSchema();
  return db()`SELECT id::text,name,rate_cents AS "rateCents" FROM timecard_government_jobs ORDER BY name`;
}
export async function saveGovernmentJob(name, rate, actor) {
  await ensureTimeManagementSchema();
  // Rates are versioned as separate records; existing shifts retain the applied rate.
  try { return await db()`INSERT INTO timecard_government_jobs(name,rate_cents,actor_user_id) VALUES(${name},${rate},${actor}) RETURNING id`; }
  catch(error) { if(error.code==='23505') throw Object.assign(new Error('That job name already exists. Use a new name for a revised rate.'),{status:409}); throw error; }
}
export async function saveManagedRevision({kind,personId,revision,shiftId,data,reason,removed},actor) {
  await ensureTimeManagementSchema();
  try {
    const [row] = await db()`INSERT INTO timecard_revisions(kind,person_id,revision,shift_key,removed,data,reason,actor_user_id)
      SELECT ${kind},${personId},${revision+1},${shiftId},${removed},${JSON.stringify(data)}::jsonb,${reason},${actor}
      WHERE COALESCE((SELECT MAX(revision) FROM timecard_revisions WHERE kind=${kind} AND person_id=${personId}),0)=${revision} RETURNING id`;
    if (!row) throw Object.assign(new Error('Timecard changed. Refresh and try again.'),{status:409});
    return row;
  } catch(error) { if(error.code==='23505') throw Object.assign(new Error('Timecard changed or this job name already exists. Refresh and try again.'),{status:409}); throw error; }
}

export async function payGroupSettings(kind, personId) {
  await ensureTimeManagementSchema();
  const sql = db();
  const [groups, members] = await Promise.all([
    sql`SELECT code FROM timecard_pay_groups ORDER BY code`,
    sql`SELECT code FROM timecard_pay_group_members WHERE kind=${kind} AND person_id=${personId}`,
  ]);
  return {payGroups:groups.map(row => row.code), payGroup:members[0]?.code || null};
}

export async function assignPayGroup(kind, personId, code) {
  await ensureTimeManagementSchema();
  const sql = db();
  if (!code) return sql`DELETE FROM timecard_pay_group_members WHERE kind=${kind} AND person_id=${personId}`;
  await sql.transaction([
    sql`INSERT INTO timecard_pay_groups(code) VALUES(${code}) ON CONFLICT DO NOTHING`,
    sql`INSERT INTO timecard_pay_group_members(kind,person_id,code) VALUES(${kind},${personId},${code})
        ON CONFLICT(kind,person_id) DO UPDATE SET code=EXCLUDED.code`,
  ]);
}

export async function importAdpPayGroups() {
  const {callAdp} = await import("@/lib/adp/client");
  const codes = new Set();
  for (let skip = 0; ; skip += 100) {
    const response = await callAdp('/hr/v2/workers?$top=100&$skip=' + skip);
    if (response.status === 204) break;
    if (response.status !== 200 || !Array.isArray(response.body?.workers)) throw Object.assign(new Error('ADP worker groups could not be read.'), {status:502});
    for (const worker of response.body.workers) for (const assignment of worker.workAssignments || []) {
      const group = assignment.payrollGroupCode ?? assignment.payGroupCode;
      const code = typeof group === "string" ? group : group?.codeValue;
      if (typeof code === 'string' && code.trim()) codes.add(code.trim());
    }
    if (response.body.workers.length < 100) break;
    if (skip >= 9900) throw Object.assign(new Error('ADP worker listing exceeded the import limit.'),{status:400});
  }
  await ensureTimeManagementSchema();
  await db()`INSERT INTO timecard_pay_groups(code) SELECT jsonb_array_elements_text(${JSON.stringify([...codes])}::jsonb) ON CONFLICT DO NOTHING`;
  return codes.size;
}
