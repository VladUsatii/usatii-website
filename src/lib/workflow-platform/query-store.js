import { mondayViewQuery } from "./monday-view-query";
import { mondayItemConflicts } from "@/lib/workflow-platform/monday-conflicts";
import "server-only";
import { defaultWorkFlowSort } from "@/lib/workflow-platform/default-sort";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { hydrateWorkFlowBoardDomainProjections } from "@/lib/workflow-platform/domain-projection";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { assertWorkFlowBoardPermission, getWorkFlowBoard } from "@/lib/workflow-platform/store";
import { sortWorkFlowItems, validateWorkFlowQuery, workFlowItemMatchesQuery } from "@/lib/workflow-platform/query";
import { redactWorkFlowValue } from "@/lib/workflow-platform/field-policy";

const SYNCHRONOUS_QUERY_LIMIT = 10000;

function cursorParts(cursor) {
  if (!cursor) return null;
  const separator = cursor.lastIndexOf(":");
  const rank = cursor.slice(0, separator);
  const id = cursor.slice(separator + 1);
  if (separator < 1 || !/^(?:[0-9a-z]{12}|[0-9a-z]{20})$/.test(rank) || !/^[0-9a-f-]{36}$/i.test(id)) throw Object.assign(new Error("Invalid query cursor."), { code: "VALIDATION_FAILED", status: 400 });
  return { rank, id };
}

function mapItem(row) {
  return { id: row.id, boardId: row.board_id, groupId: row.group_id, parentItemId: row.parent_item_id, schemaVersionId: row.schema_version_id, name: row.name, rank: row.rank, depth: Number(row.depth), childCount: Number(row.child_count || 0), state: row.state, revision: String(row.revision), values: row.values || {}, createdAt: row.created_at, updatedAt: row.updated_at || row.created_at, updatedBy: row.updated_by_principal_id ? { id: row.updated_by_principal_id, label: row.updater_name || "Team member" } : null };
}

export async function resolveWorkFlowQuery({ context, boardId, viewVersionId, query } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "item.read" });
  const board = await getWorkFlowBoard({ organizationId: context.organizationId, principalId: context.principalId, boardId, includeItems: false });
  let source = query;
  let mondayView = false;
  if (viewVersionId) {
    const sql = getWorkFlowSql();
    const versions = await sql`SELECT version.query_json, version.presentation_json, (SELECT m.source_scope FROM work_flow.migration_identity_map m WHERE m.organization_id=view_record.organization_id AND m.source_system='monday' AND m.source_kind='view' AND m.destination_kind='view' AND m.destination_id=view_record.id::text AND m.state='active' LIMIT 1) AS monday_scope FROM work_flow.view_versions version JOIN work_flow.views view_record ON view_record.id = version.view_id WHERE version.id = ${viewVersionId} AND view_record.board_id = ${boardId} AND view_record.organization_id = ${context.organizationId} AND version.status = 'published' AND (view_record.scope = 'shared' OR view_record.owner_principal_id = ${context.principalId}) LIMIT 1`;
    if (!versions[0]) throw Object.assign(new Error("Published view version not found."), { code: "NOT_FOUND", status: 404 });
    const version = versions[0];
    source = version.query_json;
    const presentation = version.presentation_json;
    if (version.monday_scope && presentation?.sourceSystem === "monday" && (presentation.sourceFilter || presentation.sourceSort?.length)) {
      const identities = presentation.sourceFilter ? await sql`SELECT source_kind,source_id,destination_id FROM work_flow.migration_identity_map
        WHERE organization_id=${context.organizationId} AND source_scope=${version.monday_scope} AND source_system='monday'
          AND source_kind IN ('group','person','team') AND state='active'` : [];
      mondayView = true;
      source = mondayViewQuery(presentation, board.columns.filter(c => !["deny","redact"].includes(c.access?.readEffect)), board.groups, identities);
    }
  }
  const queryableColumns = board.columns.filter((column) => column.access?.readEffect !== "redact");
  return { board, mondayView, ...validateWorkFlowQuery(source || { version: 1, where: null, sort: [] }, { columns: queryableColumns }) };
}

