import "server-only";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { workFlowId, workFlowRank } from "@/lib/workflow-platform/ids";
import { assertWorkFlowBoardPermission } from "@/lib/workflow-platform/store";

function required(value, name, max = 200) { const result = String(value || "").trim().slice(0, max); if (!result) throw Object.assign(new Error(`${name} is required.`), { code: "VALIDATION_FAILED", status: 400 }); return result; }

export async function createWorkFlowGroup({ context, boardId, input, idempotencyKey = null } = {}) {
  await ensureWorkFlowPlatformSchema(); await assertWorkFlowBoardPermission({ ...context, boardId, permission: "board.configure" }); const sql = getWorkFlowSql();
  if (idempotencyKey) { const existing = await sql`SELECT * FROM work_flow.groups WHERE organization_id = ${context.organizationId} AND board_id = ${boardId} AND idempotency_key = ${String(idempotencyKey)} LIMIT 1`; if (existing[0]) return { group: { id: existing[0].id, boardId, title: existing[0].title, description: existing[0].description, color: existing[0].color, rank: existing[0].rank, state: existing[0].state, revision: String(existing[0].revision) }, replayed: true }; }
  const count = await sql`SELECT COUNT(*)::integer AS count FROM work_flow.groups WHERE board_id = ${boardId} AND state <> 'trashed'`; const id = workFlowId(); const title = required(input?.title, "title"); const color = String(input?.color || "#64748B").slice(0, 20); const rank = workFlowRank(Date.now() + Number(count[0].count)); const correlationId = workFlowId();
  await sql.transaction([
    sql`INSERT INTO work_flow.groups (id, organization_id, board_id, title, description, color, rank, idempotency_key) VALUES (${id}, ${context.organizationId}, ${boardId}, ${title}, ${String(input?.description || '').slice(0, 2000)}, ${color}, ${rank}, ${idempotencyKey ? String(idempotencyKey) : null})`,
    sql`UPDATE work_flow.boards SET revision = revision + 1, updated_at = NOW() WHERE id = ${boardId}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'group.created', 'group', ${id}, ${correlationId}, ${JSON.stringify({ boardId, title, color })}::jsonb)`,
  ]);
  return { group: { id, boardId, title, description: String(input?.description || '').slice(0, 2000), color, rank, state: "active", revision: "1" } };
}

function groupView(group, boardId) {
  return { id: group.id, boardId, title: group.title, description: group.description, color: group.color, rank: group.rank, state: group.state, revision: String(group.revision) };
}

async function reorderGroup({ sql, context, boardId, group, input, expectedRevision }) {
  if (!/^\d+$/.test(String(input.expectedBoardRevision || "")) || Boolean(input.moveBeforeGroupId) === Boolean(input.moveAfterGroupId) || Object.keys(input).some((key) => !["moveBeforeGroupId", "moveAfterGroupId", "expectedBoardRevision"].includes(key))) {
    throw Object.assign(new Error("Supply one destination and the current board revision to reorder groups."), { code: "VALIDATION_FAILED", status: 400 });
  }
  const groups = await sql`SELECT * FROM work_flow.groups WHERE board_id = ${boardId} AND organization_id = ${context.organizationId} AND state = 'active' ORDER BY rank, id`;
  const targetId = input.moveBeforeGroupId || input.moveAfterGroupId;
  if (group.state !== "active" || targetId === group.id || !groups.some((entry) => entry.id === targetId)) throw Object.assign(new Error("Destination group not found."), { code: "VALIDATION_FAILED", status: 400 });
  const ordered = groups.filter((entry) => entry.id !== group.id);
  ordered.splice(ordered.findIndex((entry) => entry.id === targetId) + (input.moveAfterGroupId ? 1 : 0), 0, group);
  const ranks = ordered.map((entry, index) => ({ id: entry.id, rank: workFlowRank(index) }));
  // Claim the board revision and update every affected rank in one statement.
  // A concurrent edit cannot leave a partially reordered board or a false audit event.
  const changed = await sql`
    WITH claimed AS (
      UPDATE work_flow.boards SET revision = revision + 1, updated_at = NOW()
      WHERE id = ${boardId} AND organization_id = ${context.organizationId} AND state = 'active'
        AND revision = ${String(input.expectedBoardRevision)}::bigint
        AND EXISTS (SELECT 1 FROM work_flow.groups WHERE id = ${group.id} AND board_id = ${boardId} AND organization_id = ${context.organizationId} AND revision = ${String(expectedRevision)}::bigint AND state = 'active')
      RETURNING id, revision
    ), reordered AS (
      UPDATE work_flow.groups g SET rank = desired.rank, revision = g.revision + 1, updated_at = NOW()
      FROM jsonb_to_recordset(${JSON.stringify(ranks)}::jsonb) AS desired(id uuid, rank text), claimed
      WHERE g.id = desired.id AND g.board_id = claimed.id AND g.organization_id = ${context.organizationId} AND g.rank IS DISTINCT FROM desired.rank
      RETURNING g.*
    ), audited AS (
      INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, before_json, after_json)
      SELECT ${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'group.reordered', 'group', ${group.id}, ${workFlowId()}, ${JSON.stringify({ groupIds: groups.map((entry) => entry.id) })}::jsonb, ${JSON.stringify({ groupIds: ordered.map((entry) => entry.id) })}::jsonb FROM claimed
    )
    SELECT claimed.revision::text AS board_revision, COALESCE((SELECT jsonb_agg(reordered) FROM reordered), '[]'::jsonb) AS groups FROM claimed`;
  if (!changed[0]) throw Object.assign(new Error("The board changed after it was opened. Reload its order and try again."), { code: "REVISION_CONFLICT", status: 409 });
  const updates = new Map(changed[0].groups.map((entry) => [entry.id, entry]));
  const result = ordered.map((entry) => groupView(updates.get(entry.id) || entry, boardId));
  return { group: result.find((entry) => entry.id === group.id), groups: result, boardRevision: changed[0].board_revision };
}

