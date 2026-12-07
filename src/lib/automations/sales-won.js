import 'server-only';
import { getWorkFlowSql } from '@/lib/workflow-platform/db';
import { ensureSalesSchema } from '@/lib/sales/store';
import { getDashboardAcl } from '@/lib/dashboard-acl-store';
import { problem } from './definition';
import { ensureAutomationsSchema, queueRun } from './store';

export async function authorizeWonTrigger(actor) {
  const acl = await getDashboardAcl(actor.id);
  if (acl.user.status !== 'active' || !acl.pages.automations?.write || !acl.pages.sales?.view) {
    throw problem('Sales and Automations access are required for this trigger.',403);
  }
}

// won_at is written in the same UPDATE as the outcome. The maintenance scan
// recovers a missed delivery, and the workflow/event unique key absorbs retries.
export async function queueWonRecordings(recordingId = null) {
  await ensureAutomationsSchema();
  const sql = getWorkFlowSql();
  const workflows = await sql`SELECT w.id,w.owner_id,w.enabled_since,w.published_version
    FROM automation_workflows w JOIN automation_versions v ON v.workflow_id=w.id AND v.version=w.published_version
    WHERE w.enabled AND NOT w.archived AND v.definition->'trigger'->>'type'='sales_won'`;
  const runs = [];
  if (!workflows.length) return runs;
  await ensureSalesSchema();
  for (const workflow of workflows) {
    try { await authorizeWonTrigger({id:workflow.owner_id}); }
    catch (error) { if (error.status === 403) continue; throw error; }
    const rows = await sql`SELECT s.id FROM sales_recordings s
      WHERE s.outcome='won' AND NOT s.source_deleted AND s.won_at >= ${workflow.enabled_since}
      AND (${recordingId}::uuid IS NULL OR s.id=${recordingId}::uuid)
      AND (${recordingId}::uuid IS NOT NULL OR NOT EXISTS (
        SELECT 1 FROM automation_runs r WHERE r.workflow_id=${workflow.id}
        AND r.event_key='sales-won:' || s.id::text))
      ORDER BY s.won_at,s.id LIMIT 25`;
    for (const row of rows) {
      runs.push(await queueRun(workflow.id,{id:workflow.owner_id},{mode:'live',version:workflow.published_version,
        input:{recordingId:row.id},eventKey:`sales-won:${row.id}`}));
    }
  }
  return runs;
}
