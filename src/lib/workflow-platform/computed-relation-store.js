import "server-only";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { workFlowId } from "@/lib/workflow-platform/ids";
import { assertWorkFlowBoardPermission } from "@/lib/workflow-platform/store";
import { getEffectiveWorkFlowFieldPolicies } from "@/lib/workflow-platform/field-policy";

const ROLLUP_OPERATORS = new Set(["count", "count_unique", "sum", "average", "min", "max", "join"]);

function fail(message, details = {}) {
  throw Object.assign(new Error(message), { code: "VALIDATION_FAILED", status: 400, details });
}

export function aggregateWorkFlowRollup(values, operator = "count") {
  const present = values.filter((value) => value !== null && value !== undefined && value !== "");
  if (operator === "count") return present.length;
  if (operator === "count_unique") return new Set(present.map((value) => JSON.stringify(value))).size;
  if (operator === "join") return present.flatMap((value) => Array.isArray(value) ? value : [value]).map((value) => typeof value === "object" ? value?.label || value?.name || value?.id || JSON.stringify(value) : String(value)).join(", ");
  const numbers = present.map((value) => Number(value?.amount ?? value)).filter(Number.isFinite);
  if (!numbers.length) return null;
  if (operator === "sum") return numbers.reduce((total, value) => total + value, 0);
  if (operator === "average") return numbers.reduce((total, value) => total + value, 0) / numbers.length;
  if (operator === "min") return Math.min(...numbers);
  if (operator === "max") return Math.max(...numbers);
  fail("Unsupported rollup aggregation.", { operator });
}

export async function createWorkFlowComputedRelationBinding({ context, boardId, columnId, input } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "board.configure" });
  const bindingKind = String(input?.bindingKind || "");
  if (!['mirror', 'rollup'].includes(bindingKind)) fail("Binding kind must be mirror or rollup.");
  const relationColumnId = String(input?.relationColumnId || "");
  const sourceColumnId = String(input?.sourceColumnId || "");
  const aggregation = bindingKind === "rollup" ? String(input?.aggregation || "count") : null;
  if (!relationColumnId || !sourceColumnId) fail("A Connect Boards column and source column are required.");
  if (aggregation && !ROLLUP_OPERATORS.has(aggregation)) fail("Unsupported rollup aggregation.", { aggregation });
  const sql = getWorkFlowSql();
  const rows = await sql`
    SELECT output.id, output_version.id AS version_id, output_version.field_type_key,
      relation_version.settings_json AS relation_settings,
      source.id AS source_column_id, source_version.field_type_key AS source_type,
      source_version.label AS source_label, source.board_id AS source_board_id
    FROM work_flow.columns output
    JOIN work_flow.boards board ON board.id = output.board_id AND board.organization_id = output.organization_id
    JOIN work_flow.column_versions output_version ON output_version.column_id = output.id AND output_version.schema_version_id = board.active_schema_version_id
    JOIN work_flow.columns relation_column ON relation_column.id = ${relationColumnId} AND relation_column.board_id = output.board_id AND relation_column.organization_id = output.organization_id
    JOIN work_flow.column_versions relation_version ON relation_version.column_id = relation_column.id AND relation_version.schema_version_id = board.active_schema_version_id AND relation_version.field_type_key = 'board_item_refs'
    JOIN work_flow.columns source ON source.id = ${sourceColumnId} AND source.organization_id = output.organization_id AND source.board_id = NULLIF(relation_version.settings_json->>'targetBoardId', '')::uuid
    JOIN work_flow.boards source_board ON source_board.id = source.board_id AND source_board.organization_id = source.organization_id
    JOIN work_flow.column_versions source_version ON source_version.column_id = source.id AND source_version.schema_version_id = source_board.active_schema_version_id
    WHERE output.id = ${columnId} AND output.board_id = ${boardId} AND output.organization_id = ${context.organizationId}
    LIMIT 1
  `;
  const column = rows[0];
  if (!column) fail("The mirror or rollup source is not an active column on the connected board.");
  if (bindingKind === "rollup" && !["json_readonly", "decimal", "integer", "text"].includes(column.field_type_key)) fail("The destination column cannot display a rollup result.");
  const existing = await sql`SELECT id, revision FROM work_flow.field_bindings WHERE column_id = ${columnId} AND organization_id = ${context.organizationId} LIMIT 1`;
  const id = existing[0]?.id || workFlowId();
  const config = { relationColumnId, sourceColumnId, sourceLabel: column.source_label, ...(aggregation ? { aggregation } : {}) };
  const correlationId = workFlowId();
  await sql.transaction([
    sql`INSERT INTO work_flow.field_bindings (id, organization_id, board_id, column_id, binding_kind, field_id, relation_path_json, write_mode, config_json, created_by_principal_id) VALUES (${id}, ${context.organizationId}, ${boardId}, ${columnId}, ${bindingKind}, ${sourceColumnId}, ${JSON.stringify([{ columnId: relationColumnId }])}::jsonb, 'read_only', ${JSON.stringify(config)}::jsonb, ${context.principalId}) ON CONFLICT (column_id) DO UPDATE SET binding_kind = EXCLUDED.binding_kind, domain_type = NULL, field_id = EXCLUDED.field_id, relation_path_json = EXCLUDED.relation_path_json, write_mode = 'read_only', write_command = NULL, config_json = EXCLUDED.config_json, updated_at = NOW(), revision = work_flow.field_bindings.revision + 1`,
    sql`UPDATE work_flow.column_versions SET binding_id = ${id}, read_only = TRUE WHERE id = ${column.version_id}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'field_binding.configured', 'column', ${columnId}, ${correlationId}, ${JSON.stringify({ bindingKind, ...config })}::jsonb)`,
  ]);
  return { binding: { id, boardId, columnId, bindingKind, fieldId: sourceColumnId, relationPath: [{ columnId: relationColumnId }], writeMode: "read_only", config, revision: String(Number(existing[0]?.revision || 0) + 1) } };
}

