import "server-only";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";

export async function getEffectiveWorkFlowFieldPolicies({ organizationId, boardId, principalId, ownerPrincipalId } = {}) {
  await ensureWorkFlowPlatformSchema();
  if (principalId === ownerPrincipalId) return new Map();
  const sql = getWorkFlowSql();
  const rows = await sql`
    SELECT policy.column_id, policy.principal_id, policy.read_effect, policy.write_effect, policy.mask_kind
    FROM work_flow.field_policies policy
    WHERE policy.organization_id = ${organizationId} AND policy.board_id = ${boardId}
      AND (policy.principal_id = ${principalId} OR policy.role_id IN (
        SELECT grant_record.role_id FROM work_flow.grants grant_record
        WHERE grant_record.organization_id = ${organizationId} AND grant_record.principal_id = ${principalId}
          AND grant_record.resource_type = 'board' AND grant_record.resource_id = ${boardId}
          AND (grant_record.expires_at IS NULL OR grant_record.expires_at > NOW())
      ))
    ORDER BY (policy.principal_id IS NOT NULL) DESC, policy.created_at DESC
  `;
  const policies = new Map();
  for (const row of rows) {
    const current = policies.get(row.column_id);
    if (!current || row.principal_id) policies.set(row.column_id, { readEffect: row.read_effect, writeEffect: row.write_effect, maskKind: row.mask_kind || null, principalSpecific: Boolean(row.principal_id) });
  }
  return policies;
}

export function redactWorkFlowValue(value, maskKind) {
  if (value === null || value === undefined) return value;
  if (maskKind === "last_four") { const text = String(value); return text.length <= 4 ? text : `${"•".repeat(Math.min(8, text.length - 4))}${text.slice(-4)}`; }
  if (maskKind === "email") { const [local, domain] = String(value).split("@"); return domain ? `${local?.slice(0, 1) || "•"}•••@${domain}` : "••••"; }
  return "Restricted";
}
