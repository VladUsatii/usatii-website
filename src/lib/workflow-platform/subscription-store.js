import "server-only";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { assertWorkFlowBoardPermission } from "@/lib/workflow-platform/store";

async function authorize(context, targetKind, targetId) {
  const sql = getWorkFlowSql();
  let boardId = targetKind === "board" ? targetId : null;
  if (targetKind === "item") {
    const rows = await sql`SELECT board_id FROM work_flow.items WHERE id = ${targetId} AND organization_id = ${context.organizationId} AND state <> 'deleted' LIMIT 1`;
    boardId = rows[0]?.board_id;
  }
  if (!boardId) throw Object.assign(new Error("Subscription target not found."), { code: "NOT_FOUND", status: 404 });
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "item.read" });
  return boardId;
}

export async function getWorkFlowSubscription({ context, targetKind, targetId } = {}) {
  await ensureWorkFlowPlatformSchema();
  await authorize(context, targetKind, targetId);
  const sql = getWorkFlowSql();
  const rows = await sql`SELECT * FROM work_flow.subscriptions WHERE organization_id = ${context.organizationId} AND principal_id = ${context.principalId} AND target_kind = ${targetKind} AND target_id = ${targetId} LIMIT 1`;
  const row = rows[0];
  return { subscription: { targetKind, targetId, level: row?.level || "none", channels: row?.channels_json || { inApp: true }, updatedAt: row?.updated_at || null } };
}

export async function putWorkFlowSubscription({ context, targetKind, targetId, level, channels } = {}) {
  await ensureWorkFlowPlatformSchema();
  await authorize(context, targetKind, targetId);
  const sql = getWorkFlowSql();
  const rows = await sql`
    INSERT INTO work_flow.subscriptions (organization_id, principal_id, target_kind, target_id, level, channels_json)
    VALUES (${context.organizationId}, ${context.principalId}, ${targetKind}, ${targetId}, ${level}, ${JSON.stringify(channels || { inApp: true })}::jsonb)
    ON CONFLICT (principal_id, target_kind, target_id) DO UPDATE SET level = EXCLUDED.level, channels_json = EXCLUDED.channels_json, updated_at = NOW()
    RETURNING *
  `;
  return { subscription: { targetKind, targetId, level: rows[0].level, channels: rows[0].channels_json, updatedAt: rows[0].updated_at } };
}

export async function listWorkFlowSubscribers({ context, itemId } = {}) {
  await ensureWorkFlowPlatformSchema();
  const boardId = await authorize(context, "item", itemId);
  const sql = getWorkFlowSql();
  const rows = await sql`SELECT subscription.principal_id, subscription.level, principal.display_name
    FROM work_flow.subscriptions subscription JOIN work_flow.principals principal ON principal.id = subscription.principal_id AND principal.organization_id = subscription.organization_id
    WHERE subscription.organization_id = ${context.organizationId} AND subscription.target_kind = 'item' AND subscription.target_id = ${itemId} AND subscription.level <> 'none'
    ORDER BY principal.display_name`;
  let canManage = false;
  try { await assertWorkFlowBoardPermission({ ...context, boardId, permission: "board.configure" }); canManage = true; }
  catch (error) { if (error.status !== 403) throw error; }
  return { subscribers: rows.map((row) => ({ id: row.principal_id, label: row.display_name, level: row.level })), canManage };
}

export async function manageWorkFlowSubscriber({ context, itemId, principalId, level } = {}) {
  await ensureWorkFlowPlatformSchema();
  const boardId = await authorize(context, "item", itemId);
  if (principalId !== context.principalId) await assertWorkFlowBoardPermission({ ...context, boardId, permission: "board.configure" });
  const sql = getWorkFlowSql();
  const people = await sql`SELECT id FROM work_flow.principals WHERE id = ${principalId} AND organization_id = ${context.organizationId} AND (${level} = 'none' OR active = TRUE) LIMIT 1`;
  if (!people.length) throw Object.assign(new Error("Team member not found."), { status: 404, code: "NOT_FOUND" });
  if (level === "none") {
    await sql`UPDATE work_flow.subscriptions SET level = 'none', updated_at = NOW() WHERE organization_id = ${context.organizationId} AND principal_id = ${principalId} AND target_kind = 'item' AND target_id = ${itemId}`;
    return { subscription: { targetKind: "item", targetId: itemId, level: "none" } };
  }
  if (level !== "none") await assertWorkFlowBoardPermission({ ...context, principalId, boardId, permission: "item.read" });
  return putWorkFlowSubscription({ context: { ...context, principalId }, targetKind: "item", targetId: itemId, level, channels: { inApp: true } });
}
