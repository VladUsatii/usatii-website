import { portalSql } from '@/lib/portal/database';
export async function safeRecordDashboardEvent({eventType,eventName,path,actorUserId,metadata={}}) {
  try {
    await portalSql`CREATE TABLE IF NOT EXISTS portal_dashboard_events(id BIGSERIAL PRIMARY KEY,event_type TEXT,event_name TEXT,path TEXT,actor_id BIGINT,metadata JSONB,created_at TIMESTAMPTZ DEFAULT NOW())`;
    await portalSql`INSERT INTO portal_dashboard_events(event_type,event_name,path,actor_id,metadata) VALUES(${eventType},${eventName},${path || null},${actorUserId || null},${JSON.stringify(metadata)}::jsonb)`;
  } catch (error) { console.error('Dashboard telemetry unavailable',error.code); }
}
