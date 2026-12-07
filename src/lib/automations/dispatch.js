import 'server-only';
import { getWorkFlowSql } from '@/lib/workflow-platform/db';
import { withQueuedWorkerLease } from '@/lib/queued-worker-lease';
import { ensureAutomationsSchema } from './store';
import { rollOverMonthlyBoards } from '@/lib/workflow-platform/monthly-groups';
import { processAutomationRuns } from './worker';

// Independent workflows get concurrent time slices. Within each workflow, the
// existing run/operation leases and connection limits still serialize writes.
export async function dispatchAutomationWorkflows({ workflowId = null } = {}) {
  await ensureAutomationsSchema();
  const sql = getWorkFlowSql();
  await sql`CREATE TABLE IF NOT EXISTS automation_workflow_dispatch (
    workflow_id TEXT PRIMARY KEY REFERENCES automation_workflows(id) ON DELETE CASCADE,
    dispatched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`CREATE INDEX IF NOT EXISTS automation_runs_workflow_queue ON automation_runs(workflow_id,updated_at)
    WHERE status IN ('queued','running','waiting','retrying')`;
  let maintenanceError;
  if (!workflowId) {
    try { await rollOverMonthlyBoards(); }
    catch { maintenanceError = "Monthly board groups will retry on the next check."; }
    try { await processAutomationRuns({ limit: 0 }); }
    catch { maintenanceError = 'Scheduling maintenance will retry on the next check.'; }
  }
  const workflows = await sql`SELECT w.id
    FROM automation_workflows w
    LEFT JOIN automation_workflow_dispatch d ON d.workflow_id=w.id
    WHERE (${workflowId}::text IS NULL OR w.id=${workflowId}) AND EXISTS (
      SELECT 1 FROM automation_runs r WHERE r.workflow_id=w.id
        AND r.status IN ('queued','running','waiting','retrying')
        AND (r.lease_until IS NULL OR r.lease_until<NOW()) AND (r.wake_at IS NULL OR r.wake_at<=NOW())
    ) ORDER BY d.dispatched_at NULLS FIRST,w.id LIMIT 4`;
  const results = await Promise.all(workflows.map(async workflow => {
    try {
      const result = await withQueuedWorkerLease(`automation:${workflow.id}`, async () => {
        await sql`INSERT INTO automation_workflow_dispatch(workflow_id) VALUES(${workflow.id})
          ON CONFLICT(workflow_id) DO UPDATE SET dispatched_at=NOW()`;
        return processAutomationRuns({ workflowId: workflow.id, limit: 100, timeBudgetMs: 90000, prepare: false });
      }, 0);
      return { workflowId: workflow.id, ...result };
    } catch {
      // One provider's failure must not prevent another workflow's slice.
      return { workflowId: workflow.id, error: 'This workflow will retry on the next scheduled check.' };
    }
  }));
  return { processed: results.reduce((sum, result) => sum + (result.processed || 0), 0), workflows: results, ...(maintenanceError ? {maintenanceError} : {}) };
}
