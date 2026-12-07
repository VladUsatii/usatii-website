import "server-only";
import { prepareAssignmentNotifications } from "./assignment-notifications";
import { createHash } from "node:crypto";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { workFlowId } from "@/lib/workflow-platform/ids";
import { normalizeWorkFlowValue } from "@/lib/workflow-platform/field-registry";
import { assertWorkFlowBoardPermission } from "@/lib/workflow-platform/store";
import { resolveAllWorkFlowQueryItemIds } from "@/lib/workflow-platform/query-store";
import { getEffectiveWorkFlowFieldPolicies } from "@/lib/workflow-platform/field-policy";

function digest(value) { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }
function bulkError(message, code, status = 400, details) { return Object.assign(new Error(message), { code, status, details }); }

export async function planWorkFlowBulkAction({ context, boardId, selection, action, user, capabilities } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "item.update" });
  let resolvedQuery = null;
  if (selection?.mode === "query") {
    resolvedQuery = await resolveAllWorkFlowQueryItemIds({ context, boardId, viewVersionId: selection.viewVersionId, exclusions: selection.exclusions || [], maximum: 10000, user, capabilities });
    if (selection.queryHash !== resolvedQuery.queryHash) throw bulkError("The published view changed after selection.", "QUERY_HASH_MISMATCH", 409, { expected: selection.queryHash, current: resolvedQuery.queryHash });
  } else if (selection?.mode !== "explicit") throw bulkError("Bulk selection mode is invalid.", "INVALID_SELECTION", 400);
  const requested = [...new Set((resolvedQuery?.itemIds || selection.itemIds || []).map(String))];
  if (!requested.length || requested.length > 10000) throw bulkError("Select between 1 and 10,000 items.", "SELECTION_LIMIT", 400);
  if (!["set_cell", "move_group", "archive", "trash", "restore"].includes(action?.type)) throw bulkError("Unsupported bulk action.", "UNSUPPORTED_BULK_ACTION", 400);
  const sql = getWorkFlowSql();
  const boards = await sql`SELECT revision, owner_principal_id FROM work_flow.boards WHERE id = ${boardId} AND organization_id = ${context.organizationId} AND state <> 'trashed' LIMIT 1`;
  if (!boards[0]) throw bulkError("Board not found.", "NOT_FOUND", 404);
  const items = await sql`SELECT id, state, group_id, revision FROM work_flow.items WHERE organization_id = ${context.organizationId} AND board_id = ${boardId} AND id = ANY(${requested}::uuid[])`;
  if (items.length !== requested.length) throw bulkError("Selection contains unavailable items.", "INVALID_SELECTION", 400, { requested: requested.length, available: items.length });
  if (action.type === "move_group") {
    const groups = await sql`SELECT id FROM work_flow.groups WHERE id = ${action.groupId} AND board_id = ${boardId} AND organization_id = ${context.organizationId} AND state = 'active' LIMIT 1`;
    if (!groups[0]) throw bulkError("Destination group not found.", "VALIDATION_FAILED", 400);
  }
  let normalizedAction = { ...action };
  if (action.type === "set_cell") {
    const columns = await sql`SELECT column_record.id, version.field_type_key, version.settings_json, version.read_only, binding.id AS binding_id, binding.write_mode FROM work_flow.columns column_record JOIN work_flow.boards board ON board.id = column_record.board_id JOIN work_flow.column_versions version ON version.column_id = column_record.id AND version.schema_version_id = board.active_schema_version_id LEFT JOIN work_flow.field_bindings binding ON binding.column_id = column_record.id AND binding.organization_id = column_record.organization_id WHERE column_record.id = ${action.columnId} AND column_record.board_id = ${boardId} LIMIT 1`;
    const column = columns[0];
    if (!column || column.read_only || column.field_type_key === "name") throw bulkError("Bulk target column is unavailable or read-only.", "VALIDATION_FAILED", 400);
    const policies = await getEffectiveWorkFlowFieldPolicies({ organizationId: context.organizationId, boardId, principalId: context.principalId, ownerPrincipalId: boards[0].owner_principal_id });
    if (policies.get(column.id)?.writeEffect === "deny") throw bulkError("Your board role cannot bulk-edit this column.", "ACCESS_DENIED", 403, { columnId: column.id, policy: "field.write.deny" });
    if (column.binding_id) throw bulkError("Connected fields must be changed through an owning-service command, not a bulk cell write.", "DOMAIN_COMMAND_REQUIRED", 409, { columnId: column.id, writeMode: column.write_mode });
    try { normalizedAction = { type: "set_cell", columnId: column.id, valueKind: column.field_type_key, value: normalizeWorkFlowValue(column.field_type_key, action.value, column.settings_json || {}) }; }
    catch (error) { throw bulkError(error.message, "VALIDATION_FAILED", 400); }
  }
  const orderedIds = items.map((item) => item.id).sort();
  const frozenSelection = selection.mode === "query" ? { mode: "query", viewVersionId: selection.viewVersionId, sourceQueryHash: selection.queryHash, exclusions: selection.exclusions || [], itemIds: orderedIds } : { mode: "explicit", itemIds: orderedIds };
  const queryHash = digest({ boardId, selection: frozenSelection, action: normalizedAction, boardRevision: String(boards[0].revision) });
  const id = workFlowId();
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  const impact = { affectedCount: orderedIds.length, states: Object.fromEntries([...new Set(items.map((item) => item.state))].map((state) => [state, items.filter((item) => item.state === state).length])), warnings: [] };
  await sql`INSERT INTO work_flow.bulk_plans (id, organization_id, board_id, actor_principal_id, board_revision, selection_json, action_json, query_hash, affected_item_ids, impact_json, expires_at) VALUES (${id}, ${context.organizationId}, ${boardId}, ${context.principalId}, ${Number(boards[0].revision)}, ${JSON.stringify(frozenSelection)}::jsonb, ${JSON.stringify(normalizedAction)}::jsonb, ${queryHash}, ${orderedIds}::uuid[], ${JSON.stringify(impact)}::jsonb, ${expiresAt})`;
  return { plan: { id, boardId, boardRevision: String(boards[0].revision), queryHash, selection: frozenSelection, action: normalizedAction, impact, expiresAt } };
}

