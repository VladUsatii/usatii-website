import "server-only";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { workFlowId } from "@/lib/workflow-platform/ids";
import { assertWorkFlowBoardPermission } from "@/lib/workflow-platform/store";

function mapRef(row) {
  return { id: row.id, itemId: row.item_id, domainType: row.domain_type, entityId: row.entity_id, role: row.role, sourceRevision: row.source_revision || "", sourceUpdatedAt: row.source_updated_at, lastProjectedAt: row.last_projected_at, health: row.health, errorCode: row.error_code, createdAt: row.created_at, updatedAt: row.updated_at };
}

async function item(sql, organizationId, itemId) {
  return (await sql`SELECT id, board_id FROM work_flow.items WHERE id = ${itemId} AND organization_id = ${organizationId} AND state <> 'trashed' LIMIT 1`)[0] || null;
}

export async function listWorkFlowItemDomainRefs({ context, itemId } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const source = await item(sql, context.organizationId, itemId);
  if (!source) throw Object.assign(new Error("Item not found."), { code: "NOT_FOUND", status: 404 });
  await assertWorkFlowBoardPermission({ ...context, boardId: source.board_id, permission: "item.read" });
  return (await sql`SELECT * FROM work_flow.item_domain_refs WHERE organization_id = ${context.organizationId} AND item_id = ${itemId} ORDER BY role, created_at, id`).map(mapRef);
}

export async function putWorkFlowItemDomainRef({ context, itemId, domainObject, role = "primary" } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const source = await item(sql, context.organizationId, itemId);
  if (!source) throw Object.assign(new Error("Item not found."), { code: "NOT_FOUND", status: 404 });
  await assertWorkFlowBoardPermission({ ...context, boardId: source.board_id, permission: "item.update" });
  const normalizedRole = String(role || "primary").trim().slice(0, 80) || "primary";
  const existing = (await sql`SELECT id FROM work_flow.item_domain_refs WHERE organization_id = ${context.organizationId} AND item_id = ${itemId} AND domain_type = ${domainObject.domainType} AND entity_id = ${domainObject.entityId} AND role = ${normalizedRole} LIMIT 1`)[0];
  const id = existing?.id || workFlowId();
  const correlationId = workFlowId();
  await sql.transaction([
    sql`INSERT INTO work_flow.item_domain_refs (id, organization_id, item_id, domain_type, entity_id, role, source_revision, source_updated_at, last_projected_at, health) VALUES (${id}, ${context.organizationId}, ${itemId}, ${domainObject.domainType}, ${domainObject.entityId}, ${normalizedRole}, ${domainObject.revision || null}, ${domainObject.values?.updatedAt || null}, NOW(), 'healthy') ON CONFLICT (item_id, domain_type, entity_id, role) DO UPDATE SET source_revision = EXCLUDED.source_revision, source_updated_at = EXCLUDED.source_updated_at, last_projected_at = NOW(), health = 'healthy', error_code = NULL, updated_at = NOW()`,
    sql`UPDATE work_flow.items SET revision = revision + 1, updated_at = NOW() WHERE id = ${itemId}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'domain_ref.linked', 'item', ${itemId}, ${correlationId}, ${JSON.stringify({ refId: id, domainType: domainObject.domainType, entityId: domainObject.entityId, role: normalizedRole, sourceRevision: domainObject.revision || null })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'item', ${itemId}, 1, 'workflow.item.domain_ref.linked', ${JSON.stringify({ refId: id, itemId, domainType: domainObject.domainType, entityId: domainObject.entityId, role: normalizedRole })}::jsonb, ${correlationId})`,
  ]);
  return { domainRef: { id, itemId, domainType: domainObject.domainType, entityId: domainObject.entityId, role: normalizedRole, sourceRevision: String(domainObject.revision || ""), sourceUpdatedAt: domainObject.values?.updatedAt || null, lastProjectedAt: new Date().toISOString(), health: "healthy", object: domainObject }, replayed: Boolean(existing) };
}

export async function deleteWorkFlowItemDomainRef({ context, itemId, refId } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const source = await item(sql, context.organizationId, itemId);
  if (!source) throw Object.assign(new Error("Item not found."), { code: "NOT_FOUND", status: 404 });
  await assertWorkFlowBoardPermission({ ...context, boardId: source.board_id, permission: "item.update" });
  const ref = (await sql`SELECT * FROM work_flow.item_domain_refs WHERE id = ${refId} AND item_id = ${itemId} AND organization_id = ${context.organizationId} LIMIT 1`)[0];
  if (!ref) throw Object.assign(new Error("Domain reference not found."), { code: "NOT_FOUND", status: 404 });
  const correlationId = workFlowId();
  await sql.transaction([
    sql`DELETE FROM work_flow.item_domain_refs WHERE id = ${refId} AND organization_id = ${context.organizationId}`,
    sql`UPDATE work_flow.items SET revision = revision + 1, updated_at = NOW() WHERE id = ${itemId}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, before_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'domain_ref.unlinked', 'item', ${itemId}, ${correlationId}, ${JSON.stringify({ refId, domainType: ref.domain_type, entityId: ref.entity_id, role: ref.role })}::jsonb)`,
  ]);
  return { deleted: true, domainRef: mapRef(ref) };
}
