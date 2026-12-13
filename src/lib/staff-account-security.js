import { portalSql } from '@/lib/portal/database';
let ready;
function ensureEvents() {
  return ready ||= (async () => {
  await portalSql`CREATE TABLE IF NOT EXISTS portal_staff_events(id BIGSERIAL PRIMARY KEY, target_id BIGINT NOT NULL REFERENCES portal_users(id), actor_id BIGINT,event_type TEXT NOT NULL,summary TEXT NOT NULL,details JSONB,dedupe_key TEXT UNIQUE,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
    await portalSql`ALTER TABLE portal_staff_events ADD COLUMN IF NOT EXISTS seen_at TIMESTAMPTZ`;
    await portalSql`CREATE INDEX IF NOT EXISTS portal_staff_inbox ON portal_staff_events(target_id, created_at DESC)`;
  })().catch(error => { ready = null; throw error; });
}
export async function createStaffAccountChangeLog({targetUserId,actorUserId,eventType,summary,fieldDiff,dedupeKey}) {
  await ensureEvents();
  const { rows } = await portalSql`INSERT INTO portal_staff_events(target_id,actor_id,event_type,summary,details,dedupe_key) VALUES(
    ${targetUserId},${actorUserId || null},${eventType},${summary},${JSON.stringify(fieldDiff || {})}::jsonb,${dedupeKey || null}) ON CONFLICT(dedupe_key) DO NOTHING RETURNING id`;
  return rows[0] || null;
}

function mapChangeLog(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    targetUserId: String(row.target_user_id),
    actorUserId: row.actor_user_id ? String(row.actor_user_id) : null,
    eventType: row.event_type,
    summary: row.summary,
    fieldDiff: row.field_diff || null,
    dedupeKey: row.dedupe_key || null,
    seenAt: row.seen_at || null,
    createdAt: row.created_at,
    actor: row.actor_id
      ? {
          id: String(row.actor_id),
          name: row.actor_name,
          email: row.actor_email,
        }
      : null,
  };
}

export async function countUnreadStaffEvents(userId) {
  await ensureEvents();
  const {rows} = await portalSql`SELECT COUNT(*) AS unread FROM portal_staff_events WHERE target_id=${userId} AND seen_at IS NULL`;
  return Number(rows[0].unread);
}

export async function getStaffAccountChangeLogSnapshotForUser({userId, limit = 100}) {
  await ensureEvents();
  const {rows} = await portalSql`
    SELECT e.*, e.target_id AS target_user_id, e.actor_id AS actor_user_id,
           e.details AS field_diff, a.email AS actor_name, a.email AS actor_email,
           count(*) FILTER (WHERE e.seen_at IS NULL) OVER () AS unread
    FROM portal_staff_events e LEFT JOIN portal_users a ON a.id=e.actor_id
    WHERE e.target_id=${userId} ORDER BY e.created_at DESC,e.id DESC LIMIT ${limit}`;
  return {items:rows.map(mapChangeLog), unreadCount:Number(rows[0]?.unread || 0)};
}

export async function acknowledgeStaffAccountChangeLogsForUser({userId}) {
  await ensureEvents();
  const result = await portalSql`UPDATE portal_staff_events SET seen_at=NOW()
    WHERE target_id=${userId} AND seen_at IS NULL`;
  return result.rowCount;
}
