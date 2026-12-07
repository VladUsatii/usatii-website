import "server-only";
import { fetchMondayBoardSchemaForWorkFlow, fetchMondayWorkFlowCensusPage, fetchMondayWorkFlowItemBatch, mergeMondayWorkFlowColumns } from "@/lib/monday-inventory";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { workFlowId } from "@/lib/workflow-platform/ids";
import { putWorkFlowImportCheckpoint } from "@/lib/workflow-platform/migration-store";

// Large Installs payloads (files, updates, and nested subitems) exceed Monday's
// request timeout at 20 roots. Keep each read small and checkpoint every five.
const HYDRATION_BATCH_SIZE = 5;

export function mondayRevisionTree(item) {
  const rows = [];
  const visit = value => { const revision = Date.parse(value.updated_at); if (!value.id || !Number.isFinite(revision)) return false; rows.push([String(value.id), revision]); return (value.subitems || []).every(visit); };
  return visit(item) ? JSON.stringify(rows) : null;
}

async function reuseVerifiedMondaySnapshot({sql, context, importJobId, boardId, state}) {
  if (!state.revisions || state.complete || state.hydrated) return;
  const [baseline] = await sql`SELECT previous.id, current_job.options_json->'webhookItemIds' AS webhook_item_ids, checkpoint.cursor_json->'source'->'subitemBoards' AS subitem_boards, COALESCE(previous.result_json->>'sourceFullDiscoveryAt', to_timestamp((checkpoint.cursor_json->>'censusStartedAt')::double precision / 1000)::text, previous.finished_at::text) AS full_discovery_at
    FROM work_flow.import_jobs current_job JOIN work_flow.import_jobs previous ON previous.organization_id = current_job.organization_id AND previous.board_id = current_job.board_id
    JOIN work_flow.import_checkpoints checkpoint ON checkpoint.import_job_id = previous.id AND checkpoint.phase = 'discovery' AND checkpoint.status = 'completed'
    WHERE current_job.id = ${importJobId} AND current_job.organization_id = ${context.organizationId}
      AND current_job.options_json->>'migrationMode' = 'delta' AND current_job.options_json->>'includeHistory' = 'false'
      AND COALESCE(current_job.options_json->>'forceFullDiscovery','false') <> 'true'
      AND previous.id <> current_job.id AND previous.source_kind = 'monday' AND previous.status = 'completed'
      AND previous.options_json->>'sourceBoardId' = ${String(boardId)} AND COALESCE((previous.result_json->>'sourceFullDiscoveryAt')::timestamptz, to_timestamp((checkpoint.cursor_json->>'censusStartedAt')::double precision / 1000), previous.finished_at) > NOW() - INTERVAL '24 hours'
    ORDER BY previous.finished_at DESC LIMIT 1`;
  if (!baseline) return;
  const records = await sql`SELECT source_record_key, source_payload_json FROM work_flow.import_records WHERE import_job_id = ${baseline.id} AND organization_id = ${context.organizationId} AND source_record_key = ANY(${state.ids}::text[])`;
  const forced = new Set((baseline.webhook_item_ids || []).map(String));
  const touched = item => forced.has(String(item.id)) || (item.subitems || []).some(touched);
  const reused = records.filter(record => !touched(record.source_payload_json || {}) && String(record.source_payload_json?.id) === record.source_record_key && state.revisions[record.source_record_key] && state.revisions[record.source_record_key] === mondayRevisionTree(record.source_payload_json)).map(record => record.source_record_key);
  if (!reused.length) return;
  await sql`INSERT INTO work_flow.import_records(id,organization_id,import_job_id,source_record_key,source_payload_json,status)
    SELECT gen_random_uuid(), organization_id, ${importJobId}::uuid, source_record_key, source_payload_json, 'staged'
    FROM work_flow.import_records WHERE import_job_id = ${baseline.id} AND organization_id = ${context.organizationId} AND source_record_key = ANY(${reused}::text[])
    ON CONFLICT(import_job_id,source_record_key) DO NOTHING`;
  state.reusedIds = reused;
  state.source.sourceFullDiscoveryAt = new Date(baseline.full_discovery_at).toISOString();
  state.source.subitemBoards = [...new Map([...(baseline.subitem_boards || []), ...(state.source.subitemBoards || [])].map(board=>[board.id,board])).values()];
}