async function hydrateQueryCalculations({ context, boardData }) {
  if (!boardData.columns.some(column => column.type === 'formula_result' || ['mirror', 'rollup'].includes(column.binding?.bindingKind))) return boardData;
  const [{ hydrateWorkFlowComputedRelations }, { hydrateWorkFlowFormulaValues }, { listWorkFlowBoardRelations }] = await Promise.all([import('./computed-relation-store'), import('./formula-store'), import('./relation-store')]);
  const relations = boardData.columns.some(column => ['mirror', 'rollup'].includes(column.binding?.bindingKind)) ? await listWorkFlowBoardRelations({ context, boardId: boardData.board.id, sourceItemIds: boardData.items.map(item => item.id) }) : [];
  const computed = await hydrateWorkFlowComputedRelations({ context, boardData, relations });
  return hydrateWorkFlowFormulaValues({ context, boardData: computed, requireCompleteSources: true });
}

export async function resolveMatchingItems({ context, boardId, viewVersionId, query, user, capabilities, maximum = SYNCHRONOUS_QUERY_LIMIT, topLevelOnly = false, resolvedQuery, hydrateCalculations = false } = {}) {
  const resolved = resolvedQuery || await resolveWorkFlowQuery({ context, boardId, viewVersionId, query });
  const sql = getWorkFlowSql();
  const rows = await sql`
    SELECT item.*, updater.display_name AS updater_name,
      (SELECT identity.metadata_json->'mondaySource' FROM work_flow.migration_identity_map identity
       WHERE identity.organization_id = item.organization_id AND identity.destination_id = item.id::text
         AND identity.source_system = 'monday' AND identity.destination_kind = 'item' AND identity.source_kind IN ('item', 'subitem')
         AND identity.state IN ('active', 'missing') ORDER BY identity.updated_at DESC LIMIT 1) AS monday_source,
      (SELECT COUNT(*)::integer FROM work_flow.items child WHERE child.parent_item_id = item.id AND child.state <> 'trashed') AS child_count,
      COALESCE(JSONB_OBJECT_AGG(cell.column_id::text, cell.structured_value_json) FILTER (WHERE cell.id IS NOT NULL), '{}'::jsonb) AS values
    FROM work_flow.items item LEFT JOIN work_flow.cell_values cell ON cell.item_id = item.id
    LEFT JOIN work_flow.principals updater ON updater.id = item.updated_by_principal_id AND updater.organization_id = item.organization_id
    WHERE item.organization_id = ${context.organizationId} AND item.board_id = ${boardId} AND item.state <> 'trashed'
      AND (${Boolean(resolved.board.board.sourceOrdered)} = false OR item.state = 'active')
      AND (${topLevelOnly} = false OR item.parent_item_id IS NULL)
    GROUP BY item.id, updater.id ORDER BY item.created_at DESC, item.id DESC LIMIT ${maximum + 1}
  `;
  if (rows.length > maximum) throw Object.assign(new Error(`Query exceeds the ${maximum.toLocaleString()} item synchronous limit.`), { code: "SELECTION_LIMIT", status: 413, details: { maximum, useAsyncJob: true } });
  const updateCountRows = rows.length ? await sql`
    SELECT thread.target_id, COUNT(update_record.id)::integer AS update_count
    FROM work_flow.threads thread
    JOIN work_flow.updates update_record ON update_record.thread_id = thread.id AND update_record.organization_id = thread.organization_id AND update_record.state <> 'deleted'
    WHERE thread.organization_id = ${context.organizationId} AND thread.board_id = ${boardId} AND thread.target_kind = 'item'
      AND thread.target_id = ANY(${rows.map((row) => String(row.id))}::text[]) AND thread.state <> 'archived'
    GROUP BY thread.target_id
  ` : [];
  const updateCounts = new Map(updateCountRows.map((row) => [String(row.target_id), Number(row.update_count || 0)]));
  const readableColumns = new Map(resolved.board.columns.map((column) => [column.id, column]));
  const sourcesByItem = new Map(rows.map((row) => [row.id, row.monday_source]));
  const authorizedItems = rows.map(mapItem).map((item) => {
    const values = Object.fromEntries(Object.entries(item.values || {}).flatMap(([columnId, value]) => { const column = readableColumns.get(columnId); if (!column) return []; return [[columnId, column.access?.readEffect === "redact" ? redactWorkFlowValue(value, column.access.maskKind) : value]]; }));
    for (const column of resolved.board.columns) {
      if (column.access?.readEffect === "deny") continue;
      if (column.type === "created_at") values[column.id] = item.createdAt;
      if (column.type === "updated_at") values[column.id] = item.updatedAt;
    }
    const source = sourcesByItem.get(item.id);
    const readableSource = source ? { ...source, values: Object.fromEntries(Object.entries(source.values || {}).filter(([id]) => readableColumns.has(id) && !["deny", "redact"].includes(readableColumns.get(id)?.access?.readEffect))) } : null;
    return { ...item, updateCount: updateCounts.get(String(item.id)) || 0, values, sourceConflicts: mondayItemConflicts({ ...item, values }, readableSource) };
  });
  let hydrated = await hydrateWorkFlowBoardDomainProjections({ context, boardData: { ...resolved.board, items: authorizedItems }, user, capabilities });
  if (hydrateCalculations) hydrated = await hydrateQueryCalculations({ context, boardData: hydrated });
  const matchingItems = hydrated.items.filter((item) => workFlowItemMatchesQuery(item, resolved.query.where));
  const items = resolved.query.sort.length
    ? sortWorkFlowItems(matchingItems, resolved.query.sort, resolved.mondayView ? resolved.board.columns : undefined)
    : sortWorkFlowItems(matchingItems, defaultWorkFlowSort(resolved.board.board, resolved.board.columns));
  return { ...resolved, items };
}