export async function executeWorkFlowBulkPlan({ context, planId, queryHash, idempotencyKey } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const rows = await sql`SELECT plan.*, board.revision AS current_board_revision FROM work_flow.bulk_plans plan JOIN work_flow.boards board ON board.id = plan.board_id WHERE plan.id = ${planId} AND plan.organization_id = ${context.organizationId} AND plan.actor_principal_id = ${context.principalId} LIMIT 1`;
  const plan = rows[0];
  if (!plan) throw bulkError("Bulk plan not found.", "NOT_FOUND", 404);
  await assertWorkFlowBoardPermission({ ...context, boardId: plan.board_id, permission: "item.update" });
  if (plan.query_hash !== queryHash) throw bulkError("Bulk plan hash does not match the preview.", "BULK_PLAN_MISMATCH", 409);
  if (plan.executed_at) return { execution: { planId, affectedCount: plan.affected_item_ids.length, executedAt: plan.executed_at }, replayed: true };
  if (new Date(plan.expires_at).getTime() <= Date.now()) throw bulkError("Bulk plan has expired.", "BULK_PLAN_EXPIRED", 409);
  if (String(plan.board_revision) !== String(plan.current_board_revision)) throw bulkError("The board changed after this bulk action was previewed.", "REVISION_CONFLICT", 409, { plannedRevision: String(plan.board_revision), currentRevision: String(plan.current_board_revision) });
  const action = plan.action_json;
  if (action.type === "set_cell") {
    const ownerRows = await sql`SELECT owner_principal_id FROM work_flow.boards WHERE id = ${plan.board_id} AND organization_id = ${context.organizationId} LIMIT 1`;
    const policies = await getEffectiveWorkFlowFieldPolicies({ organizationId: context.organizationId, boardId: plan.board_id, principalId: context.principalId, ownerPrincipalId: ownerRows[0]?.owner_principal_id });
    if (policies.get(action.columnId)?.writeEffect === "deny") throw bulkError("Your board role can no longer edit the selected column.", "ACCESS_DENIED", 403, { columnId: action.columnId, policy: "field.write.deny" });
  }
  const ids = plan.affected_item_ids;
  const correlationId = workFlowId();
  const queries = [];
  if (action.type === "move_group") queries.push(sql`UPDATE work_flow.items SET group_id = ${action.groupId}, revision = revision + 1, updated_at = NOW(), updated_by_principal_id = ${context.principalId} WHERE organization_id = ${context.organizationId} AND board_id = ${plan.board_id} AND id = ANY(${ids}::uuid[])`);
  if (["archive", "trash", "restore"].includes(action.type)) {
    const state = action.type === "restore" ? "active" : action.type === "archive" ? "archived" : "trashed";
    queries.push(sql`UPDATE work_flow.items SET state = ${state}, archived_at = ${state === 'archived' ? new Date().toISOString() : null}, trashed_at = ${state === 'trashed' ? new Date().toISOString() : null}, revision = revision + 1, updated_at = NOW(), updated_by_principal_id = ${context.principalId} WHERE organization_id = ${context.organizationId} AND board_id = ${plan.board_id} AND id = ANY(${ids}::uuid[])`);
  }
  let deliverAssignments;
  if (action.type === "set_cell" && ["person_refs", "assignee_refs"].includes(action.valueKind)) {
    const items = await sql`SELECT i.id,i.name,c.structured_value_json AS previous FROM work_flow.items i
      LEFT JOIN work_flow.cell_values c ON c.item_id=i.id AND c.column_id=${action.columnId}
      WHERE i.board_id=${plan.board_id} AND i.organization_id=${context.organizationId} AND i.id=ANY(${ids}::uuid[])`;
    for (const item of items) {
      const dispatch = await prepareAssignmentNotifications({queries,sql,context,boardId:plan.board_id,itemId:item.id,
        name:item.name,correlationId,changes:[{type:action.valueKind,before:item.previous,after:action.value}]});
      if (dispatch) deliverAssignments = dispatch;
    }
  }
  if (action.type === "set_cell") {
    for (const itemId of ids) {
      if (action.value === null) queries.push(sql`DELETE FROM work_flow.cell_values WHERE organization_id = ${context.organizationId} AND item_id = ${itemId} AND column_id = ${action.columnId}`);
      else queries.push(sql`INSERT INTO work_flow.cell_values (id, organization_id, item_id, column_id, schema_version_id, value_kind, structured_value_json) SELECT ${workFlowId()}, ${context.organizationId}, item.id, ${action.columnId}, item.schema_version_id, ${action.valueKind}, ${JSON.stringify(action.value)}::jsonb FROM work_flow.items item WHERE item.id = ${itemId} ON CONFLICT (item_id, column_id) DO UPDATE SET structured_value_json = EXCLUDED.structured_value_json, value_kind = EXCLUDED.value_kind, revision = work_flow.cell_values.revision + 1, updated_at = NOW()`);
    }
  }
  queries.push(
    sql`UPDATE work_flow.items SET revision = revision + 1, updated_at = NOW(), updated_by_principal_id = ${context.principalId} WHERE organization_id = ${context.organizationId} AND board_id = ${plan.board_id} AND id = ANY(${ids}::uuid[]) AND ${action.type} = 'set_cell'`,
    sql`UPDATE work_flow.boards SET revision = revision + 1, updated_at = NOW() WHERE id = ${plan.board_id} AND organization_id = ${context.organizationId}`,
    sql`UPDATE work_flow.bulk_plans SET executed_at = NOW() WHERE id = ${planId} AND executed_at IS NULL`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, idempotency_key, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'bulk.executed', 'bulk_plan', ${planId}, ${correlationId}, ${idempotencyKey}, ${JSON.stringify({ boardId: plan.board_id, action, affectedItemIds: ids })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'board', ${plan.board_id}, ${Number(plan.board_revision) + 1}, 'workflow.bulk.executed', ${JSON.stringify({ planId, actionType: action.type, affectedCount: ids.length })}::jsonb, ${correlationId})`,
  );
  await sql.transaction(queries);
  if (deliverAssignments) await deliverAssignments();
  return { execution: { planId, boardId: plan.board_id, affectedCount: ids.length, actionType: action.type, boardRevision: String(Number(plan.board_revision) + 1), correlationId } };
}
