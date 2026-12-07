import { withMondayImportAuthority } from "@/lib/workflow-platform/monday-authority";
import 'server-only';
import { randomUUID } from 'node:crypto';
import { getWorkFlowSql } from '@/lib/workflow-platform/db';
import { getWorkFlowBoard, assertWorkFlowBoardPermission } from '@/lib/workflow-platform/store';
import { discoverMondayImportSlice } from '@/lib/workflow-platform/monday-discovery-store';
import { importMondayAssets, importUpdates, mondayStableItemSnapshot, planMondayItemAssets } from '@/lib/workflow-platform/monday-import-store';
import { workFlowMigrationContentHash } from '@/lib/workflow-platform/migration-store';
import { fetchMondayAssetsByIds } from '@/lib/monday-inventory';

// Keep the current board refresh independent of a potentially very large file
// and discussion archive. One resumable history job follows the latest snapshot.
export async function enqueueMondayHistoryBackfill(job) {
  const sql = getWorkFlowSql();
  const options = { sourceBoardId: job.options_json.sourceBoardId, sourceImportJobId: job.id, syncPriority: 'history', workspaceId: job.options_json.workspaceId };
  const results = await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`monday-history:${job.organization_id}:${job.board_id}`}, 0))`,
    sql`UPDATE work_flow.import_jobs SET options_json = options_json || ${JSON.stringify(options)}::jsonb WHERE organization_id = ${job.organization_id} AND board_id = ${job.board_id} AND source_kind = 'monday_history' AND status IN ('queued','running','retrying') RETURNING id`,
    sql`INSERT INTO work_flow.import_jobs(id, organization_id, board_id, source_kind, requested_by_principal_id, status, mapping_json, options_json, available_at)
      SELECT ${randomUUID()}, ${job.organization_id}, ${job.board_id}, 'monday_history', ${job.requested_by_principal_id}, 'queued', ${JSON.stringify(job.mapping_json || {})}::jsonb, ${JSON.stringify(options)}::jsonb, NOW()
      WHERE NOT EXISTS (SELECT 1 FROM work_flow.import_jobs WHERE organization_id = ${job.organization_id} AND board_id = ${job.board_id} AND source_kind = 'monday_history' AND status IN ('queued','running','retrying')) RETURNING id`,
  ]);
  return results[1][0]?.id || results[2][0]?.id;
}

export function runMondayHistoryBackfill(options) {
  return withMondayImportAuthority(options.context.organizationId, options.job.options_json.sourceBoardId, () => backfillHistory(options));
}

async function backfillHistory({ job, workerId, context, timeBudgetMs = 60000 }) {
  const sql = getWorkFlowSql();
  const deadline = Date.now() + timeBudgetMs;
  const sourceJobId = job.options_json.sourceImportJobId;
  const [sourceJob] = await sql`SELECT id, board_id, status FROM work_flow.import_jobs WHERE id = ${sourceJobId} AND organization_id = ${context.organizationId} AND board_id = ${job.board_id} AND status = 'completed' AND source_kind = 'monday'`;
  if (!sourceJob) throw Object.assign(new Error('The completed source snapshot for history is unavailable.'), { code: 'MONDAY_HISTORY_SOURCE_REQUIRED', retryable: false });
  await assertWorkFlowBoardPermission({ ...context, boardId: job.board_id, permission: 'item.update' });
  const heartbeat = async () => {
    const rows = await sql`UPDATE work_flow.import_jobs SET leased_at = NOW(), last_heartbeat_at = NOW() WHERE id = ${job.id} AND lease_owner = ${workerId} AND cancel_requested_at IS NULL RETURNING id`;
    if (!rows[0]) throw Object.assign(new Error('History import canceled or its lease was lost.'), { code: 'IMPORT_CANCELED', retryable: false });
  };
  // Inherit completed item fingerprints once. Progress survives across snapshots,
  // while a changed hash still restarts only that item's history.
  if (!job.options_json.historyBaselineSeeded) await sql.transaction([
    sql`SELECT id FROM work_flow.import_jobs WHERE id=${job.id} AND lease_owner=${workerId} FOR UPDATE`,
    sql`INSERT INTO work_flow.import_records(id,organization_id,import_job_id,source_record_key,source_payload_json,destination_item_id,status)
      SELECT gen_random_uuid(),j.organization_id,j.id,r.source_record_key,r.source_payload_json,r.destination_item_id,'completed'
      FROM work_flow.import_jobs j JOIN LATERAL(SELECT id FROM work_flow.import_jobs previous
        WHERE previous.organization_id=j.organization_id AND previous.board_id=j.board_id AND previous.source_kind='monday_history' AND previous.status='completed'
        ORDER BY previous.finished_at DESC LIMIT 1) previous ON TRUE
      JOIN work_flow.import_records r ON r.import_job_id=previous.id AND r.status='completed'
      WHERE j.id=${job.id} AND j.lease_owner=${workerId} AND COALESCE(j.options_json->>'historyBaselineSeeded','false')<>'true'
      ON CONFLICT(import_job_id,source_record_key) DO NOTHING`,
    sql`UPDATE work_flow.import_jobs SET options_json=options_json||'{"historyBaselineSeeded":true}'::jsonb WHERE id=${job.id} AND lease_owner=${workerId}`,
  ]);
  const discovery = await discoverMondayImportSlice({ context, importJobId: sourceJobId, boardId: job.options_json.sourceBoardId, deadline, heartbeat });
  if (discovery.pending) throw Object.assign(new Error('The completed source snapshot is incomplete.'), { code: 'MONDAY_INCOMPLETE_READ' });
  const source = discovery.source;
  const targetBoard = await getWorkFlowBoard({ ...context, boardId: job.board_id, includeItems: false });
  const sourceScope = `board:${source.id}`;
  const analysis = { columns: source.columns.map(column => ({ columnId: String(column.id), mondayType: column.type })) };
  const fileIds = new Set(analysis.columns.filter(column => ['file','files'].includes(column.mondayType)).map(column => column.columnId));
  const flatten = items => items.flatMap(item => [item, ...flatten(item.subitems || [])]);
  const items = flatten(source.items);
  const identities = await sql`SELECT source_id, destination_id FROM work_flow.migration_identity_map WHERE organization_id = ${context.organizationId} AND source_system = 'monday' AND source_scope = ${sourceScope} AND source_kind IN ('item','subitem') AND state = 'active'`;
  const destinations = new Map(identities.map(identity => [identity.source_id, identity.destination_id]));
  const saved = await sql`SELECT source_record_key, source_payload_json, destination_item_id, status FROM work_flow.import_records WHERE import_job_id = ${job.id} AND organization_id = ${context.organizationId}`;
  const records = new Map(saved.map(record => [record.source_record_key, record]));
  let completed = 0;
  for (const item of items) {
    const assets = planMondayItemAssets(item, analysis);
    const updates = (item.updates || []).filter(update => String(update.text_body || update.body || '').trim());
    if (!assets.length && !updates.length) { completed++; continue; }
    const key = String(item.id);
    const hash = workFlowMigrationContentHash(mondayStableItemSnapshot({ assets: item.assets || [], updates: item.updates || [], files: (item.column_values || []).filter(value => fileIds.has(String(value.id))) }));
    const prior = records.get(key);
    if (prior?.status === 'completed' && prior.destination_item_id === destinations.get(key) && prior.source_payload_json?.hash === hash) { completed++; continue; }
    if (Date.now() >= deadline) return { pending: true };
    await heartbeat();
    const targetId = destinations.get(key);
    if (!targetId) throw Object.assign(new Error('A current destination record for history is missing.'), { code: 'MONDAY_INCOMPLETE_READ' });
    let progress = prior?.destination_item_id === targetId && prior?.source_payload_json?.hash === hash ? prior.source_payload_json : { hash, assetOffset: 0, updateOffset: 0 };
    const save = async (patch, status = 'running') => {
      progress = { ...progress, ...patch };
      await sql`INSERT INTO work_flow.import_records(id, organization_id, import_job_id, source_record_key, source_payload_json, destination_item_id, status)
        VALUES(${randomUUID()}, ${context.organizationId}, ${job.id}, ${key}, ${JSON.stringify(progress)}::jsonb, ${targetId}, ${status})
        ON CONFLICT(import_job_id, source_record_key) DO UPDATE SET source_payload_json = EXCLUDED.source_payload_json, destination_item_id = EXCLUDED.destination_item_id, status = EXCLUDED.status, error_json = NULL`;
    };
    if (progress.assetOffset < assets.length) {
      // Monday download signatures expire. Refresh the remaining real asset IDs
      // immediately before copying, rather than replaying expired snapshot URLs.
      const ids = assets.slice(progress.assetOffset).map(asset => asset.sourceId).filter(id => /^\d+$/.test(id));
      const refreshed = ids.length ? await fetchMondayAssetsByIds(ids) : [];
      const refreshedAssets = new Map(refreshed.map(asset => [String(asset.id), { publicUrl: asset.public_url, name: asset.name, sizeBytes: asset.file_size, fileExtension: asset.file_extension }]));
      const result = await importMondayAssets({ context, importJobId: job.id, sourceScope, targetItemId: targetId, targetBoard, sourceItem: item, analysis, refreshedAssets, startOffset: progress.assetOffset, deadline, assetTimeoutMs: 45000, heartbeat, onProgress: assetOffset => save({ assetOffset }) });
      if (result.pending) return { pending: true };
    }
    const history = await importUpdates({ context, importJobId: job.id, sourceScope, targetId, itemName: item.name, updates: item.updates, startOffset: progress.updateOffset, deadline, onProgress: updateOffset => { progress={...progress,updateOffset}; if(updateOffset % 20 === 0 || updateOffset === updates.length) return save({updateOffset}); } });
    if (history.pending) return { pending: true };
    await save({}, 'completed');
    completed++;
  }
  // A current-data refresh may replace the source while this slice is running.
  // Never report completion until that newer snapshot has also been processed.
  const done = await sql`UPDATE work_flow.import_jobs SET status = 'completed', result_json = ${JSON.stringify({ sourceImportJobId: sourceJobId, items: completed, historyIncluded: true })}::jsonb, finished_at = NOW(), error_json = NULL, leased_at = NULL, lease_owner = NULL WHERE id = ${job.id} AND lease_owner = ${workerId} AND options_json->>'sourceImportJobId' = ${sourceJobId} RETURNING id`;
  return done.length ? { completed: true } : { pending: true };
}
