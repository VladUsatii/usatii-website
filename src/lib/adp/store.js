import "server-only";
import { neon } from "@/lib/database";
import { randomUUID } from "node:crypto";
import { adpError, mappingSchema, nextScheduledAt } from "./model";

export const adpSql = () => neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);
let ready;
// Only new integration tables. This never alters the live clock tables.
export async function ensureAdpSchema() {
  if (!ready) ready = (async () => {
    const sql = adpSql();
    await sql.transaction(tx => [
      tx`SELECT pg_advisory_xact_lock(7341071)`,
      tx`CREATE TABLE IF NOT EXISTS adp_time_mappings (
        id BIGSERIAL PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('employee','installer')), person_id BIGINT NOT NULL,
        associate_oid TEXT NOT NULL, work_assignment_id TEXT NOT NULL, position_id TEXT NOT NULL,
        config JSONB NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
        updated_by BIGINT NOT NULL, next_run_at TIMESTAMPTZ, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(kind,person_id), UNIQUE(associate_oid,position_id)
      )`,
      tx`CREATE TABLE IF NOT EXISTS adp_time_jobs (
        id UUID PRIMARY KEY, mapping_id BIGINT NOT NULL REFERENCES adp_time_mappings(id), mapping_revision INTEGER NOT NULL,
        direction TEXT NOT NULL CHECK(direction IN ('import','export')), status TEXT NOT NULL DEFAULT 'queued',
        requested_by BIGINT NOT NULL, request_key TEXT NOT NULL, parameters JSONB NOT NULL,
        result JSONB NOT NULL DEFAULT '{}'::jsonb, status_path TEXT, next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(requested_by,request_key,mapping_id,direction)
      )`,
      tx`CREATE INDEX IF NOT EXISTS adp_time_jobs_due_idx ON adp_time_jobs(status,next_attempt_at)`,
      tx`CREATE TABLE IF NOT EXISTS adp_time_records (
        id BIGSERIAL PRIMARY KEY, mapping_id BIGINT NOT NULL REFERENCES adp_time_mappings(id), entry_id TEXT NOT NULL,
        work_day DATE NOT NULL, started_at TIMESTAMPTZ, ended_at TIMESTAMPTZ, hours NUMERIC(12,6),
        time_type TEXT NOT NULL, entry_code TEXT NOT NULL, fingerprint TEXT NOT NULL, payload JSONB NOT NULL,
        status TEXT NOT NULL, imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(mapping_id,entry_id)
      )`,
      tx`CREATE TABLE IF NOT EXISTS adp_time_exports (
        mapping_id BIGINT NOT NULL REFERENCES adp_time_mappings(id), entry_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
        job_id UUID NOT NULL REFERENCES adp_time_jobs(id), status TEXT NOT NULL, snapshot JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(mapping_id,entry_id)
      )`,
      tx`CREATE TABLE IF NOT EXISTS adp_time_audit (
        id BIGSERIAL PRIMARY KEY, actor_id BIGINT NOT NULL, mapping_id BIGINT, action TEXT NOT NULL,
        details JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      tx`CREATE TABLE IF NOT EXISTS adp_time_worker (
        id INTEGER PRIMARY KEY CHECK(id=1), token UUID, locked_until TIMESTAMPTZ, next_export_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      tx`INSERT INTO adp_time_worker(id) VALUES(1) ON CONFLICT DO NOTHING`,
    ]);
  })().catch(error => { ready = null; throw error; });
  return ready;
}
export function mapMapping(row) {
  return { ...row.config, id: String(row.id), revision: row.revision, updatedBy: String(row.updated_by), nextRunAt: row.next_run_at };
}
export async function listMappings() {
  await ensureAdpSchema();
  return (await adpSql()`SELECT * FROM adp_time_mappings ORDER BY kind,person_id`).map(mapMapping);
}
export async function audit(actorId, mappingId, action, details = {}) {
  await adpSql()`INSERT INTO adp_time_audit(actor_id,mapping_id,action,details) VALUES(${actorId},${mappingId},${action},${JSON.stringify(details)}::jsonb)`;
}
export async function saveMapping(input, actorId) {
  const config = mappingSchema.parse(input);
  if (config.schedule.enabled && ((config.schedule.direction !== "export" && !config.importEnabled) || (config.schedule.direction !== "import" && !config.exportEnabled))) throw adpError("Enable each scheduled direction for this person first.");
  await ensureAdpSchema();
  const lock = await acquireWorker();
  if (!lock) throw adpError("A transfer is running. Try saving this mapping again shortly.", 409);
  try {
  const sql = adpSql();
  const [active] = await sql`SELECT id FROM adp_time_jobs WHERE mapping_id IN (SELECT id FROM adp_time_mappings WHERE kind=${config.kind} AND person_id=${config.personId}) AND status IN ('running','pending') LIMIT 1`;
  const [existing] = await sql`SELECT * FROM adp_time_mappings WHERE kind=${config.kind} AND person_id=${config.personId}`;
  if (existing && (existing.associate_oid !== config.associateOID || existing.work_assignment_id !== config.workAssignmentID || existing.position_id !== config.positionID)) throw adpError("A linked person's ADP identity cannot be reassigned because their transfer history belongs to that identity.", 409);
  if (active) throw adpError("Resolve this person's pending transfers before changing their mapping.", 409);
  const [row] = await sql`INSERT INTO adp_time_mappings(kind,person_id,associate_oid,work_assignment_id,position_id,config,updated_by,next_run_at)
    VALUES(${config.kind},${config.personId},${config.associateOID},${config.workAssignmentID},${config.positionID},${JSON.stringify(config)}::jsonb,${actorId},${nextScheduledAt(config.schedule)})
    ON CONFLICT(kind,person_id) DO UPDATE SET config=EXCLUDED.config,updated_by=EXCLUDED.updated_by,next_run_at=EXCLUDED.next_run_at,revision=adp_time_mappings.revision+1,updated_at=NOW() RETURNING *`;
  await audit(actorId, row.id, "mapping.saved", { revision: row.revision, config });
  return mapMapping(row);
  } finally { await releaseWorker(lock); }
}
export async function enqueueJobs({ mappings, direction, actorId, requestId, parameters }) {
  await ensureAdpSchema();
  const jobs = [];
  for (const mapping of mappings) {
    for (const mode of direction === "both" ? ["import", "export"] : [direction]) {
      if (!mapping[`${mode}Enabled`]) throw adpError(`${mode === "import" ? "Import" : "Export"} is disabled for a selected person.`, 409);
    }
  }
  const sql = adpSql();
  // One transaction prevents a partially queued bulk request.
  const results = await sql.transaction(tx => mappings.flatMap(mapping => (direction === "both" ? ["import", "export"] : [direction]).map(mode => tx`
    INSERT INTO adp_time_jobs(id,mapping_id,mapping_revision,direction,requested_by,request_key,parameters)
    VALUES(${randomUUID()},${mapping.id},${mapping.revision},${mode},${actorId},${requestId},${JSON.stringify(parameters)}::jsonb)
    ON CONFLICT(requested_by,request_key,mapping_id,direction) DO UPDATE SET request_key=EXCLUDED.request_key RETURNING id,status`)));
  for (const rows of results) jobs.push(...rows);
  await audit(actorId, null, "jobs.queued", { requestId, jobIds: jobs.map(job => job.id) });
  return jobs;
}
export async function listJobs({ jobId = null } = {}) {
  await ensureAdpSchema();
  return adpSql()`SELECT j.id,j.mapping_id AS "mappingId",m.kind,m.person_id::text AS "personId",j.direction,j.status,j.parameters,j.result,(j.status_path IS NOT NULL) AS "canCheckStatus",EXISTS(SELECT 1 FROM adp_time_exports e WHERE e.job_id=j.id) AS "canReconcile",j.created_at AS "createdAt",j.updated_at AS "updatedAt",j.next_attempt_at AS "nextAttemptAt" FROM adp_time_jobs j JOIN adp_time_mappings m ON m.id=j.mapping_id
    WHERE (${jobId}::uuid IS NULL OR j.id=${jobId}::uuid) ORDER BY j.created_at DESC LIMIT 100`;
}
export async function listImported({ kind, personId, from, to }) {
  const sql = adpSql();
  // Reading a worker's Timecard must not initialize or migrate any database tables.
  const [tables] = await sql`SELECT to_regclass('adp_time_records') AS records,to_regclass('adp_time_mappings') AS mappings`;
  if (!tables?.records || !tables?.mappings) return [];
  return sql`SELECT r.id::text,r.entry_id AS "entryId",r.work_day::text AS day,r.started_at AS "startedAt",r.ended_at AS "endedAt",r.hours::float8 AS hours,r.time_type AS "timeType",r.entry_code AS "entryCode",r.status,r.imported_at AS "importedAt",'adp' AS source
    FROM adp_time_records r JOIN adp_time_mappings m ON m.id=r.mapping_id
    WHERE m.kind=${kind} AND m.person_id=${personId} AND r.work_day>=(${from}::timestamptz AT TIME ZONE (m.config->>'timeZone'))::date AND r.work_day<= ((${to}::timestamptz-INTERVAL '1 millisecond') AT TIME ZONE (m.config->>'timeZone'))::date
    ORDER BY r.work_day DESC,r.id DESC`;
}
export async function acquireWorker() {
  await ensureAdpSchema();
  const token = randomUUID();
  const [row] = await adpSql()`UPDATE adp_time_worker SET token=${token},locked_until=NOW()+INTERVAL '15 minutes' WHERE id=1 AND (locked_until IS NULL OR locked_until<NOW()) RETURNING token`;
  return row ? token : null;
}
export async function releaseWorker(token) { await adpSql()`UPDATE adp_time_worker SET token=NULL,locked_until=NULL WHERE id=1 AND token=${token}`; }
export async function updateJob(jobId, status, result, { statusPath = null, nextAttemptAt = new Date().toISOString() } = {}) {
  await adpSql()`UPDATE adp_time_jobs SET status=${status},result=${JSON.stringify(result)}::jsonb,status_path=${statusPath},next_attempt_at=${nextAttemptAt},updated_at=NOW() WHERE id=${jobId}`;
}
