import "server-only";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { workFlowId } from "@/lib/workflow-platform/ids";
import { assertWorkFlowBoardPermission } from "@/lib/workflow-platform/store";

const ASSIGNABLE_ROLES = new Set(["owner", "editor", "viewer"]);

export async function listWorkFlowBoardAccess({ context, boardId } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "permission.manage" });
  const sql = getWorkFlowSql();
  const boards = await sql`SELECT id, owner_principal_id, visibility FROM work_flow.boards WHERE id = ${boardId} AND organization_id = ${context.organizationId} AND state <> 'trashed' LIMIT 1`;
  if (!boards[0]) throw Object.assign(new Error("Board not found."), { code: "NOT_FOUND", status: 404 });
  const principals = await sql`
    SELECT principal.id, principal.display_name, principal.source_id, principal.principal_type,
      role.stable_key AS role_key, role.name AS role_name, grant_record.expires_at,
      (principal.id = ${boards[0].owner_principal_id}) AS is_board_owner
    FROM work_flow.principals principal
    LEFT JOIN work_flow.grants grant_record ON grant_record.principal_id = principal.id
      AND grant_record.organization_id = principal.organization_id AND grant_record.resource_type = 'board'
      AND grant_record.resource_id = ${boardId} AND (grant_record.expires_at IS NULL OR grant_record.expires_at > NOW())
    LEFT JOIN work_flow.roles role ON role.id = grant_record.role_id
    WHERE principal.organization_id = ${context.organizationId} AND principal.active = TRUE AND principal.principal_type = 'user'
    ORDER BY (principal.id = ${boards[0].owner_principal_id}) DESC, principal.display_name, role.stable_key
  `;
  const byPrincipal = new Map();
  for (const row of principals) {
    const entry = byPrincipal.get(row.id) || { id: row.id, displayName: row.display_name, sourceId: row.source_id, principalType: row.principal_type, isBoardOwner: Boolean(row.is_board_owner), roleKey: null, roleName: null, expiresAt: null };
    if (row.role_key && (!entry.roleKey || row.role_key === "owner")) { entry.roleKey = row.role_key; entry.roleName = row.role_name; entry.expiresAt = row.expires_at; }
    byPrincipal.set(row.id, entry);
  }
  return { boardId, visibility: boards[0].visibility, currentPrincipalId: context.principalId, principals: [...byPrincipal.values()] };
}

