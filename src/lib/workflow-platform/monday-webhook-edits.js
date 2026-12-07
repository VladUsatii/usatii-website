import "server-only";
import { executeMondayQuery } from "@/lib/monday-inventory";
import { getWorkFlowSql } from "./db";
import { getWorkFlowBoard, updateWorkFlowItem } from "./store";
import { convertMondayValue, resolveMondayChoiceValue } from "./monday-import-store";
import { withMondayImportAuthority } from "./monday-authority";
import { sameMondayValue } from "./monday-conflicts";

const supported = new Set(["text", "long_text", "email", "numbers", "date", "checkbox", "status", "color", "dropdown"]);

// Only confirmed edits of existing parent rows qualify. Structure, attachments,
// unknown subscriptions and choice-schema changes use the full reconciler.
export async function applyMondayWebhookEdits({ job, context, workerId }) {
  const sourceBoardId = job.options_json.sourceBoardId;
  const edits = job.options_json.targetedEdits;
  const ids = [...new Set(edits.map(edit => edit.item))];
  if (ids.length > 25) return false;
  const sql = getWorkFlowSql();
  const scope = `board:${sourceBoardId}`;
  const columnIds = [...new Set(edits.map(edit => edit.column).filter(Boolean))];
  const board = await getWorkFlowBoard({ ...context, boardId: job.board_id, includeItems: false });
  if (!board) return false;
  const columns = new Map(board.columns.filter(c => c.settings?.sourceLevel !== "subitem").map(c => [c.settings?.sourceColumnId, c]));
  if (columnIds.some(id => !supported.has(columns.get(id)?.settings?.sourceColumnType) || columns.get(id)?.readOnly || ["deny","redact"].includes(columns.get(id)?.access?.readEffect))) return false;
  const mapped = await sql`SELECT m.source_id, i.id, i.revision, i.name, m.metadata_json->'mondaySource' AS snapshot
    FROM work_flow.migration_identity_map m JOIN work_flow.items i ON m.destination_id = i.id::text AND i.organization_id = m.organization_id
    WHERE m.organization_id = ${context.organizationId} AND m.source_scope = ${scope} AND m.source_system='monday'
      AND m.source_kind='item' AND m.state='active' AND i.board_id=${job.board_id} AND i.state='active' AND i.parent_item_id IS NULL
      AND m.source_id = ANY(${ids}::text[])`;
  if (mapped.length !== ids.length || mapped.some(row => !row.snapshot)) return false;
  const selection = columnIds.length ? "column_values(ids:$columns){id type text value}" : "";
  const declaration = columnIds.length ? ",$columns:[String!]!" : "";
  const data = await executeMondayQuery(`query MirrorEdits($ids:[ID!]!${declaration}) { items(ids:$ids,limit:100) {id name state board{id} ${selection}} }`, { ids, ...(columnIds.length ? { columns: columnIds } : {}) });
  const source = new Map((data.items || []).map(item => [String(item.id), item]));
  const changes = [];
  for (const row of mapped) {
    const item = source.get(row.source_id);
    if (!item || item.state !== "active" || String(item.board?.id) !== String(sourceBoardId)) return false;
    const values = {};
    for (const id of new Set(edits.filter(edit => edit.item === row.source_id && edit.column).map(edit => edit.column))) {
      const column = columns.get(id);
      const cell = item.column_values.find(value => value.id === id);
      if (!cell || cell.type !== column.settings.sourceColumnType) return false;
      const definition = { mondayType: cell.type };
      const value = resolveMondayChoiceValue(definition, column, cell, convertMondayValue(definition, cell));
      if (["status", "multi_select"].includes(column.type) && value != null &&
          ![value].flat().every(choice => column.settings.options?.some(option => String(option.id) === String(choice)))) return false;
      values[column.id] = value;
    }
    changes.push({ row, name: item.name, values });
  }
  return withMondayImportAuthority(context.organizationId, sourceBoardId, async () => {
    let written = 0;
    for (const { row, name, values } of changes) {
      // Read the actual cells as well as the source baseline to repair old local overrides.
      const existing = Object.keys(values).length ? await sql`SELECT column_id, structured_value_json FROM work_flow.cell_values
        WHERE organization_id=${context.organizationId} AND item_id=${row.id} AND column_id=ANY(${Object.keys(values)}::uuid[])` : [];
      const current = Object.fromEntries(existing.map(c => [c.column_id,c.structured_value_json]));
      if (row.name === name && row.snapshot.name === name && Object.entries(values).every(([id,v]) => sameMondayValue(v,current[id]) && sameMondayValue(v,row.snapshot.values?.[id]))) continue;
      await updateWorkFlowItem({ context, boardId: job.board_id, itemId: row.id, expectedRevision: String(row.revision),
        input: { name, values }, domainActor: job.options_json.domainActor,
        additionalQueries: [
          sql`SELECT 1 / CASE WHEN EXISTS(SELECT 1 FROM work_flow.import_jobs WHERE id=${job.id} AND lease_owner=${workerId} AND cancel_requested_at IS NULL FOR UPDATE) THEN 1 ELSE 0 END`,
          sql`UPDATE work_flow.migration_identity_map SET content_hash=NULL,
            metadata_json=jsonb_set(metadata_json,'{mondaySource}',${JSON.stringify({ ...row.snapshot, name, values: { ...row.snapshot.values, ...values } })}::jsonb)
            WHERE organization_id=${context.organizationId} AND source_system='monday' AND source_scope=${scope} AND source_kind='item' AND source_id=${row.source_id}`,
        ] });
      written += 1;
    }
    // A partial edit never becomes a baseline for census, archival or history.
    const completed = await sql`UPDATE work_flow.import_jobs SET source_kind='monday_edit',result_json=${JSON.stringify({ parentsRead: ids.length, rowsWritten: written, providerReads: 1 })}::jsonb,status='completed',finished_at=NOW(),
      lease_owner=NULL,leased_at=NULL,last_heartbeat_at=NOW() WHERE id=${job.id} AND lease_owner=${workerId} AND cancel_requested_at IS NULL RETURNING id`;
    if (!completed.length) throw Object.assign(new Error("The Monday edit lost its lease."), { code: "IMPORT_CANCELED" });
    return true;
  });
}
