import "server-only";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { workFlowId } from "@/lib/workflow-platform/ids";
import { assertWorkFlowBoardPermission } from "@/lib/workflow-platform/store";
import { getWorkFlowDomainAdapter, validateWorkFlowDomainBinding } from "@/lib/workflow-platform/domain-adapters";

export async function createWorkFlowDomainBinding({ context, boardId, columnId, input } = {}) {
  await ensureWorkFlowPlatformSchema(); await assertWorkFlowBoardPermission({ ...context, boardId, permission: "board.configure" });
  const sql = getWorkFlowSql();
  const columns = await sql`SELECT column_record.id, version.id AS version_id, version.field_type_key FROM work_flow.columns column_record JOIN work_flow.boards board ON board.id = column_record.board_id JOIN work_flow.column_versions version ON version.column_id = column_record.id AND version.schema_version_id = board.active_schema_version_id WHERE column_record.id = ${columnId} AND column_record.board_id = ${boardId} AND column_record.organization_id = ${context.organizationId} LIMIT 1`;
  const column = columns[0]; if (!column) throw Object.assign(new Error("Column not found."), { code: "NOT_FOUND", status: 404 });
  const validated = validateWorkFlowDomainBinding(input);
  if (column.field_type_key !== validated.valueType && !["json_readonly", "text"].includes(column.field_type_key)) throw Object.assign(new Error(`Column type ${column.field_type_key} is incompatible with domain field type ${validated.valueType}.`), { code: "VALIDATION_FAILED", status: 400 });
  const role = String(input.config?.role || "primary");
  if (role.startsWith("column:")) {
    const relationColumnId = role.slice("column:".length);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(relationColumnId)) throw Object.assign(new Error("The connection column ID is invalid."), { code: "VALIDATION_FAILED", status: 400 });
    const relations = await sql`SELECT relation.id FROM work_flow.columns relation JOIN work_flow.boards board ON board.id = relation.board_id JOIN work_flow.column_versions version ON version.column_id = relation.id AND version.schema_version_id = board.active_schema_version_id WHERE relation.id = ${relationColumnId} AND relation.board_id = ${boardId} AND relation.organization_id = ${context.organizationId} AND version.field_type_key IN ('domain_ref', 'domain_refs') AND version.settings_json->'connectionTarget'->>'domainType' = ${validated.domainType} LIMIT 1`;
    if (!relations[0]) throw Object.assign(new Error("The selected connection column does not target this Rebuildit feature."), { code: "VALIDATION_FAILED", status: 400 });
  } else if (role !== "primary") throw Object.assign(new Error("Source fields must use an item link or a connection column."), { code: "VALIDATION_FAILED", status: 400 });
  const existingBindings = await sql`SELECT id FROM work_flow.field_bindings WHERE column_id = ${columnId} AND organization_id = ${context.organizationId} LIMIT 1`;
  const id = existingBindings[0]?.id || workFlowId(); const correlationId = workFlowId();
  await sql.transaction([
    sql`INSERT INTO work_flow.field_bindings (id, organization_id, board_id, column_id, binding_kind, domain_type, field_id, relation_path_json, write_mode, write_command, freshness_sla_seconds, config_json, created_by_principal_id) VALUES (${id}, ${context.organizationId}, ${boardId}, ${columnId}, 'domain_field', ${validated.domainType}, ${validated.fieldId}, ${JSON.stringify(input.relationPath || [])}::jsonb, ${validated.writeMode}, ${validated.writeCommand}, ${Number(input.freshnessSlaSeconds || validated.defaultFreshnessSeconds)}, ${JSON.stringify({ ...(input.config || {}), role })}::jsonb, ${context.principalId}) ON CONFLICT (column_id) DO UPDATE SET binding_kind = EXCLUDED.binding_kind, domain_type = EXCLUDED.domain_type, field_id = EXCLUDED.field_id, relation_path_json = EXCLUDED.relation_path_json, write_mode = EXCLUDED.write_mode, write_command = EXCLUDED.write_command, freshness_sla_seconds = EXCLUDED.freshness_sla_seconds, config_json = EXCLUDED.config_json, updated_at = NOW(), revision = work_flow.field_bindings.revision + 1`,
    sql`UPDATE work_flow.column_versions SET binding_id = ${id}, read_only = ${validated.writeMode === 'read_only'} WHERE id = ${column.version_id}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'field_binding.configured', 'column', ${columnId}, ${correlationId}, ${JSON.stringify(validated)}::jsonb)`,
  ]);
  return { binding: { id, boardId, columnId, bindingKind: "domain_field", ...validated, relationPath: input.relationPath || [], freshnessSlaSeconds: Number(input.freshnessSlaSeconds || validated.defaultFreshnessSeconds), config: { ...(input.config || {}), role } } };
}

