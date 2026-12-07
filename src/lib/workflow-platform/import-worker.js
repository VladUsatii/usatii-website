import { BL_TRACKING_BOARD_ID, SUBCONTRACTOR_DIRECTORY_BOARD_ID } from "./work-flow-table";
import { dispatchMondayWebhookEvents } from "@/lib/workflow-platform/monday-webhooks";
import "server-only";
import { randomUUID } from "node:crypto";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { importMondayBoardToWorkFlow } from "@/lib/workflow-platform/monday-import-store";
import { enqueueMondayHistoryBackfill, runMondayHistoryBackfill } from "@/lib/workflow-platform/monday-history-worker";

import { withWorkFlowRequestMemo } from "@/lib/workflow-platform/request-memo";

import { wakeWorkFlowImports } from "@/lib/workflow-platform/import-wake";

const MAX_ATTEMPTS = 5;

async function claimMondayImportJobs(limit, workerId, importJobId, organizationId) {
  const sql = getWorkFlowSql();
  const take = Math.max(1, Math.min(10, Number(limit) || 1));
  return sql`
    WITH candidates AS (
      SELECT id FROM work_flow.import_jobs
      WHERE source_kind IN ('monday','monday_history') AND available_at <= NOW()
        AND (board_id IS NULL OR NOT (board_id = ANY(${[BL_TRACKING_BOARD_ID, SUBCONTRACTOR_DIRECTORY_BOARD_ID]}::uuid[])))
        AND (${importJobId}::uuid IS NULL OR id = ${importJobId}::uuid)
        AND (${organizationId}::uuid IS NULL OR organization_id = ${organizationId}::uuid)
        AND cancel_requested_at IS NULL
        AND (
          (status IN ('queued','retrying') AND (leased_at IS NULL OR leased_at < NOW() - INTERVAL '10 minutes'))
          OR (status = 'running' AND leased_at < NOW() - INTERVAL '10 minutes')
        )
      ORDER BY CASE WHEN options_json->>'webhookTriggered' = 'true' AND source_kind = 'monday' THEN 0 WHEN options_json->>'syncPriority' = 'high' THEN 1 WHEN source_kind = 'monday_history' THEN 3 ELSE 2 END, available_at, created_at, id
      FOR UPDATE SKIP LOCKED
      LIMIT ${take}
    )
    UPDATE work_flow.import_jobs job
    SET status = 'running', leased_at = NOW(), lease_owner = ${workerId}, last_heartbeat_at = NOW(),
      attempts = job.attempts + 1, started_at = COALESCE(job.started_at, NOW()), finished_at = NULL
    FROM candidates WHERE job.id = candidates.id
    RETURNING job.*
  `;
}

function retryDelaySeconds(attempts) {
  return Math.min(900, 15 * (2 ** Math.max(0, Number(attempts || 1) - 1)));
}

