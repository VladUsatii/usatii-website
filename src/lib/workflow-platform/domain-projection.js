import "server-only";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { getWorkFlowDomainObject } from "@/lib/workflow-platform/domain-source";

export function selectWorkFlowProjectionRef(refs, binding) {
  const candidates = refs.filter((entry) => entry.domain_type === binding.domain_type);
  const preferredRole = String(binding.config_json?.role || "primary");
  const exact = candidates.find((entry) => entry.role === preferredRole);
  if (exact) return { ref: exact, health: "healthy" };
  if (binding.config_json?.role || candidates.length > 1) return { ref: null, health: candidates.length > 1 ? "ambiguous" : "unavailable" };
  return { ref: candidates[0] || null, health: candidates.length ? "healthy" : "unavailable" };
}

export async function hydrateWorkFlowBoardDomainProjections({ context, boardData, user, capabilities } = {}) {
  if (!boardData?.board?.id || !boardData.columns?.length) return boardData;
  const sql = getWorkFlowSql();
  const [bindings, refs] = await Promise.all([
    sql`SELECT id, column_id, binding_kind, domain_type, field_id, relation_path_json, write_mode, write_command, freshness_sla_seconds, config_json, revision FROM work_flow.field_bindings WHERE organization_id = ${context.organizationId} AND board_id = ${boardData.board.id}`,
    boardData.items?.length ? sql`SELECT id, item_id, domain_type, entity_id, role, source_revision, health FROM work_flow.item_domain_refs WHERE organization_id = ${context.organizationId} AND item_id = ANY(${boardData.items.map((item) => item.id)}::uuid[]) ORDER BY role, created_at, id` : Promise.resolve([]),
  ]);
  const readableColumns = new Map(boardData.columns.map((column) => [column.id, column]));
  const readableBindings = bindings.filter((binding) => (!binding.binding_kind || binding.binding_kind === "domain_field") && readableColumns.has(binding.column_id) && readableColumns.get(binding.column_id)?.access?.readEffect !== "redact");
  const relationColumns = boardData.columns.filter((column) => ["domain_ref", "domain_refs"].includes(column.type) && column.settings?.connectionTarget?.kind === "domain" && column.access?.readEffect !== "redact");
  const refsByItem = new Map();
  refs.forEach((ref) => { if (!refsByItem.has(ref.item_id)) refsByItem.set(ref.item_id, []); refsByItem.get(ref.item_id).push(ref); });
  const objectCache = new Map();
  const resolve = async (ref) => {
    const key = `${ref.domain_type}:${ref.entity_id}`;
    if (!objectCache.has(key)) objectCache.set(key, getWorkFlowDomainObject({ domainType: ref.domain_type, entityId: ref.entity_id, user, capabilities }).then((result) => ({ object: result.object, health: "healthy" })).catch((error) => ({ object: null, health: error?.code === "NOT_FOUND" ? "unavailable" : "redacted" })));
    return objectCache.get(key);
  };
  const items = await Promise.all(boardData.items.map(async (item) => {
    const itemRefs = refsByItem.get(item.id) || [];
    const values = { ...(item.values || {}) };
    const valueHealth = { ...(item.valueHealth || {}) };
    await Promise.all(relationColumns.map(async (column) => {
      const existing = values[column.id];
      const selected = Array.isArray(existing) ? existing : existing ? [existing] : [];
      if (!selected.length) return;
      const checked = await Promise.all(selected.map(async (entry) => {
        if (entry?.type !== column.settings.connectionTarget.domainType || !entry?.id) return { object: null, health: "unavailable" };
        return resolve({ domain_type: entry.type, entity_id: entry.id });
      }));
      const visible = checked.flatMap((source) => source.object ? [{ type: source.object.domainType, id: String(source.object.entityId), label: source.object.label || String(source.object.entityId) }] : []);
      values[column.id] = column.type === "domain_ref" ? visible[0] || null : visible;
      if (visible.length !== selected.length) {
        const redacted = checked.some((source) => source.health === "redacted");
        valueHealth[column.id] = { health: visible.length ? "healthy" : redacted ? "redacted" : "unavailable", code: visible.length ? "PARTIAL_SOURCE_ACCESS" : redacted ? "SOURCE_ACCESS_DENIED" : "SOURCE_UNAVAILABLE" };
      } else valueHealth[column.id] = { health: "healthy" };
    }));
    await Promise.all(readableBindings.map(async (binding) => {
      const selected = selectWorkFlowProjectionRef(itemRefs, binding);
      const ref = selected.ref;
      if (!ref) { values[binding.column_id] = null; valueHealth[binding.column_id] = { health: "unavailable", code: selected.health === "ambiguous" ? "DOMAIN_REFERENCE_AMBIGUOUS" : "DOMAIN_REFERENCE_MISSING" }; return; }
      const source = await resolve(ref);
      if (!source.object) { values[binding.column_id] = null; valueHealth[binding.column_id] = { health: source.health, code: source.health === "redacted" ? "SOURCE_ACCESS_DENIED" : "SOURCE_UNAVAILABLE" }; return; }
      values[binding.column_id] = source.object.values?.[binding.field_id] ?? null;
      valueHealth[binding.column_id] = { health: "healthy", sourceRevision: source.object.revision, projectedAt: new Date().toISOString(), domainType: binding.domain_type, entityId: ref.entity_id };
    }));
    return { ...item, values, valueHealth };
  }));
  const columns = boardData.columns.map((column) => {
    const binding = bindings.find((entry) => entry.column_id === column.id);
    return { ...column, binding: binding ? { id: binding.id, bindingKind: binding.binding_kind || "domain_field", domainType: binding.domain_type, fieldId: binding.field_id, relationPath: binding.relation_path_json || [], writeMode: binding.write_mode, writeCommand: binding.write_command, freshnessSlaSeconds: binding.freshness_sla_seconds, config: binding.config_json || {}, revision: String(binding.revision) } : null };
  });
  return { ...boardData, columns, items };
}
