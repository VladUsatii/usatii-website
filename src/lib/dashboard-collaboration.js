import { ensureEmployeeProfiles } from "@/lib/portal/employee-profiles";
import { portalDatabaseUrl } from "@/lib/portal/database";
import "server-only";
import { neon } from "@/lib/database";
import { timedSqlClient } from "@/lib/mobile/timing";
import { isRuntimeSchemaCurrent, markRuntimeSchemaCurrent } from "@/lib/runtime-schema-version";

// This is deliberately ephemeral coordination state, not an activity log.
export const DASHBOARD_PRESENCE_TTL_SECONDS = 90;
let sqlClient;
let schemaPromise;
const COLLABORATION_SCHEMA_VERSION = 2;

function sql() {
  if (!sqlClient) {
    const url = portalDatabaseUrl();
    if (!url) throw new Error("DATABASE_URL (or POSTGRES_URL) is required.");
    sqlClient = timedSqlClient(neon(url));
  }
  return sqlClient;
}

async function ensureSchema() {
  if (!schemaPromise) schemaPromise = (async () => {
    await ensureEmployeeProfiles();
    if (await isRuntimeSchemaCurrent(sql(), "dashboard_collaboration", COLLABORATION_SCHEMA_VERSION)) return;
    await sql()`
    CREATE TABLE IF NOT EXISTS dashboard_collaboration_presence (
      user_id TEXT NOT NULL,
      connection_id TEXT NOT NULL DEFAULT 'legacy',
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      active_tab TEXT NOT NULL DEFAULT 'overview',
      field_key TEXT NULL,
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
    `;
    await sql()`ALTER TABLE dashboard_collaboration_presence ADD COLUMN IF NOT EXISTS connection_id TEXT`;
    await sql()`ALTER TABLE dashboard_collaboration_presence DROP CONSTRAINT IF EXISTS dashboard_collaboration_presence_user_id_fkey`;
    await sql()`ALTER TABLE dashboard_collaboration_presence ALTER COLUMN user_id TYPE TEXT USING user_id::TEXT`;
    await sql()`UPDATE dashboard_collaboration_presence SET connection_id = 'legacy' WHERE connection_id IS NULL`;
    await sql()`ALTER TABLE dashboard_collaboration_presence ALTER COLUMN connection_id SET NOT NULL`;
    await sql()`ALTER TABLE dashboard_collaboration_presence DROP CONSTRAINT IF EXISTS dashboard_collaboration_presence_pkey`;
    await sql()`CREATE UNIQUE INDEX IF NOT EXISTS dashboard_collaboration_presence_session_idx ON dashboard_collaboration_presence (user_id, connection_id)`;
    await sql()`CREATE INDEX IF NOT EXISTS dashboard_collaboration_presence_seen_idx ON dashboard_collaboration_presence (last_seen_at)`;
    await markRuntimeSchemaCurrent(sql(), "dashboard_collaboration", COLLABORATION_SCHEMA_VERSION);
  })();
  return schemaPromise;
}

function mapRow(row) {
  return {
    id: String(row.user_id), connectionId: row.connection_id, name: row.profile_name || row.name, email: row.email,
    profilePhotoUrl: row.profile_photo_url || "", activeTab: row.active_tab, fieldKey: row.field_key || null, lastSeenAt: row.last_seen_at,
  };
}

export async function touchDashboardPresence({ user, connectionId, activeTab = "overview", fieldKey = null, includePeople = true }) {
  await ensureSchema();
  const connection = String(connectionId || "").trim().slice(0, 80);
  if (!connection) throw Object.assign(new Error("A presence connection ID is required."), { code: "VALIDATION" });
  const tab = String(activeTab || "overview").slice(0, 80);
  const field = fieldKey ? String(fieldKey).slice(0, 240) : null;
  if (!includePeople) {
    await sql()`
      WITH expired AS (
        DELETE FROM dashboard_collaboration_presence
        WHERE last_seen_at <= NOW() - (${DASHBOARD_PRESENCE_TTL_SECONDS} * INTERVAL '1 second')
      )
      INSERT INTO dashboard_collaboration_presence (user_id, connection_id, name, email, active_tab, field_key, last_seen_at)
      VALUES (${user.id}, ${connection}, ${String(user.name || user.email || "Team member")}, ${String(user.email || "")}, ${tab}, ${field}, NOW())
      ON CONFLICT (user_id, connection_id) DO UPDATE SET
        name = EXCLUDED.name, email = EXCLUDED.email, active_tab = EXCLUDED.active_tab,
        field_key = EXCLUDED.field_key, last_seen_at = NOW()
    `;
    return null;
  }
  const rows = await sql()`
    WITH expired AS (
      DELETE FROM dashboard_collaboration_presence
      WHERE last_seen_at <= NOW() - (${DASHBOARD_PRESENCE_TTL_SECONDS} * INTERVAL '1 second')
    ), touched AS (
      INSERT INTO dashboard_collaboration_presence (user_id, connection_id, name, email, active_tab, field_key, last_seen_at)
      VALUES (${user.id}, ${connection}, ${String(user.name || user.email || "Team member")}, ${String(user.email || "")}, ${tab}, ${field}, NOW())
      ON CONFLICT (user_id, connection_id) DO UPDATE SET
        name = EXCLUDED.name, email = EXCLUDED.email, active_tab = EXCLUDED.active_tab,
        field_key = EXCLUDED.field_key, last_seen_at = NOW()
      RETURNING user_id, connection_id, name, email, active_tab, field_key, last_seen_at
    )
    SELECT active_sessions.*, u.name AS profile_name,
      CASE WHEN u.photo_updated_at IS NOT NULL THEN '/api/dashboard/profile-photo?id=' || u.user_id || '&v=' || EXTRACT(EPOCH FROM u.photo_updated_at) END AS profile_photo_url FROM (
      SELECT user_id, connection_id, name, email, active_tab, field_key, last_seen_at
      FROM dashboard_collaboration_presence
      WHERE last_seen_at > NOW() - (${DASHBOARD_PRESENCE_TTL_SECONDS} * INTERVAL '1 second')
        AND NOT (user_id = ${user.id} AND connection_id = ${connection})
      UNION ALL
      SELECT user_id, connection_id, name, email, active_tab, field_key, last_seen_at FROM touched
    ) active_sessions
    LEFT JOIN portal_employee_profiles u ON u.user_id::text = active_sessions.user_id
    ORDER BY active_sessions.name ASC
  `;
  return rows.map(mapRow);
}

export async function leaveDashboardPresence(userId, connectionId) {
  await ensureSchema();
  const connection = String(connectionId || "").trim().slice(0, 80);
  if (!connection) return;
  await sql()`DELETE FROM dashboard_collaboration_presence WHERE user_id = ${userId} AND connection_id = ${connection}`;
}