// Saved mirror views usually need only a few status/date fields to choose a
// page. Read those fields first and hydrate only the displayed parent rows.
async function mondayViewPage({ context, boardId, resolved, cursor, take, offset = 0, user, capabilities }) {
  const references = new Set(resolved.query.sort.map(rule => rule.fieldId));
  function collect(node) {
    if (node?.fieldId) references.add(node.fieldId);
    node?.children?.forEach(collect);
  }
  collect(resolved.query.where);
  const columns = resolved.board.columns.filter(c => references.has(c.id));
  if (columns.some(c => c.binding || c.type === "formula_result")) return null;
  const sql = getWorkFlowSql();
  const rows = await sql`SELECT i.id,i.name,i.rank,i.group_id,coalesce(jsonb_object_agg(c.column_id::text,c.structured_value_json)
    FILTER (WHERE c.column_id IS NOT NULL),'{}'::jsonb) AS values FROM work_flow.items i
    LEFT JOIN work_flow.cell_values c ON c.item_id=i.id AND c.organization_id=i.organization_id AND c.column_id=ANY(${columns.map(c => c.id)}::uuid[])
    WHERE i.board_id=${boardId} AND i.organization_id=${context.organizationId} AND i.parent_item_id IS NULL AND i.state='active'
    GROUP BY i.id`;
  const matches = rows.map(row => ({ ...row, groupId: row.group_id })).filter(item => workFlowItemMatchesQuery(item, resolved.query.where));
  const sorted = sortWorkFlowItems(matches, resolved.query.sort.length ? resolved.query.sort : [{ fieldId: "item.rank", direction: "asc" }], columns);
  const after = cursorParts(cursor);
  if (after) {
    const index = sorted.findIndex(item => item.id === after.id && item.rank === after.rank);
    if (index < 0) throw Object.assign(new Error("View changed. Reload this page."), { code: "REVISION_CONFLICT", status: 409 });
    offset = index + 1;
  }
  const selected = sorted.slice(offset, offset + take);
  const boardData = await getWorkFlowBoard({ ...context, boardId, orderedItemIds: selected.map(i => i.id), limit: take });
  const projected = await hydrateWorkFlowBoardDomainProjections({ context, boardData, user, capabilities });
  const hydrated = await hydrateQueryCalculations({ context, boardData: projected });
  const last = selected.at(-1);
  const hasNextPage = offset + take < sorted.length;
  return { items: hydrated.items, query: resolved.query, queryHash: resolved.hash,
    pageInfo: { hasNextPage, endCursor: hasNextPage && last ? `${last.rank}:${last.id}` : null },
    schemaVersion: boardData.board.activeSchemaVersionId, boardRevision: boardData.board.revision };
}

