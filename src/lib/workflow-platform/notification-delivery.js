import "server-only";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { assertWorkFlowBoardPermission } from "@/lib/workflow-platform/store";
import { createStaffAccountChangeLog } from "@/lib/staff-account-security";
import { fanoutMobileNotificationToUser } from "@/lib/mobile/device-store";
import { WORK_FLOW_MENTION_PUSH_TOPIC } from "@/lib/workflow-platform/mentions";

export async function deliverWorkFlowMentionPushEvent(event) {
  const { userId, principalId, boardId, notification } = event.payload_json || {};
  if (!/^\d+$/.test(String(userId || "")) || !notification) return { skipped: true, reason: "no_staff_account" };
  try {
    await assertWorkFlowBoardPermission({ organizationId: event.organization_id, principalId, boardId, permission: "item.read" });
  } catch (error) {
    if (["ACCESS_DENIED", "NOT_FOUND"].includes(error.code)) return { skipped: true, reason: "access_revoked" };
    throw error;
  }
  // The phone inbox uses the shared account notification feed. Its unique
  // dedupe key keeps worker retries from adding duplicate inbox entries.
  await createStaffAccountChangeLog({ targetUserId: userId, eventType: notification.eventType, summary: notification.summary, fieldDiff: notification.fieldDiff, dedupeKey: notification.dedupeKey, skipMobilePush: true });
  const sql = getWorkFlowSql();
  const result = await fanoutMobileNotificationToUser({
    userId, notification,
    completedDeviceIds: event.payload_json.completedDeviceIds || [],
    // Persist each receipt before retrying the event. A failed device must not
    // cause phones that already received this correspondence to alert again.
    onDeviceCompleted: async (deviceId) => {
      await sql`UPDATE work_flow.outbox_events SET payload_json = jsonb_set(
        payload_json, '{completedDeviceIds}',
        COALESCE(payload_json->'completedDeviceIds', '[]'::jsonb) || ${JSON.stringify([deviceId])}::jsonb
      ) WHERE id = ${event.id} AND organization_id = ${event.organization_id}`;
    },
  });
  if (result.failed > 0 || result.reason === "apns_not_configured") {
    throw Object.assign(new Error("Mention push could not reach every registered device."), { code: "MENTION_PUSH_RETRY" });
  }
  return result;
}

// Claim the just-created delivery events for immediate dispatch. The regular
// outbox worker uses the same lease and retries interrupted or failed sends.
export async function dispatchWorkFlowMentionPushes({ organizationId, updateId }) {
  const sql = getWorkFlowSql();
  const events = await sql`
    WITH pending AS (
      SELECT id FROM work_flow.outbox_events WHERE organization_id = ${organizationId}
        AND topic = ${WORK_FLOW_MENTION_PUSH_TOPIC} AND payload_json->>'updateId' = ${updateId}
        AND published_at IS NULL AND available_at <= NOW()
        AND (leased_at IS NULL OR leased_at < NOW() - INTERVAL '5 minutes')
      ORDER BY created_at, id FOR UPDATE SKIP LOCKED LIMIT 100
    )
    UPDATE work_flow.outbox_events event SET leased_at = NOW(), attempts = event.attempts + 1
    FROM pending WHERE event.id = pending.id RETURNING event.*
  `;
  for (let index = 0; index < events.length; index += 4) {
    await Promise.all(events.slice(index, index + 4).map(async (event) => {
      try {
        await deliverWorkFlowMentionPushEvent(event);
        await sql`UPDATE work_flow.outbox_events SET published_at = NOW(), leased_at = NULL, last_error = NULL WHERE id = ${event.id}`;
      } catch (error) {
        await sql`UPDATE work_flow.outbox_events SET leased_at = NULL, available_at = NOW() + INTERVAL '30 seconds', last_error = ${String(error.code || "MENTION_PUSH_FAILED")} WHERE id = ${event.id}`;
      }
    }));
  }
  return { attempted: events.length };
}
