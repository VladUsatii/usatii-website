import "server-only";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";

function mapNotification(row) {
  return {
    id: row.id,
    eventType: row.event_type,
    title: row.title,
    preview: row.preview,
    targetKind: row.target_kind,
    targetId: row.target_id,
    deepLink: row.deep_link,
    readAt: row.read_at,
    dismissedAt: row.dismissed_at,
    snoozedUntil: row.snoozed_until,
    createdAt: row.created_at,
  };
}

export async function listWorkFlowNotifications({ context, unreadOnly = false, limit = 100 } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const take = Math.max(1, Math.min(250, Number(limit) || 100));
  const rows = unreadOnly
    ? await sql`SELECT * FROM work_flow.notifications WHERE organization_id = ${context.organizationId} AND principal_id = ${context.principalId} AND dismissed_at IS NULL AND read_at IS NULL AND (snoozed_until IS NULL OR snoozed_until <= NOW()) ORDER BY created_at DESC LIMIT ${take}`
    : await sql`SELECT * FROM work_flow.notifications WHERE organization_id = ${context.organizationId} AND principal_id = ${context.principalId} AND dismissed_at IS NULL AND (snoozed_until IS NULL OR snoozed_until <= NOW()) ORDER BY created_at DESC LIMIT ${take}`;
  const unreadRows = await sql`SELECT COUNT(*)::integer AS count FROM work_flow.notifications WHERE organization_id = ${context.organizationId} AND principal_id = ${context.principalId} AND dismissed_at IS NULL AND read_at IS NULL AND (snoozed_until IS NULL OR snoozed_until <= NOW())`;
  return { notifications: rows.map(mapNotification), unreadCount: Number(unreadRows[0]?.count || 0) };
}

export async function updateWorkFlowNotification({ context, notificationId, action, snoozedUntil = null } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const rows = action === "dismiss"
    ? await sql`UPDATE work_flow.notifications SET dismissed_at = COALESCE(dismissed_at, NOW()), read_at = COALESCE(read_at, NOW()) WHERE id = ${notificationId} AND organization_id = ${context.organizationId} AND principal_id = ${context.principalId} RETURNING *`
    : action === "unread"
      ? await sql`UPDATE work_flow.notifications SET read_at = NULL WHERE id = ${notificationId} AND organization_id = ${context.organizationId} AND principal_id = ${context.principalId} AND dismissed_at IS NULL RETURNING *`
      : action === "snooze"
        ? await sql`UPDATE work_flow.notifications SET snoozed_until = ${snoozedUntil}, read_at = COALESCE(read_at, NOW()) WHERE id = ${notificationId} AND organization_id = ${context.organizationId} AND principal_id = ${context.principalId} AND dismissed_at IS NULL RETURNING *`
        : await sql`UPDATE work_flow.notifications SET read_at = COALESCE(read_at, NOW()), snoozed_until = NULL WHERE id = ${notificationId} AND organization_id = ${context.organizationId} AND principal_id = ${context.principalId} RETURNING *`;
  if (!rows[0]) throw Object.assign(new Error("Notification not found."), { code: "NOT_FOUND", status: 404 });
  return { notification: mapNotification(rows[0]) };
}