export async function hydrateWorkFlowComputedRelations({ context, boardData, relations = [] } = {}) {
  const computed = (boardData?.columns || []).filter((column) => ["mirror", "rollup"].includes(column.binding?.bindingKind));
  if (!computed.length || !boardData?.items?.length) return boardData;
  const sourceColumnIds = [...new Set(computed.map((column) => column.binding.config?.sourceColumnId || column.binding.fieldId).filter(Boolean))];
  const targetIds = [...new Set(relations.map((relation) => relation.targetItemId).filter(Boolean))];
  if (!targetIds.length || !sourceColumnIds.length) return { ...boardData, items: boardData.items.map((item) => ({ ...item, values: { ...item.values, ...Object.fromEntries(computed.map((column) => [column.id, column.binding.bindingKind === "rollup" ? aggregateWorkFlowRollup([], column.binding.config?.aggregation) : []])) } })) };
  const sql = getWorkFlowSql();
  const [targets, cells, sources] = await Promise.all([
    sql`SELECT item.id, item.board_id, item.name, board.owner_principal_id FROM work_flow.items item JOIN work_flow.boards board ON board.id = item.board_id AND board.organization_id = item.organization_id WHERE item.organization_id = ${context.organizationId} AND item.id = ANY(${targetIds}::uuid[]) AND item.state = 'active'`,
    sql`SELECT item_id, column_id, structured_value_json FROM work_flow.cell_values WHERE organization_id = ${context.organizationId} AND item_id = ANY(${targetIds}::uuid[]) AND column_id = ANY(${sourceColumnIds}::uuid[])`,
    sql`SELECT column_record.id, column_record.board_id, version.field_type_key FROM work_flow.columns column_record JOIN work_flow.boards board ON board.id = column_record.board_id JOIN work_flow.column_versions version ON version.column_id = column_record.id AND version.schema_version_id = board.active_schema_version_id WHERE column_record.organization_id = ${context.organizationId} AND column_record.id = ANY(${sourceColumnIds}::uuid[])`,
  ]);
  const targetById = new Map(targets.map((row) => [row.id, row]));
  const cellByKey = new Map(cells.map((row) => [`${row.item_id}:${row.column_id}`, row.structured_value_json]));
  const sourceById = new Map(sources.map((row) => [row.id, row]));
  const boardOwners = new Map(targets.map((row) => [row.board_id, row.owner_principal_id]));
  const policyEntries = await Promise.all([...boardOwners].map(async ([sourceBoardId, ownerPrincipalId]) => [sourceBoardId, await getEffectiveWorkFlowFieldPolicies({ organizationId: context.organizationId, boardId: sourceBoardId, principalId: context.principalId, ownerPrincipalId })]));
  const policiesByBoard = new Map(policyEntries);
  const items = boardData.items.map((item) => {
    const values = { ...(item.values || {}) };
    const valueHealth = { ...(item.valueHealth || {}) };
    for (const column of computed) {
      const config = column.binding.config || {};
      const sourceColumnId = config.sourceColumnId || column.binding.fieldId;
      const source = sourceById.get(sourceColumnId);
      const connected = relations.filter((relation) => relation.sourceItemId === item.id && relation.sourceColumnId === config.relationColumnId);
      let restricted = connected.some((relation) => relation.redacted);
      const sourceValues = connected.flatMap((relation) => {
        const target = targetById.get(relation.targetItemId);
        if (!target || !source || source.board_id !== target.board_id) return [];
        const policy = policiesByBoard.get(target.board_id)?.get(sourceColumnId);
        if (["deny", "redact"].includes(policy?.readEffect)) { restricted = true; return []; }
        const value = source.field_type_key === "name" ? target.name : cellByKey.get(`${target.id}:${sourceColumnId}`);
        return value === undefined ? [] : [value];
      });
      values[column.id] = column.binding.bindingKind === "rollup" ? aggregateWorkFlowRollup(sourceValues, config.aggregation || "count") : sourceValues;
      valueHealth[column.id] = restricted ? { health: sourceValues.length ? "healthy" : "redacted", code: sourceValues.length ? "PARTIAL_SOURCE_ACCESS" : "SOURCE_ACCESS_DENIED" } : { health: "healthy", sourceCount: sourceValues.length };
    }
    return { ...item, values, valueHealth };
  });
  return { ...boardData, items };
}
