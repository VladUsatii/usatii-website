import { getWorkFlowDomainAdapter } from "@/lib/workflow-platform/domain-adapters";
import { getWorkFlowDomainObject } from "@/lib/workflow-platform/domain-source";

export async function validateWorkFlowDomainCellReference({ column, value, actor } = {}) {
  if (!["domain_ref", "domain_refs"].includes(column?.field_type_key)) return [];
  const target = column.settings_json?.connectionTarget;
  if (target?.kind !== "domain" || !getWorkFlowDomainAdapter(target.domainType)) {
    throw Object.assign(new Error(`${column.label} must target a Rebuildit feature before records can be connected.`), { code: "VALIDATION_FAILED", status: 400 });
  }
  const refs = Array.isArray(value) ? value : value ? [value] : [];
  const objects = [];
  const seen = new Set();
  for (const ref of refs) {
    if (ref.type !== target.domainType) throw Object.assign(new Error(`${column.label} only accepts ${target.label || target.domainType} records.`), { code: "VALIDATION_FAILED", status: 400 });
    if (!actor?.user || !actor?.capabilities) throw Object.assign(new Error("Source-record authorization is required."), { code: "DOMAIN_AUTHORIZATION_REQUIRED", status: 403 });
    const key = `${ref.type}:${ref.id}`;
    if (seen.has(key)) throw Object.assign(new Error(`${column.label} cannot link the same record twice.`), { code: "VALIDATION_FAILED", status: 400 });
    seen.add(key);
    const result = await getWorkFlowDomainObject({ domainType: ref.type, entityId: ref.id, user: actor.user, capabilities: actor.capabilities });
    if (result.object.label) ref.label = result.object.label;
    objects.push(result.object);
  }
  return objects;
}
