import "server-only";
import { createHash } from "node:crypto";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { assertWorkFlowBoardPermission } from "@/lib/workflow-platform/store";
import { previewWorkFlowSchedule } from "@/lib/workflow-platform/graph";
import { workFlowId } from "@/lib/workflow-platform/ids";
import { getEffectiveWorkFlowFieldPolicies } from "@/lib/workflow-platform/field-policy";

function invalid(message, details) { return Object.assign(new Error(message), { code: "VALIDATION_FAILED", status: 400, details }); }
function conflict(message, details) { return Object.assign(new Error(message), { code: "REVISION_CONFLICT", status: 409, details }); }
function fingerprint(value) { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }

async function loadSchedule({ sql, context, boardId, timelineColumnId }) {
  const boardRows = await sql`SELECT id, revision, active_schema_version_id, owner_principal_id FROM work_flow.boards WHERE id = ${boardId} AND organization_id = ${context.organizationId} AND state = 'active' LIMIT 1`;
  const board = boardRows[0];
  if (!board) throw Object.assign(new Error("Board not found."), { code: "NOT_FOUND", status: 404 });
  const columns = await sql`
    SELECT column_record.id, version.field_type_key, version.read_only
    FROM work_flow.columns column_record
    JOIN work_flow.column_versions version ON version.column_id = column_record.id AND version.schema_version_id = ${board.active_schema_version_id}
    WHERE column_record.id = ${timelineColumnId} AND column_record.board_id = ${boardId} AND column_record.organization_id = ${context.organizationId}
    LIMIT 1
  `;
  if (!columns[0] || columns[0].field_type_key !== "timeline" || columns[0].read_only) throw invalid("Scheduling requires a writable timeline column on this board.", { timelineColumnId });
  const policies = await getEffectiveWorkFlowFieldPolicies({ organizationId: context.organizationId, boardId, principalId: context.principalId, ownerPrincipalId: board.owner_principal_id });
  const fieldPolicy = policies.get(timelineColumnId);
  if (fieldPolicy?.readEffect && fieldPolicy.readEffect !== "allow") throw Object.assign(new Error("Your board role cannot use this schedule column."), { code: "ACCESS_DENIED", status: 403, details: { timelineColumnId, policy: `field.read.${fieldPolicy.readEffect}` } });
  const [itemRows, dependencies] = await Promise.all([
    sql`
      SELECT item.id, item.name, item.revision, cell.structured_value_json AS timeline
      FROM work_flow.items item
      LEFT JOIN work_flow.cell_values cell ON cell.item_id = item.id AND cell.column_id = ${timelineColumnId}
      WHERE item.board_id = ${boardId} AND item.organization_id = ${context.organizationId} AND item.state = 'active'
      ORDER BY item.rank, item.id
    `,
    sql`SELECT id, predecessor_item_id, successor_item_id, dependency_type, lag_amount, lag_unit, locked, revision FROM work_flow.dependencies WHERE board_id = ${boardId} AND organization_id = ${context.organizationId} AND state = 'active' ORDER BY created_at, id`,
  ]);
  return {
    board: { ...board, timelineWriteDenied: fieldPolicy?.writeEffect === "deny" },
    items: itemRows.map((row) => ({ id: row.id, name: row.name, revision: String(row.revision), start: row.timeline?.start || null, end: row.timeline?.end || null, locked: false })),
    dependencies: dependencies.map((row) => ({ id: row.id, predecessorItemId: row.predecessor_item_id, successorItemId: row.successor_item_id, dependencyType: row.dependency_type, lagAmount: Number(row.lag_amount), lagUnit: row.lag_unit, locked: row.locked, revision: String(row.revision) })),
  };
}

export async function previewWorkFlowBoardSchedule({ context, boardId, input } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "item.read" });
  const sql = getWorkFlowSql();
  const loaded = await loadSchedule({ sql, context, boardId, timelineColumnId: input.timelineColumnId });
  const changed = loaded.items.find((item) => item.id === input.changedItemId);
  if (!changed) throw invalid("The changed item is not active on this board.", { changedItemId: input.changedItemId });
  const calculated = previewWorkFlowSchedule({ items: loaded.items, dependencies: loaded.dependencies, changedItemId: input.changedItemId, proposedStart: input.proposedStart, proposedEnd: input.proposedEnd, policy: input.policy || {} });
  const changes = [{ itemId: changed.id, before: { start: changed.start, end: changed.end }, proposed: { start: input.proposedStart, end: input.proposedEnd }, itemRevision: changed.revision, reason: "direct" }, ...calculated.affected.map((entry) => ({ ...entry, itemRevision: loaded.items.find((item) => item.id === entry.itemId)?.revision, reason: "dependency" }))]
    .filter((entry) => entry.before.start !== entry.proposed.start || entry.before.end !== entry.proposed.end);
  const snapshot = { boardId, boardRevision: String(loaded.board.revision), timelineColumnId: input.timelineColumnId, changedItemId: input.changedItemId, proposedStart: input.proposedStart, proposedEnd: input.proposedEnd, policy: input.policy || {}, changes, dependencyRevisions: loaded.dependencies.map(({ id, revision }) => ({ id, revision })) };
  return { preview: { ...calculated, changes, boardRevision: String(loaded.board.revision), fingerprint: fingerprint(snapshot) } };
}

