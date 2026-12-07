import { portalSql } from '@/lib/portal/database';
export async function createStaffAccountChangeLog({targetUserId,actorUserId,eventType,summary,fieldDiff,dedupeKey}) {
  await portalSql`CREATE TABLE IF NOT EXISTS portal_staff_events(id BIGSERIAL PRIMARY KEY, target_id BIGINT NOT NULL REFERENCES portal_users(id), actor_id BIGINT,event_type TEXT NOT NULL,summary TEXT NOT NULL,details JSONB,dedupe_key TEXT UNIQUE,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
  await portalSql`INSERT INTO portal_staff_events(target_id,actor_id,event_type,summary,details,dedupe_key) VALUES(
    ${targetUserId},${actorUserId || null},${eventType},${summary},${JSON.stringify(fieldDiff || {})}::jsonb,${dedupeKey || null}) ON CONFLICT(dedupe_key) DO NOTHING`;
}