// Each invocation advances a bounded amount of work. Source payloads live in
// import_records, so retries never replace the snapshot with a different read.
export async function discoverMondayImportSlice({ context, importJobId, boardId, archivedItemIds = [], deadline = Date.now() + 90000, heartbeat = async () => {} } = {}) {
  const sql = getWorkFlowSql();
  const [saved] = await sql`SELECT cursor_json, status FROM work_flow.import_checkpoints WHERE organization_id = ${context.organizationId} AND import_job_id = ${importJobId} AND phase = 'discovery' LIMIT 1`;
  let state = saved?.cursor_json;
  if (!state?.source) state = { source: await fetchMondayBoardSchemaForWorkFlow({ boardId }), ids: [], cursor: null, censusComplete: false, censusStartedAt: Date.now(), seenCursors: [], hydrated: 0 };
  // Monday cursors expire one hour after the initial request. Restart only an
  // unfinished census; no destination writes occur before discovery completes.
  if (!state.censusComplete && Date.now() - state.censusStartedAt >= 55 * 60000) state = { ...state, ids: [], cursor: null, censusStartedAt: Date.now(), seenCursors: [], expectedCount: 0 };
  const save = () => putWorkFlowImportCheckpoint({ context, importJobId, phase: "discovery", status: state.complete ? "completed" : "running", cursor: state, counters: { discovered: state.ids.length, hydrated: state.hydrated + (state.reusedIds?.length || 0), reused: state.reusedIds?.length || 0, expected: state.expectedCount, censusComplete: state.censusComplete } });
  for (let page = 0; !state.censusComplete && page < 5 && Date.now() < deadline; page += 1) {
    await heartbeat();
    if (state.cursor && state.seenCursors.includes(state.cursor)) throw Object.assign(new Error("Monday repeated an item cursor."), { code: "MONDAY_ITEM_PAGINATION_LOOP" });
    const result = await fetchMondayWorkFlowCensusPage({ boardId, cursor: state.cursor });
    if (state.cursor) state.seenCursors.push(state.cursor);
    else state.expectedCount = result.expectedCount;
    state.ids = [...new Set([...state.ids, ...result.ids])];
    if (result.revisions) state.revisions = {...state.revisions, ...Object.fromEntries(result.revisions.map(item=>[String(item.id),mondayRevisionTree(item)]))};
    state.cursor = result.cursor;
    state.censusComplete = !result.cursor;
    if (state.censusComplete && state.ids.length < state.expectedCount) throw Object.assign(new Error(`Monday reported ${state.expectedCount} items but returned ${state.ids.length}. Retry the sync.`), { code: "MONDAY_INCOMPLETE_READ" });
    await save();
  }
  if (!state.censusComplete) return { pending: true };
  const requestedArchivedIds = [...new Set(archivedItemIds.map(String))];
  const ids = [...new Set([...state.ids, ...requestedArchivedIds])];
  if (!state.reusePlanned && !state.complete) {
    await reuseVerifiedMondaySnapshot({sql, context, importJobId, boardId, state});
    state.reusePlanned = true;
    await save();
  }
  const reusedIds = new Set(state.reusedIds || []);
  const hydrationIds = ids.filter(id=>!reusedIds.has(id));
  // Three small reads in flight keep large boards within the sync interval
  // without returning to the provider's timeout-prone large projections.
  // Use the slice's actual time budget. A fixed four-round ceiling left large
  // recovery boards waiting for hundreds of cron ticks despite spare time.
  for (; state.hydrated < hydrationIds.length && Date.now() < deadline;) {
    await heartbeat();
    const batches = [];
    for (let offset = state.hydrated; offset < Math.min(hydrationIds.length, state.hydrated + HYDRATION_BATCH_SIZE * 3); offset += HYDRATION_BATCH_SIZE) batches.push(hydrationIds.slice(offset, offset + HYDRATION_BATCH_SIZE));
    const outcomes = await Promise.allSettled(batches.map(itemIds => fetchMondayWorkFlowItemBatch({ boardId, itemIds })));
    let contiguous = true;
    for (let index = 0; index < outcomes.length; index += 1) {
      const outcome = outcomes[index];
      if (outcome.status === "rejected") { contiguous = false; continue; }
      const result = outcome.value;
      await sql.transaction(result.items.map((item) => sql`INSERT INTO work_flow.import_records (id, organization_id, import_job_id, source_record_key, source_payload_json, status) VALUES (${workFlowId()}, ${context.organizationId}, ${importJobId}, ${String(item.id)}, ${JSON.stringify(item)}::jsonb, 'staged') ON CONFLICT (import_job_id, source_record_key) DO NOTHING`));
      state.source.subitemBoards = [...new Map([...state.source.subitemBoards, ...result.subitemBoards].map((board) => [board.id, board])).values()];
      // Later successful reads are durable, but never advance past a failed
      // batch. A retry must fill that gap before discovery can complete.
      if (contiguous) state.hydrated += batches[index].length;
      await save();
    }
    const failure = outcomes.find(outcome => outcome.status === "rejected");
    if (failure) throw failure.reason;
  }
  if (state.hydrated < hydrationIds.length) return { pending: true };
  const records = await sql`SELECT source_record_key, source_payload_json FROM work_flow.import_records WHERE organization_id = ${context.organizationId} AND import_job_id = ${importJobId} AND source_record_key = ANY(${ids}::text[])`;
  const byId = new Map(records.map((record) => [record.source_record_key, record.source_payload_json]));
  if (ids.some((id) => !byId.has(id))) throw Object.assign(new Error("The saved Monday snapshot is incomplete."), { code: "MONDAY_INCOMPLETE_READ" });
  state.source.sourceFullDiscoveryAt ||= new Date(state.censusStartedAt || Date.now()).toISOString();
  const source = { ...state.source, items: ids.map((id) => byId.get(id)) };
  source.columns = mergeMondayWorkFlowColumns(source.parentColumns, source.subitemBoards);
  source.archiveDiscovery = { ...source.archiveDiscovery, requestedItemIds: requestedArchivedIds, recoveredItemIds: source.items.filter((item) => item.state === "archived").map((item) => String(item.id)) };
  if (!state.complete) { state.complete = true; await save(); }
  return { pending: false, source };
}