export async function enqueueWorkFlowDomainCommand({ context, domainType, entityId, command, input, observedSourceRevision, sourceItemId, idempotencyKey } = {}) {
  await ensureWorkFlowPlatformSchema(); const definition = getWorkFlowDomainAdapter(domainType);
  if (!definition || !definition.commands.includes(command)) throw Object.assign(new Error("Domain command is not allowed."), { code: "VALIDATION_FAILED", status: 400 });
  const sql = getWorkFlowSql();
  if (sourceItemId) {
    const items = await sql`SELECT board_id FROM work_flow.items WHERE id = ${sourceItemId} AND organization_id = ${context.organizationId} LIMIT 1`;
    if (!items[0]) throw Object.assign(new Error("Source item not found."), { code: "NOT_FOUND", status: 404 });
    await assertWorkFlowBoardPermission({ ...context, boardId: items[0].board_id, permission: "item.update" });
    const refs = await sql`SELECT source_revision FROM work_flow.item_domain_refs WHERE item_id = ${sourceItemId} AND domain_type = ${domainType} AND entity_id = ${entityId} LIMIT 1`;
    if (!refs[0]) throw Object.assign(new Error("Item is not linked to the requested domain entity."), { code: "VALIDATION_FAILED", status: 400 });
    if (observedSourceRevision && String(refs[0].source_revision || "") !== String(observedSourceRevision)) throw Object.assign(new Error("The source record changed after it was opened."), { code: "REVISION_CONFLICT", status: 409, details: { expectedRevision: observedSourceRevision, currentRevision: refs[0].source_revision } });
  }
  const replay = await sql`SELECT id, status, output_json, error_json, correlation_id FROM work_flow.domain_command_executions WHERE organization_id = ${context.organizationId} AND domain_type = ${domainType} AND command = ${command} AND idempotency_key = ${idempotencyKey} LIMIT 1`;
  if (replay[0]) return { execution: { id: replay[0].id, status: replay[0].status, output: replay[0].output_json, error: replay[0].error_json, correlationId: replay[0].correlation_id }, replayed: true };
  const id = workFlowId(); const correlationId = workFlowId();
  await sql.transaction([
    sql`INSERT INTO work_flow.domain_command_executions (id, organization_id, domain_type, entity_id, command, actor_principal_id, source_item_id, observed_source_revision, idempotency_key, input_json, correlation_id) VALUES (${id}, ${context.organizationId}, ${domainType}, ${String(entityId)}, ${command}, ${context.principalId}, ${sourceItemId || null}, ${observedSourceRevision || null}, ${idempotencyKey}, ${JSON.stringify(input || {})}::jsonb, ${correlationId})`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, idempotency_key, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'domain_command.queued', 'domain_command', ${id}, ${correlationId}, ${idempotencyKey}, ${JSON.stringify({ domainType, entityId, command, sourceItemId })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'domain_command', ${id}, 1, 'workflow.domain.command.queued', ${JSON.stringify({ executionId: id, domainType, entityId, command })}::jsonb, ${correlationId})`,
  ]);
  return { execution: { id, domainType, entityId: String(entityId), command, status: "queued", correlationId } };
}

export async function getWorkFlowDomainCommandReplay({ context, domainType, command, idempotencyKey } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const rows = await sql`SELECT id, domain_type, entity_id, command, status, output_json, error_json, correlation_id FROM work_flow.domain_command_executions WHERE organization_id = ${context.organizationId} AND domain_type = ${domainType} AND command = ${command} AND idempotency_key = ${idempotencyKey} LIMIT 1`;
  if (!rows[0]) return null;
  return { execution: { id: rows[0].id, domainType: rows[0].domain_type, entityId: rows[0].entity_id, command: rows[0].command, status: rows[0].status, output: rows[0].output_json, error: rows[0].error_json, correlationId: rows[0].correlation_id }, replayed: true };
}