export async function executeWorkFlowQuery({ context, boardId, viewVersionId, query, cursor = "", offset: requestedOffset = 0, limit = 100, user, capabilities, topLevelOnly = false, countOnly = false } = {}) {
  const resolvedQuery = await resolveWorkFlowQuery({ context, boardId, viewVersionId, query });
  const take = Math.max(1, Math.min(500, Number(limit) || 100));
  if (!countOnly && topLevelOnly && resolvedQuery.mondayView) {
    const page = await mondayViewPage({ context, boardId, resolved: resolvedQuery, cursor, offset: requestedOffset, take, user, capabilities });
    if (page) return page;
  }
  // Ordinary board views can page in SQL; do not hydrate the entire board on every page.
  if (!countOnly && topLevelOnly && !resolvedQuery.query.where && !resolvedQuery.query.sort.length) {
    if (cursor && !/^page:\d+$/.test(cursor)) throw Object.assign(new Error("Invalid query cursor."), { code: "VALIDATION_FAILED", status: 400 });
    const offset = cursor ? Number(cursor.slice(5)) : requestedOffset;
    if (!Number.isSafeInteger(offset) || offset > 1000000) throw Object.assign(new Error("Invalid query cursor."), { code: "VALIDATION_FAILED", status: 400 });
    const boardData = await getWorkFlowBoard({ organizationId: context.organizationId, principalId: context.principalId, boardId, topLevelOnly: true, limit: take, offset });
    const projected = await hydrateWorkFlowBoardDomainProjections({ context, boardData, user, capabilities });
    const hydrated = await hydrateQueryCalculations({ context, boardData: projected });
    return { items: hydrated.items, query: resolvedQuery.query, queryHash: resolvedQuery.hash, pageInfo: { hasNextPage: boardData.hasMoreItems, endCursor: boardData.hasMoreItems ? `page:${boardData.nextOffset}` : null }, schemaVersion: boardData.board.activeSchemaVersionId, boardRevision: boardData.board.revision };
  }
  const resolved = await resolveMatchingItems({ context, boardId, viewVersionId, query, user, capabilities, topLevelOnly, resolvedQuery, hydrateCalculations: true });
  if (countOnly) {
    return {
      items: [], matchCount: resolved.items.length, query: resolved.query, queryHash: resolved.hash,
      pageInfo: { hasNextPage: false, endCursor: null },
      schemaVersion: resolved.board.board.activeSchemaVersionId, boardRevision: resolved.board.board.revision,
    };
  }
  const after = cursorParts(cursor);
  let start = requestedOffset;
  if (after) {
    const index = resolved.items.findIndex((item) => item.rank === after.rank && item.id === after.id);
    if (index < 0) throw Object.assign(new Error("The query result changed after this page was loaded. Restart pagination."), { code: "REVISION_CONFLICT", status: 409 });
    start = index + 1;
  }
  const page = resolved.items.slice(start, start + take);
  const hasNextPage = start + take < resolved.items.length;
  const last = page.at(-1);
  return { items: page, query: resolved.query, queryHash: resolved.hash, pageInfo: { hasNextPage, endCursor: hasNextPage && last ? `${last.rank}:${last.id}` : null }, schemaVersion: resolved.board.board.activeSchemaVersionId, boardRevision: resolved.board.board.revision };
}

export async function resolveAllWorkFlowQueryItemIds({ context, boardId, viewVersionId, query, exclusions = [], maximum = SYNCHRONOUS_QUERY_LIMIT, user, capabilities } = {}) {
  const resolved = await resolveMatchingItems({ context, boardId, viewVersionId, query, user, capabilities, maximum });
  const excluded = new Set(exclusions.map(String));
  const items = resolved.items.filter((item) => !excluded.has(item.id));
  return { itemIds: items.map((item) => item.id), items, query: resolved.query, queryHash: resolved.hash, boardRevision: resolved.board.board.revision };
}