export async function setWorkFlowBoardGrant({ context, boardId, principalId, roleKey } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "permission.manage" });
  if (!ASSIGNABLE_ROLES.has(roleKey)) throw Object.assign(new Error("Choose an owner, editor, or viewer role."), { code: "VALIDATION_FAILED", status: 400 });
  const sql = getWorkFlowSql();
  const principals = await sql`SELECT id FROM work_flow.principals WHERE id = ${principalId} AND organization_id = ${context.organizationId} AND active = TRUE LIMIT 1`;
  if (!principals[0]) throw Object.assign(new Error("Team member not found."), { code: "NOT_FOUND", status: 404 });
  const roles = await sql`SELECT id, name FROM work_flow.roles WHERE organization_id = ${context.organizationId} AND stable_key = ${roleKey} LIMIT 1`;
  if (!roles[0]) throw Object.assign(new Error("Role not found."), { code: "NOT_FOUND", status: 404 });
  const correlationId = workFlowId();
  await sql.transaction([
    sql`DELETE FROM work_flow.grants WHERE organization_id = ${context.organizationId} AND resource_type = 'board' AND resource_id = ${boardId} AND principal_id = ${principalId}`,
    sql`INSERT INTO work_flow.grants (id, organization_id, principal_id, role_id, resource_type, resource_id, granted_by_principal_id) VALUES (${workFlowId()}, ${context.organizationId}, ${principalId}, ${roles[0].id}, 'board', ${boardId}, ${context.principalId})`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, before_json, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'permission.granted', 'board', ${boardId}, ${correlationId}, '{}'::jsonb, ${JSON.stringify({ principalId, roleKey })}::jsonb)`,
  ]);
  return { boardId, principalId, roleKey, roleName: roles[0].name };
}

export async function removeWorkFlowBoardGrant({ context, boardId, principalId } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "permission.manage" });
  const sql = getWorkFlowSql();
  const boards = await sql`SELECT owner_principal_id FROM work_flow.boards WHERE id = ${boardId} AND organization_id = ${context.organizationId} LIMIT 1`;
  if (!boards[0]) throw Object.assign(new Error("Board not found."), { code: "NOT_FOUND", status: 404 });
  if (boards[0].owner_principal_id === principalId) throw Object.assign(new Error("The board owner cannot be removed. Transfer ownership first."), { code: "VALIDATION_FAILED", status: 409 });
  const correlationId = workFlowId();
  await sql.transaction([
    sql`DELETE FROM work_flow.grants WHERE organization_id = ${context.organizationId} AND resource_type = 'board' AND resource_id = ${boardId} AND principal_id = ${principalId}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, before_json, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'permission.revoked', 'board', ${boardId}, ${correlationId}, ${JSON.stringify({ principalId })}::jsonb, '{}'::jsonb)`,
  ]);
  return { boardId, principalId, removed: true };
}

export async function listWorkFlowFieldPolicies({ context, boardId, columnId } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "permission.manage" });
  const sql = getWorkFlowSql();
  const rows = await sql`
    SELECT role.stable_key AS role_key, role.name AS role_name, policy.read_effect, policy.write_effect, policy.mask_kind
    FROM work_flow.roles role
    LEFT JOIN work_flow.field_policies policy ON policy.role_id = role.id AND policy.board_id = ${boardId} AND policy.column_id = ${columnId}
    WHERE role.organization_id = ${context.organizationId} AND role.stable_key IN ('editor','viewer')
    ORDER BY CASE role.stable_key WHEN 'editor' THEN 1 ELSE 2 END
  `;
  return { boardId, columnId, roles: rows.map((row) => ({ roleKey: row.role_key, roleName: row.role_name, readEffect: row.read_effect || "allow", writeEffect: row.write_effect || (row.role_key === "editor" ? "allow" : "deny"), maskKind: row.mask_kind || null })) };
}

export async function setWorkFlowFieldPolicy({ context, boardId, columnId, roleKey, readEffect, writeEffect, maskKind = null } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "permission.manage" });
  if (!new Set(["editor", "viewer"]).has(roleKey)) throw Object.assign(new Error("Column policies support editor and viewer roles."), { code: "VALIDATION_FAILED", status: 400 });
  const sql = getWorkFlowSql();
  const roles = await sql`SELECT id FROM work_flow.roles WHERE organization_id = ${context.organizationId} AND stable_key = ${roleKey} LIMIT 1`;
  const columns = await sql`SELECT column_record.id, version.field_type_key FROM work_flow.columns column_record JOIN work_flow.boards board ON board.id = column_record.board_id JOIN work_flow.column_versions version ON version.column_id = column_record.id AND version.schema_version_id = board.active_schema_version_id WHERE column_record.id = ${columnId} AND column_record.board_id = ${boardId} AND column_record.organization_id = ${context.organizationId} LIMIT 1`;
  if (!roles[0] || !columns[0]) throw Object.assign(new Error("Role or column not found."), { code: "NOT_FOUND", status: 404 });
  if (columns[0].field_type_key === "name") throw Object.assign(new Error("The primary task column must remain visible to board members."), { code: "VALIDATION_FAILED", status: 400 });
  const normalizedWriteEffect = readEffect === "deny" ? "deny" : writeEffect;
  const correlationId = workFlowId();
  await sql.transaction([
    sql`DELETE FROM work_flow.field_policies WHERE organization_id = ${context.organizationId} AND board_id = ${boardId} AND column_id = ${columnId} AND role_id = ${roles[0].id}`,
    sql`INSERT INTO work_flow.field_policies (id, organization_id, board_id, column_id, role_id, read_effect, write_effect, mask_kind) VALUES (${workFlowId()}, ${context.organizationId}, ${boardId}, ${columnId}, ${roles[0].id}, ${readEffect}, ${normalizedWriteEffect}, ${readEffect === "redact" ? maskKind || "full" : null})`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'field_policy.updated', 'column', ${columnId}, ${correlationId}, ${JSON.stringify({ boardId, roleKey, readEffect, writeEffect: normalizedWriteEffect, maskKind })}::jsonb)`,
  ]);
  return { boardId, columnId, roleKey, readEffect, writeEffect: normalizedWriteEffect, maskKind: readEffect === "redact" ? maskKind || "full" : null };
}