// Large boards need time to load their saved snapshot and destination schema
// before the first item can advance. Two bounded slices still fit the route's
// five-minute execution limit.
export async function runWorkFlowImportWorker({ limit = 1, workerId = `import-${randomUUID()}`, importJobId = null, organizationId = null, timeBudgetMs = 60000, historyTimeBudgetMs = 30000 } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  if (!importJobId) await dispatchMondayWebhookEvents({ organizationId });
  const jobs = await claimMondayImportJobs(limit, workerId, importJobId, organizationId);
  const summary = { claimed: jobs.length, completed: 0, continued: 0, retried: 0, failed: 0, canceled: 0 };
  for (const job of jobs) {
    const mapping = job.mapping_json || {};
    const options = job.options_json || {};
    const context = { organizationId: job.organization_id, workspaceId: options.workspaceId || null, principalId: job.requested_by_principal_id, sourceUserId: options.domainActor?.user?.id || null };
    try {
      const canceled = await sql`SELECT cancel_requested_at FROM work_flow.import_jobs WHERE id = ${job.id} AND lease_owner = ${workerId} LIMIT 1`;
      if (canceled[0]?.cancel_requested_at) {
        await sql`UPDATE work_flow.import_jobs SET status = 'canceled', finished_at = NOW(), leased_at = NULL, lease_owner = NULL WHERE id = ${job.id} AND lease_owner = ${workerId}`;
        summary.canceled += 1;
        continue;
      }
      if (options.webhookTriggered && options.targetedEdits?.length && job.source_kind === "monday") {
        const { applyMondayWebhookEdits } = await import("./monday-webhook-edits");
        if (await withWorkFlowRequestMemo(() => applyMondayWebhookEdits({ job, context, workerId }))) {
          summary.completed++;
          continue;
        }
      }
      const result = await withWorkFlowRequestMemo(() => job.source_kind === "monday_history"
        ? runMondayHistoryBackfill({ job, workerId, context, timeBudgetMs: historyTimeBudgetMs })
        : importMondayBoardToWorkFlow({
        context, timeBudgetMs, importJobId: job.id, workerId, boardId: options.sourceBoardId,
        connectionMappings: mapping.connectionMappings || {}, automationMappings: mapping.automationMappings || {}, identityMappings: mapping.identityMappings || {},
        archivedPolicy: options.archivedPolicy || "exclude", archivedItemIds: options.archivedItemIds || [],
        migrationMode: options.migrationMode || "initial", cutoverAcknowledged: Boolean(options.cutoverAcknowledged), missingItemPolicy: options.missingItemPolicy || "preserve",
        idempotencyKey: options.idempotencyKey, domainActor: options.domainActor || {}, includeHistory: options.includeHistory !== false,
      }));
      if (result?.pending) {
        // A successful slice restores the retry attempt and makes the saved
        // continuation immediately claimable.
        await sql`UPDATE work_flow.import_jobs SET status = 'queued', available_at = NOW(), attempts = GREATEST(0, attempts - 1), error_json = NULL, leased_at = NULL, lease_owner = NULL, last_heartbeat_at = NOW() WHERE id = ${job.id} AND lease_owner = ${workerId}`;
        summary.continued += 1;
        continue;
      }
      if (job.source_kind !== "monday_history" && options.includeHistory === false) await enqueueMondayHistoryBackfill({ ...job, board_id: result.board?.id || job.board_id });
      summary.completed += 1;
    } catch (error) {
      const attempts = Number(job.attempts || 1);
      if (error?.code === "IMPORT_CANCELED") {
        await sql`UPDATE work_flow.import_jobs SET status = 'canceled', error_json = NULL, finished_at = NOW(), leased_at = NULL, lease_owner = NULL, last_heartbeat_at = NOW() WHERE id = ${job.id} AND lease_owner = ${workerId}`;
        summary.canceled += 1;
        continue;
      }
      const retryable = error?.retryable !== false && !["VALIDATION_FAILED", "MONDAY_MAPPING_REQUIRED", "MONDAY_IDENTITY_MAPPING_REQUIRED", "MONDAY_CONNECTION_MATCH_REQUIRED", "ACCESS_DENIED", "AUTHENTICATION_REQUIRED", "DELTA_SCHEMA_REVIEW_REQUIRED", "DELTA_BASELINE_REQUIRED", "CUTOVER_CONFIRMATION_REQUIRED"].includes(error?.code);
      const willRetry = retryable && attempts < MAX_ATTEMPTS;
      const failure = { code: error?.code || "IMPORT_FAILED", message: error?.message || "Monday import failed.", retryable: willRetry, attempt: attempts };
      if (willRetry) {
        const delay = Math.max(retryDelaySeconds(attempts), Math.min(86400, Math.max(0, Number(error?.retryAfterSeconds) || 0)));
        await sql`UPDATE work_flow.import_jobs SET status = 'retrying', error_json = ${JSON.stringify(failure)}::jsonb, available_at = NOW() + (${delay} * INTERVAL '1 second'), leased_at = NULL, lease_owner = NULL, last_heartbeat_at = NOW() WHERE id = ${job.id} AND lease_owner = ${workerId}`;
        await wakeWorkFlowImports(Math.ceil(delay));
        summary.retried += 1;
      } else {
        await sql`UPDATE work_flow.import_jobs SET status = 'failed', error_json = ${JSON.stringify(failure)}::jsonb, finished_at = NOW(), leased_at = NULL, lease_owner = NULL, last_heartbeat_at = NOW() WHERE id = ${job.id} AND lease_owner = ${workerId}`;
        summary.failed += 1;
      }
    }
  }
  // A processed batch may free a board with waiting webhook receipts, create
  // history work, or leave additional ready jobs after the claim limit.
  if (summary.claimed) await wakeWorkFlowImports();
  return summary;
}