export async function updateWorkFlowGroup({ context, boardId, groupId, input, expectedRevision } = {}) {
  await ensureWorkFlowPlatformSchema(); await assertWorkFlowBoardPermission({ ...context, boardId, permission: "board.configure" }); const sql = getWorkFlowSql();
  const rows = await sql`SELECT * FROM work_flow.groups WHERE id = ${groupId} AND board_id = ${boardId} AND organization_id = ${context.organizationId} AND state <> 'trashed' LIMIT 1`; const group = rows[0]; if (!group) throw Object.assign(new Error("Group not found."), { code: "NOT_FOUND", status: 404 }); if (String(group.revision) !== String(expectedRevision)) throw Object.assign(new Error("The group changed after it was opened."), { code: "REVISION_CONFLICT", status: 409, details: { expectedRevision: String(expectedRevision), currentRevision: String(group.revision) } });
  if (input?.moveBeforeGroupId || input?.moveAfterGroupId) return reorderGroup({ sql, context, boardId, group, input, expectedRevision });
  const title = input?.title === undefined ? group.title : required(input.title, "title"); const description = input?.description === undefined ? group.description : String(input.description).slice(0, 2000); const color = input?.color === undefined ? group.color : String(input.color).slice(0, 20); const state = input?.state || group.state;
  if (state === "trashed") { const remaining = await sql`SELECT COUNT(*)::integer AS count FROM work_flow.groups WHERE board_id = ${boardId} AND state = 'active' AND id <> ${groupId}`; if (!remaining[0].count) throw Object.assign(new Error("A board must retain at least one active group."), { code: "VALIDATION_FAILED", status: 400 }); const itemCount = await sql`SELECT COUNT(*)::integer AS count FROM work_flow.items WHERE group_id = ${groupId} AND state <> 'trashed'`; if (itemCount[0].count) throw Object.assign(new Error("Move or trash the group’s items before trashing the group."), { code: "GROUP_NOT_EMPTY", status: 409, details: { itemCount: itemCount[0].count } }); }
  const queries = [
    sql`UPDATE work_flow.groups SET title = ${title}, description = ${description}, color = ${color}, state = ${state}, archived_at = ${state === 'archived' ? new Date().toISOString() : null}, trashed_at = ${state === 'trashed' ? new Date().toISOString() : null}, updated_at = NOW(), revision = revision + 1 WHERE id = ${groupId} AND revision = ${Number(expectedRevision)}`,
    sql`UPDATE work_flow.boards SET revision = revision + 1, updated_at = NOW() WHERE id = ${boardId}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, before_json, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'group.updated', 'group', ${groupId}, ${workFlowId()}, ${JSON.stringify({ title: group.title, description: group.description, color: group.color, state: group.state, rank: group.rank })}::jsonb, ${JSON.stringify({ title, description, color, state, rank: group.rank })}::jsonb)`,
  ];
  await sql.transaction(queries);
  return { group: { id: groupId, boardId, title, description, color, rank: group.rank, state, revision: String(Number(group.revision) + 1) } };
}
