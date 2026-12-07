import 'server-only';
import { neon } from '@/lib/database';
import { portalDatabaseUrl } from '@/lib/portal/database';
let client;
async function db() {
  const sql = client ||= neon(portalDatabaseUrl());
  await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(7324168)`,
    sql`CREATE TABLE IF NOT EXISTS portal_guide_work (
      id BIGSERIAL PRIMARY KEY, user_id TEXT NOT NULL, employee_name TEXT NOT NULL,
      guide_id TEXT NOT NULL, step_index INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'in_progress', evidence TEXT NOT NULL DEFAULT '',
      grade INTEGER, feedback TEXT NOT NULL DEFAULT '', reviewer TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      reviewed_at TIMESTAMPTZ, UNIQUE(user_id, guide_id)
    )`,
    sql`ALTER TABLE portal_guide_work ADD COLUMN IF NOT EXISTS completed_steps JSONB`,
    sql`ALTER TABLE portal_guide_work ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ`,
    sql`CREATE TABLE IF NOT EXISTS portal_guide_events (
      id BIGSERIAL PRIMARY KEY, work_id BIGINT NOT NULL REFERENCES portal_guide_work(id),
      actor TEXT NOT NULL, action TEXT NOT NULL, details JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  ]);
  return sql;
}
export async function listGuideWork() {
  const sql = await db();
  const [records, employees] = await Promise.all([
    sql`SELECT id, user_id, guide_id, step_index, status, completed_steps, completed_at, updated_at FROM portal_guide_work`,
    sql`SELECT id::text, email AS name, '' AS department FROM portal_users
      WHERE is_active AND role='admin' ORDER BY email ASC`
  ]);
  return { records, employees };
}
export async function saveGuideWork(actor, data, guide) {
  const sql = await db();
  const id = String(actor.id), name = actor.name || 'Employee';
  const total = guide.steps.length;
  // Old clients report the next step they reached. New clients save each checkbox.
  const incoming = data.action === 'progress' ? Array.from({ length: data.stepIndex }, (_, i) => i) :
    data.completed === false ? [] : [data.stepIndex];
  const remove = data.action === 'step' && data.completed === false;
  const results = await sql.transaction([
    sql`INSERT INTO portal_guide_work(user_id, employee_name, guide_id, step_index, completed_steps)
      VALUES (${id}, ${name}, ${guide.id}, ${data.stepIndex}, ${JSON.stringify(incoming)}::jsonb)
      ON CONFLICT(user_id, guide_id) DO UPDATE SET
        employee_name=EXCLUDED.employee_name, step_index=EXCLUDED.step_index,
        completed_steps=(SELECT COALESCE(jsonb_agg(value ORDER BY value), '[]'::jsonb) FROM (
          SELECT DISTINCT value FROM jsonb_array_elements(
            COALESCE(portal_guide_work.completed_steps,
              to_jsonb(ARRAY(SELECT generate_series(0, CASE WHEN portal_guide_work.status='completed'
                THEN ${total - 1} ELSE LEAST(portal_guide_work.step_index, ${total - 1}) - 1 END)))) || EXCLUDED.completed_steps
          ) AS item(value) WHERE value::int >= 0 AND value::int < ${total}
            AND (NOT ${remove} OR value::int <> ${data.stepIndex})
        ) AS merged), updated_at=NOW()`,
    sql`UPDATE portal_guide_work SET
      status=CASE WHEN jsonb_array_length(completed_steps)=${total} THEN 'completed' ELSE 'in_progress' END,
      completed_at=CASE WHEN jsonb_array_length(completed_steps)=${total} THEN COALESCE(completed_at, NOW()) ELSE NULL END
      WHERE user_id=${id} AND guide_id=${guide.id}
      RETURNING id, user_id, guide_id, step_index, status, completed_steps, completed_at, updated_at`,
    sql`INSERT INTO portal_guide_events(work_id, actor, action, details)
      SELECT id, ${name}, ${data.action}, ${JSON.stringify({ stepIndex: data.stepIndex, completed: !remove })}::jsonb
      FROM portal_guide_work WHERE user_id=${id} AND guide_id=${guide.id}`
  ]);
  return results[1][0];
}
