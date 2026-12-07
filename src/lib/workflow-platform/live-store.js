import 'server-only';
import { getWorkFlowSql } from '@/lib/workflow-platform/db';
import { assertWorkFlowBoardPermission } from '@/lib/workflow-platform/store';

export async function getWorkFlowLiveState({ context, boardId }) {
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: 'item.read' });
  const [row] = await getWorkFlowSql()`
    SELECT board.revision::text, board.updated_at,
      (SELECT MAX(item.updated_at) FROM work_flow.items item WHERE item.organization_id=board.organization_id AND item.board_id=board.id) AS item_at,
      (SELECT MAX(update_record.updated_at) FROM work_flow.updates update_record
       JOIN work_flow.threads thread ON thread.id = update_record.thread_id
       WHERE thread.organization_id = board.organization_id AND thread.board_id = board.id) AS discussion_at,
      (SELECT jsonb_build_object('status', job.status, 'checkedAt', job.created_at, 'finishedAt', job.finished_at,
         'error', job.error_json->>'message', 'sourceBoardId', job.options_json->>'sourceBoardId', 'kind', job.source_kind)
       FROM work_flow.import_jobs job WHERE job.organization_id = board.organization_id AND job.board_id = board.id
         AND job.source_kind IN ('monday', 'monday_check')
       -- A completed long import supersedes checks created while it was running.
       ORDER BY GREATEST(job.created_at, job.finished_at, job.last_heartbeat_at) DESC LIMIT 1) AS monday,
      (SELECT job.result_json->'unresolved'->'formulas' FROM work_flow.import_jobs job
       WHERE job.organization_id = board.organization_id AND job.board_id = board.id AND job.source_kind = 'monday' AND job.status = 'completed'
       ORDER BY job.finished_at DESC LIMIT 1) AS unverified_formulas,
      (SELECT job.result_json->'unresolved'->'boardLinks' FROM work_flow.import_jobs job
       WHERE job.organization_id = board.organization_id AND job.board_id = board.id AND job.source_kind = 'monday' AND job.status = 'completed'
       ORDER BY job.finished_at DESC LIMIT 1) AS unverified_links,
      (SELECT jsonb_build_object('status', history.status, 'error', history.error_json->>'message')
       FROM work_flow.import_jobs history WHERE history.organization_id = board.organization_id AND history.board_id = board.id
         AND history.source_kind = 'monday_history' ORDER BY history.created_at DESC LIMIT 1) AS monday_history
    FROM work_flow.boards board WHERE board.id = ${boardId} AND board.organization_id = ${context.organizationId} AND board.state <> 'trashed'
  `;
  if (!row) throw Object.assign(new Error('Board not found.'), { code: 'NOT_FOUND', status: 404 });
  return { revision: row.revision, stamp: `${row.revision}:${row.item_at || ''}:${row.discussion_at || ''}`, checkedAt: new Date().toISOString(), monday: row.monday || null, mondayHistory: row.monday_history || null, unverifiedFormulas: Number(row.unverified_formulas || 0), unverifiedLinks: Number(row.unverified_links || 0) };
}
