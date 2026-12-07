import "server-only";
import { createHash } from "node:crypto";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { workFlowId } from "@/lib/workflow-platform/ids";

function text(value, maximum = 500) {
  return String(value ?? "").trim().slice(0, maximum);
}

export function workFlowMigrationContentHash(value) {
  return createHash("sha256").update(JSON.stringify(value ?? null)).digest("hex");
}

export async function putWorkFlowMigrationIdentity({ context, importJobId, sourceSystem, sourceScope, sourceKind, sourceId, destinationKind, destinationId, sourceRevision = null, content = null, state = "active", metadata = {} } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const normalized = {
    sourceSystem: text(sourceSystem, 100), sourceScope: text(sourceScope, 300), sourceKind: text(sourceKind, 100), sourceId: text(sourceId, 500),
    destinationKind: text(destinationKind, 100), destinationId: text(destinationId, 500), sourceRevision: text(sourceRevision, 300) || null,
  };
  if (Object.values(normalized).slice(0, 6).some((value) => !value)) throw Object.assign(new Error("Migration identities require complete source and destination keys."), { code: "VALIDATION_FAILED", status: 400 });
  const contentHash = content === null ? null : workFlowMigrationContentHash(content);
  const rows = await sql`
    INSERT INTO work_flow.migration_identity_map (
      id, organization_id, source_system, source_scope, source_kind, source_id,
      destination_kind, destination_id, first_import_job_id, last_import_job_id,
      source_revision, content_hash, state, metadata_json
    ) VALUES (
      ${workFlowId()}, ${context.organizationId}, ${normalized.sourceSystem}, ${normalized.sourceScope}, ${normalized.sourceKind}, ${normalized.sourceId},
      ${normalized.destinationKind}, ${normalized.destinationId}, ${importJobId}, ${importJobId},
      ${normalized.sourceRevision}, ${contentHash}, ${state}, ${JSON.stringify(metadata)}::jsonb
    )
    ON CONFLICT (organization_id, source_system, source_scope, source_kind, source_id)
    DO UPDATE SET destination_kind = EXCLUDED.destination_kind, destination_id = EXCLUDED.destination_id,
      last_import_job_id = EXCLUDED.last_import_job_id, source_revision = EXCLUDED.source_revision,
      content_hash = EXCLUDED.content_hash, state = EXCLUDED.state,
      metadata_json = work_flow.migration_identity_map.metadata_json || EXCLUDED.metadata_json, updated_at = NOW()
    RETURNING *
  `;
  return rows[0];
}

export async function putWorkFlowImportCheckpoint({ context, importJobId, phase, status = "running", cursor = {}, counters = {}, error = null } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const normalizedPhase = text(phase, 120);
  if (!normalizedPhase) throw Object.assign(new Error("Checkpoint phase is required."), { code: "VALIDATION_FAILED", status: 400 });
  const rows = await sql`
    INSERT INTO work_flow.import_checkpoints (id, organization_id, import_job_id, phase, cursor_json, counters_json, status, error_json)
    VALUES (${workFlowId()}, ${context.organizationId}, ${importJobId}, ${normalizedPhase}, ${JSON.stringify(cursor)}::jsonb, ${JSON.stringify(counters)}::jsonb, ${status}, ${error ? JSON.stringify(error) : null}::jsonb)
    ON CONFLICT (import_job_id, phase) DO UPDATE SET cursor_json = EXCLUDED.cursor_json,
      counters_json = EXCLUDED.counters_json, status = EXCLUDED.status, error_json = EXCLUDED.error_json, updated_at = NOW()
    RETURNING *
  `;
  return rows[0];
}

export async function putWorkFlowImportReconciliation({ context, importJobId, category, sourceKey, destinationKind = null, destinationId = null, outcome, severity = "info", details = {} } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const rows = await sql`
    INSERT INTO work_flow.import_reconciliation (id, organization_id, import_job_id, category, source_key, destination_kind, destination_id, outcome, severity, details_json)
    VALUES (${workFlowId()}, ${context.organizationId}, ${importJobId}, ${text(category, 120)}, ${text(sourceKey, 500)}, ${destinationKind}, ${destinationId}, ${outcome}, ${severity}, ${JSON.stringify(details)}::jsonb)
    ON CONFLICT (import_job_id, category, source_key) DO UPDATE SET destination_kind = EXCLUDED.destination_kind,
      destination_id = EXCLUDED.destination_id, outcome = EXCLUDED.outcome, severity = EXCLUDED.severity,
      details_json = EXCLUDED.details_json, updated_at = NOW()
    RETURNING *
  `;
  return rows[0];
}

export async function putWorkFlowImportReconciliations({ context, importJobId, entries = [] } = {}) {
  if (!entries.length) return 0;
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const normalized = new Map();
  for (const entry of entries) {
    const row = {id: workFlowId(), category: text(entry.category, 120), source_key: text(entry.sourceKey, 500), destination_kind: entry.destinationKind || null, destination_id: entry.destinationId || null, outcome: entry.outcome, severity: entry.severity || "info", details: entry.details || {}};
    normalized.set(JSON.stringify([row.category, row.source_key]), row);
  }
  const rows = [...normalized.values()];
  for (let offset = 0; offset < rows.length; offset += 250) await sql`
    INSERT INTO work_flow.import_reconciliation(id, organization_id, import_job_id, category, source_key, destination_kind, destination_id, outcome, severity, details_json)
    SELECT entry.id::uuid, ${context.organizationId}::uuid, ${importJobId}::uuid, entry.category, entry.source_key, entry.destination_kind, entry.destination_id, entry.outcome, entry.severity, entry.details
    FROM jsonb_to_recordset(${JSON.stringify(rows.slice(offset, offset + 250))}::jsonb) AS entry(id text, category text, source_key text, destination_kind text, destination_id text, outcome text, severity text, details jsonb)
    ON CONFLICT(import_job_id, category, source_key) DO UPDATE SET destination_kind = EXCLUDED.destination_kind, destination_id = EXCLUDED.destination_id, outcome = EXCLUDED.outcome, severity = EXCLUDED.severity, details_json = EXCLUDED.details_json, updated_at = NOW()
  `;
  return rows.length;
}

export async function getWorkFlowImportMigrationState({ context, importJobId } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const [checkpoints, reconciliation, identities] = await Promise.all([
    sql`SELECT phase, status, cursor_json, counters_json, error_json, updated_at FROM work_flow.import_checkpoints WHERE organization_id = ${context.organizationId} AND import_job_id = ${importJobId} ORDER BY created_at`,
    sql`SELECT category, source_key, destination_kind, destination_id, outcome, severity, details_json, updated_at FROM work_flow.import_reconciliation WHERE organization_id = ${context.organizationId} AND import_job_id = ${importJobId} ORDER BY category, source_key`,
    sql`SELECT source_system, source_scope, source_kind, source_id, destination_kind, destination_id, source_revision, content_hash, state, metadata_json, updated_at FROM work_flow.migration_identity_map WHERE organization_id = ${context.organizationId} AND last_import_job_id = ${importJobId} ORDER BY source_kind, source_id`,
  ]);
  const counts = reconciliation.reduce((result, entry) => ({ ...result, [entry.outcome]: (result[entry.outcome] || 0) + 1 }), {});
  return { checkpoints: checkpoints.map((checkpoint) => checkpoint.phase === "discovery" ? { ...checkpoint, cursor_json: { censusComplete: Boolean(checkpoint.cursor_json?.censusComplete), complete: Boolean(checkpoint.cursor_json?.complete) } } : checkpoint), reconciliation, identities, counts };
}
