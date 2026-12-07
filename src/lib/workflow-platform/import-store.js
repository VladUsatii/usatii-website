import "server-only";
import { createHash } from "node:crypto";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { workFlowId } from "@/lib/workflow-platform/ids";
import { assertWorkFlowBoardPermission, createWorkFlowItem, getWorkFlowBoard } from "@/lib/workflow-platform/store";
import { getWorkFlowImportMigrationState } from "@/lib/workflow-platform/migration-store";
import { transitionWorkFlowBoard } from "@/lib/workflow-platform/board-lifecycle-store";

export function parseWorkFlowCsv(csvText) {
  const rows = []; let row = []; let value = ""; let quoted = false;
  const text = String(csvText || "").replace(/^\uFEFF/, "");
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { value += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else value += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(value); value = ""; }
    else if (char === "\n") { row.push(value.replace(/\r$/, "")); if (row.some((cell) => cell !== "")) rows.push(row); row = []; value = ""; }
    else value += char;
  }
  row.push(value.replace(/\r$/, "")); if (row.some((cell) => cell !== "")) rows.push(row);
  if (!rows.length) return { headers: [], records: [] };
  const headers = rows[0].map((header, index) => String(header || `Column ${index + 1}`).trim());
  return { headers, records: rows.slice(1).map((cells, rowIndex) => ({ key: String(rowIndex + 2), values: Object.fromEntries(headers.map((header, index) => [header, cells[index] ?? ""])) })) };
}

function normalized(value) { return String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""); }

export async function analyzeWorkFlowImport({ context, boardId, csvText } = {}) {
  await ensureWorkFlowPlatformSchema(); await assertWorkFlowBoardPermission({ ...context, boardId, permission: "item.create" });
  const board = await getWorkFlowBoard({ organizationId: context.organizationId, principalId: context.principalId, boardId, includeItems: false });
  if (!board) throw Object.assign(new Error("Board not found."), { code: "NOT_FOUND", status: 404 });
  const parsed = parseWorkFlowCsv(csvText);
  if (!parsed.headers.length || !parsed.records.length) throw Object.assign(new Error("The CSV must contain a header and at least one data row."), { code: "VALIDATION_FAILED", status: 400 });
  const columns = board.columns.map((column) => ({ id: column.id, stableKey: column.stableKey, label: column.label, type: column.type, required: column.required, readOnly: column.readOnly }));
  const mapping = Object.fromEntries(parsed.headers.map((header) => { const key = normalized(header); const column = columns.find((entry) => normalized(entry.label) === key || normalized(entry.stableKey) === key); return [header, column?.type === "name" ? "name" : column?.stableKey || null]; }));
  return { sourceKind: "csv", checksumSha256: createHash("sha256").update(String(csvText)).digest("hex"), headers: parsed.headers, rowCount: parsed.records.length, sample: parsed.records.slice(0, 10).map((record) => record.values), suggestedMapping: mapping, unmappedHeaders: parsed.headers.filter((header) => !mapping[header]), columns };
}

export async function executeWorkFlowImport({ context, boardId, csvText, mapping, groupId, idempotencyKey, domainActor } = {}) {
  const analysis = await analyzeWorkFlowImport({ context, boardId, csvText });
  const sql = getWorkFlowSql();
  const existing = await sql`SELECT id FROM work_flow.import_jobs WHERE organization_id = ${context.organizationId} AND requested_by_principal_id = ${context.principalId} AND options_json->>'idempotencyKey' = ${idempotencyKey} LIMIT 1`;
  if (existing[0]) return { ...(await getWorkFlowImportJob({ context, importId: existing[0].id, includeRecords: true })), replayed: true };
  const jobId = workFlowId(); const parsed = parseWorkFlowCsv(csvText);
  await sql`INSERT INTO work_flow.import_jobs (id, organization_id, board_id, source_kind, requested_by_principal_id, status, mapping_json, options_json, started_at) VALUES (${jobId}, ${context.organizationId}, ${boardId}, 'csv', ${context.principalId}, 'running', ${JSON.stringify(mapping)}::jsonb, ${JSON.stringify({ groupId: groupId || null, idempotencyKey, checksumSha256: analysis.checksumSha256 })}::jsonb, NOW())`;
  let imported = 0; let failed = 0;
  for (const record of parsed.records) {
    const nameHeader = Object.entries(mapping).find(([, destination]) => destination === "name")?.[0];
    const name = String(record.values[nameHeader] || "").trim();
    const values = Object.fromEntries(Object.entries(mapping).filter(([, destination]) => destination && destination !== "name").map(([header, destination]) => [destination, record.values[header]]));
    try {
      if (!name) throw Object.assign(new Error("The mapped item name is empty."), { code: "REQUIRED_FIELD_MISSING" });
      const created = await createWorkFlowItem({ context, boardId, input: { name, groupId, values }, idempotencyKey: `${idempotencyKey}:row:${record.key}`, domainActor });
      await sql`INSERT INTO work_flow.import_records (id, organization_id, import_job_id, source_record_key, source_payload_json, destination_item_id, status) VALUES (${workFlowId()}, ${context.organizationId}, ${jobId}, ${record.key}, ${JSON.stringify(record.values)}::jsonb, ${created.item.id}, 'imported')`;
      imported += 1;
    } catch (error) {
      await sql`INSERT INTO work_flow.import_records (id, organization_id, import_job_id, source_record_key, source_payload_json, status, error_json) VALUES (${workFlowId()}, ${context.organizationId}, ${jobId}, ${record.key}, ${JSON.stringify(record.values)}::jsonb, 'failed', ${JSON.stringify({ code: error.code || "IMPORT_FAILED", message: error.message })}::jsonb)`;
      failed += 1;
    }
  }
  const result = { total: parsed.records.length, imported, failed };
  await sql`UPDATE work_flow.import_jobs SET status = ${failed ? 'completed_with_errors' : 'completed'}, result_json = ${JSON.stringify(result)}::jsonb, finished_at = NOW() WHERE id = ${jobId}`;
  return { job: { id: jobId, boardId, status: failed ? "completed_with_errors" : "completed", result } };
}