export async function applyWorkFlowBoardSchedule({ context, boardId, input } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "item.update" });
  const current = await previewWorkFlowBoardSchedule({ context, boardId, input });
  const preview = current.preview;
  const sql = getWorkFlowSql();
  const owners = await sql`SELECT owner_principal_id FROM work_flow.boards WHERE id = ${boardId} AND organization_id = ${context.organizationId} LIMIT 1`;
  const policies = await getEffectiveWorkFlowFieldPolicies({ organizationId: context.organizationId, boardId, principalId: context.principalId, ownerPrincipalId: owners[0]?.owner_principal_id });
  if (policies.get(input.timelineColumnId)?.writeEffect === "deny") throw Object.assign(new Error("Your board role cannot edit this schedule column."), { code: "ACCESS_DENIED", status: 403, details: { timelineColumnId: input.timelineColumnId, policy: "field.write.deny" } });
  if (preview.fingerprint !== input.fingerprint) throw conflict("The schedule changed after preview. Preview it again before applying.", { currentFingerprint: preview.fingerprint, currentBoardRevision: preview.boardRevision });
  if (preview.conflicts.length) throw Object.assign(new Error("The schedule has locked conflicts that must be resolved before applying."), { code: "SCHEDULE_CONFLICT", status: 409, details: { conflicts: preview.conflicts } });
  const correlationId = workFlowId();
  const queries = [];
  for (const change of preview.changes) {
    queries.push(
      sql`WITH updated AS (UPDATE work_flow.items SET revision = revision + 1, updated_at = NOW(), updated_by_principal_id = ${context.principalId} WHERE id = ${change.itemId} AND organization_id = ${context.organizationId} AND board_id = ${boardId} AND revision = ${Number(change.itemRevision)} RETURNING id) SELECT 1 / COUNT(*)::int AS applied FROM updated`,
      sql`INSERT INTO work_flow.cell_values (id, organization_id, item_id, column_id, schema_version_id, value_kind, structured_value_json) SELECT ${workFlowId()}, ${context.organizationId}, item.id, ${input.timelineColumnId}, item.schema_version_id, 'timeline', ${JSON.stringify(change.proposed)}::jsonb FROM work_flow.items item WHERE item.id = ${change.itemId} ON CONFLICT (item_id, column_id) DO UPDATE SET structured_value_json = EXCLUDED.structured_value_json, value_kind = 'timeline', revision = work_flow.cell_values.revision + 1, updated_at = NOW()`,
      sql`INSERT INTO work_flow.cell_value_history (id, organization_id, item_id, column_id, item_revision, value_kind, value_json, source_kind, actor_principal_id, correlation_id) VALUES (${workFlowId()}, ${context.organizationId}, ${change.itemId}, ${input.timelineColumnId}, ${Number(change.itemRevision) + 1}, 'timeline', ${JSON.stringify(change.proposed)}::jsonb, 'native', ${context.principalId}, ${correlationId})`,
    );
  }
  queries.push(
    sql`WITH updated AS (UPDATE work_flow.boards SET revision = revision + 1, updated_at = NOW() WHERE id = ${boardId} AND organization_id = ${context.organizationId} AND revision = ${Number(preview.boardRevision)} RETURNING id) SELECT 1 / COUNT(*)::int AS applied FROM updated`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'schedule.applied', 'board', ${boardId}, ${correlationId}, ${JSON.stringify({ timelineColumnId: input.timelineColumnId, changedItemId: input.changedItemId, changes: preview.changes })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'board', ${boardId}, ${Number(preview.boardRevision) + 1}, 'workflow.schedule.applied', ${JSON.stringify({ boardId, changedItemId: input.changedItemId, affectedItemIds: preview.changes.map((entry) => entry.itemId) })}::jsonb, ${correlationId})`,
  );
  try { await sql.transaction(queries); }
  catch (error) {
    if (error?.code === "22012") throw conflict("The schedule changed while it was being applied. No partial schedule was committed.", { boardRevision: preview.boardRevision });
    throw error;
  }
  return { schedule: { boardId, revision: String(Number(preview.boardRevision) + 1), appliedChanges: preview.changes, fingerprint: preview.fingerprint } };
}
