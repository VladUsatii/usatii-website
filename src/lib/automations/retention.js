import 'server-only';
import {getWorkFlowSql} from '@/lib/workflow-platform/db';
import {encodeRunState} from './store';
// Operational history and event identities stay available. Settled run payloads
// expire separately; active, paused, and review states always retain recovery data.
export async function purgeExpiredRunData() {
  const sql=getWorkFlowSql();
  const empty=encodeRunState({engineVersion:'1',status:'expired',input:null,queue:[],steps:{},completed:{},history:[]});
  const expired=await sql`WITH eligible AS (
    SELECT id FROM automation_runs WHERE data_expired_at IS NULL AND status IN ('succeeded','cancelled','failed')
      AND (lease_until IS NULL OR lease_until<now()) AND updated_at<now()-
        LEAST(365,GREATEST(1,CASE WHEN definition->>'retentionDays' ~ '^[0-9]{1,3}$' THEN (definition->>'retentionDays')::int ELSE 30 END))*interval '1 day'
    ORDER BY updated_at LIMIT 100 FOR UPDATE SKIP LOCKED
  ) UPDATE automation_runs SET state=${JSON.stringify(empty)}::jsonb,definition='{"schemaVersion":1,"nodes":[],"edges":[]}'::jsonb,data_expired_at=now()
    WHERE id IN (SELECT id FROM eligible) RETURNING id`;
  const ids=expired.map(row=>row.id);
  // Repeat these removals even after a partial cleanup failure. The expiry
  // marker must never make an encrypted journal payload impossible to collect.
  await sql`UPDATE automation_operations operation SET output_encrypted=NULL FROM automation_runs run WHERE operation.run_id=run.id AND run.data_expired_at IS NOT NULL AND operation.output_encrypted IS NOT NULL`;
  await sql`DELETE FROM automation_waits wait USING automation_runs run WHERE wait.run_id=run.id AND run.data_expired_at IS NOT NULL`;
  await sql`DELETE FROM automation_state_effects effect USING automation_runs run WHERE effect.run_id=run.id AND run.data_expired_at IS NOT NULL`;
  await sql`DELETE FROM automation_values value USING automation_runs run WHERE value.scope='run:'||run.id AND run.data_expired_at IS NOT NULL`;
  // Keep an event's ID as a deduplication tombstone. Retain its data while an
  // unfinished subscription can still need it, including paused runs.
  await sql`UPDATE automation_signals event SET payload_encrypted=NULL WHERE event.payload_encrypted IS NOT NULL AND event.created_at<now()-interval '30 days'
    AND NOT EXISTS(SELECT 1 FROM automation_waits wait JOIN automation_runs run ON run.id=wait.run_id WHERE run.workflow_id=event.workflow_id
      AND run.data_expired_at IS NULL AND run.status NOT IN ('succeeded','cancelled') AND wait.kind='event' AND wait.wait_key=event.event_key
      AND event.created_at>=wait.created_at AND event.created_at<=wait.deadline_at)`;
  return {expired:ids.length};
}