export async function getWorkFlowImportJob({ context, importId, includeRecords = false } = {}) {
  await ensureWorkFlowPlatformSchema(); const sql = getWorkFlowSql();
  const jobs = await sql`SELECT * FROM work_flow.import_jobs WHERE id = ${importId} AND organization_id = ${context.organizationId} LIMIT 1`;
  if (!jobs[0]) throw Object.assign(new Error("Import job not found."), { code: "NOT_FOUND", status: 404 });
  if (jobs[0].board_id) await assertWorkFlowBoardPermission({ ...context, boardId: jobs[0].board_id, permission: "board.read" });
  const records = includeRecords ? await sql`SELECT source_record_key, destination_item_id, status, warnings_json, error_json, created_at FROM work_flow.import_records WHERE import_job_id = ${importId} ORDER BY source_record_key` : [];
  const migration = jobs[0].source_kind === "monday" ? await getWorkFlowImportMigrationState({ context, importJobId: importId }) : null;
  return { job: { id: jobs[0].id, boardId: jobs[0].board_id, sourceKind: jobs[0].source_kind, status: jobs[0].status, attempts: Number(jobs[0].attempts || 0), availableAt: jobs[0].available_at, lastHeartbeatAt: jobs[0].last_heartbeat_at, cancelRequestedAt: jobs[0].cancel_requested_at, rolledBackAt: jobs[0].rolled_back_at, mapping: jobs[0].mapping_json, result: jobs[0].result_json, error: jobs[0].error_json, createdAt: jobs[0].created_at, startedAt: jobs[0].started_at, finishedAt: jobs[0].finished_at }, records: records.map((record) => ({ sourceRecordKey: record.source_record_key, destinationItemId: record.destination_item_id, status: record.status, warnings: record.warnings_json, error: record.error_json, createdAt: record.created_at })), migration };
}

export async function controlWorkFlowImportJob({ context, importId, action } = {}) {
  await ensureWorkFlowPlatformSchema(); const sql = getWorkFlowSql();
  const rows = await sql`SELECT * FROM work_flow.import_jobs WHERE id = ${importId} AND organization_id = ${context.organizationId} LIMIT 1`;
  const job = rows[0];
  if (!job) throw Object.assign(new Error("Import job not found."), { code: "NOT_FOUND", status: 404 });
  if (job.board_id) await assertWorkFlowBoardPermission({ ...context, boardId: job.board_id, permission: action === "rollback" ? "board.delete" : "board.read" });
  if (action === "retry") {
    if (!["failed", "canceled"].includes(job.status)) throw Object.assign(new Error("Only failed or canceled imports can be retried."), { code: "VALIDATION_FAILED", status: 409 });
    await sql`UPDATE work_flow.import_jobs SET status = 'queued', error_json = NULL, available_at = NOW(), finished_at = NULL, cancel_requested_at = NULL, leased_at = NULL, lease_owner = NULL WHERE id = ${importId}`;
    return { job: { id: importId, boardId: job.board_id, status: "queued" } };
  }
  if (action === "cancel") {
    if (!["queued", "retrying", "running"].includes(job.status)) throw Object.assign(new Error("This import is not running."), { code: "VALIDATION_FAILED", status: 409 });
    const immediate = job.status !== "running";
    await sql`UPDATE work_flow.import_jobs SET cancel_requested_at = NOW(), status = ${immediate ? "canceled" : "running"}, finished_at = ${immediate ? new Date().toISOString() : null} WHERE id = ${importId}`;
    return { job: { id: importId, boardId: job.board_id, status: immediate ? "canceled" : "canceling" } };
  }
  if (action === "rollback") {
    if (["queued", "retrying", "running"].includes(job.status)) throw Object.assign(new Error("Cancel the active import before rolling it back."), { code: "VALIDATION_FAILED", status: 409 });
    if (!job.board_id) throw Object.assign(new Error("This import did not create a destination board."), { code: "VALIDATION_FAILED", status: 409 });
    if (!job.rolled_back_at) {
      const boards = await sql`SELECT revision, state FROM work_flow.boards WHERE id = ${job.board_id} AND organization_id = ${context.organizationId} LIMIT 1`;
      if (boards[0] && boards[0].state !== "trashed") await transitionWorkFlowBoard({ context, boardId: job.board_id, action: "trash", expectedRevision: String(boards[0].revision) });
      await sql.transaction([
        sql`UPDATE work_flow.import_jobs SET status = 'rolled_back', rolled_back_at = NOW(), finished_at = COALESCE(finished_at, NOW()) WHERE id = ${importId}`,
        sql`UPDATE work_flow.migration_identity_map SET state = 'deleted', updated_at = NOW() WHERE organization_id = ${context.organizationId} AND last_import_job_id = ${importId}`,
      ]);
    }
    return { job: { id: importId, boardId: job.board_id, status: "rolled_back", recoverable: true } };
  }
  throw Object.assign(new Error("Unsupported import action."), { code: "VALIDATION_FAILED", status: 400 });
}
