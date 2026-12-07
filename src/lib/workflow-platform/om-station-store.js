import "server-only";
import { nextRetry } from "./om-cadence";
import { getWorkFlowSql } from "./db";

let ready;
export function ensureOmStation() {
  if (!ready)
    ready = (async () => {
      const sql = getWorkFlowSql();
      await sql`CREATE TABLE IF NOT EXISTS work_flow.om_interludes (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),principal_id uuid NOT NULL REFERENCES work_flow.principals(id),
      item_id uuid NOT NULL REFERENCES work_flow.items(id),started_at timestamptz NOT NULL DEFAULT now(),
      seen_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz, overdue_ms bigint NOT NULL DEFAULT 0, outcome text, next_due_at timestamptz,cutoff_at timestamptz,
      miss_count int NOT NULL DEFAULT 0,board_date text,marketing text)`;
      await sql`ALTER TABLE work_flow.om_interludes ADD COLUMN IF NOT EXISTS cutoff_checked_at timestamptz, ADD COLUMN IF NOT EXISTS call_started_at timestamptz, ADD COLUMN IF NOT EXISTS sop_details jsonb`;
      await sql`CREATE INDEX IF NOT EXISTS om_pending_cutoffs ON work_flow.om_interludes(cutoff_at) WHERE outcome='missed' AND cutoff_checked_at IS NULL`;
      await sql`CREATE INDEX IF NOT EXISTS om_last_disposition ON work_flow.om_interludes(item_id,ended_at DESC) WHERE marketing IS NOT NULL`;
      await sql`CREATE UNIQUE INDEX IF NOT EXISTS om_active_item ON work_flow.om_interludes(item_id) WHERE ended_at IS NULL`;
      await sql`CREATE UNIQUE INDEX IF NOT EXISTS om_active_setter ON work_flow.om_interludes(principal_id) WHERE ended_at IS NULL`;
    })().catch((e) => {
      ready = null;
      throw e;
    });
  return ready;
}
export async function claimLead(context, ids, boardId) {
  const sql = getWorkFlowSql();
  // Release abandoned stations.
  await sql`UPDATE work_flow.om_interludes SET ended_at=seen_at,outcome='away'
    WHERE ended_at IS NULL AND seen_at<now()-interval '2 minutes'`;
  const [current] = await sql`UPDATE work_flow.om_interludes SET seen_at=now()
    WHERE principal_id=${context.principalId} AND ended_at IS NULL RETURNING id,item_id,started_at,call_started_at`;
  if (current) return current;
  const [claimed] =
    await sql`INSERT INTO work_flow.om_interludes(principal_id,item_id)
    SELECT ${context.principalId},i.id FROM unnest(${ids}::uuid[]) WITH ORDINALITY choice(id,position)
    JOIN work_flow.items i ON i.id=choice.id AND i.board_id=${boardId} AND i.organization_id=${context.organizationId} AND i.state='active'
    WHERE NOT EXISTS (SELECT 1 FROM work_flow.om_interludes h WHERE h.item_id=i.id AND h.ended_at IS NULL)
    ORDER BY choice.position LIMIT 1 ON CONFLICT DO NOTHING RETURNING id,item_id,started_at,call_started_at`;
  return claimed || null;
}
export async function finishInterval(context, id, outcome) {
  await getWorkFlowSql()`UPDATE work_flow.om_interludes SET ended_at=now(),outcome=${outcome}
    WHERE id=${id} AND principal_id=${context.principalId} AND ended_at IS NULL`;
}

export async function leadTimings(ids) {
  if (!ids.length) return new Map();
  await ensureOmStation();
  const rows =
    await getWorkFlowSql()`SELECT DISTINCT ON(item_id) id,item_id,outcome,ended_at,sop_details,next_due_at,cutoff_at,miss_count,board_date,marketing
    FROM work_flow.om_interludes WHERE item_id=ANY(${ids}::uuid[]) AND marketing IS NOT NULL ORDER BY item_id,ended_at DESC`;
  // Recalculate legacy retry times without overriding a manually edited board date.
  for (const row of rows) {
    if (row.outcome === "missed" && row.marketing === "New Inquiry" && row.miss_count < 7 && row.next_due_at) {
      if (!row.sop_details?.cadenceVersion) row.next_due_at = nextRetry(row.ended_at);
    }
  }
  return new Map(rows.map((r) => [r.item_id, r]));
}
