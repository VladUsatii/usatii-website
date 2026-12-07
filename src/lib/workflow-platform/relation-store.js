import "server-only";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { workFlowId, workFlowRank } from "@/lib/workflow-platform/ids";
import { assertWorkFlowBoardPermission } from "@/lib/workflow-platform/store";
import { assertWorkFlowEdgeAcyclic } from "@/lib/workflow-platform/graph";

async function item(sql, organizationId, itemId) {
  const rows = await sql`SELECT id, board_id FROM work_flow.items WHERE id = ${itemId} AND organization_id = ${organizationId} AND state <> 'trashed' LIMIT 1`;
  return rows[0] || null;
}

export async function searchWorkFlowRelationCandidates({ context, boardId, query = "", limit = 50 } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "item.read" });
  const sql = getWorkFlowSql();
  const search = String(query || "").trim().slice(0, 100);
  const take = Math.max(1, Math.min(100, Number(limit) || 50));
  const rows = search
    ? await sql`SELECT id, name, group_id, parent_item_id FROM work_flow.items WHERE organization_id = ${context.organizationId} AND board_id = ${boardId} AND state = 'active' AND name ILIKE ${`%${search}%`} ORDER BY name, id LIMIT ${take}`
    : await sql`SELECT id, name, group_id, parent_item_id FROM work_flow.items WHERE organization_id = ${context.organizationId} AND board_id = ${boardId} AND state = 'active' ORDER BY group_id, rank, id LIMIT ${take}`;
  return rows.map((row) => ({ id: row.id, name: row.name, groupId: row.group_id, parentItemId: row.parent_item_id || null }));
}

export async function listWorkFlowRelations({ context, itemId } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const source = await item(sql, context.organizationId, itemId);
  if (!source) throw Object.assign(new Error("Item not found."), { code: "NOT_FOUND", status: 404 });
  await assertWorkFlowBoardPermission({ ...context, boardId: source.board_id, permission: "item.read" });
  const rows = await sql`SELECT relation.*, target.name AS target_name, target.board_id AS target_board_id FROM work_flow.item_relations relation LEFT JOIN work_flow.items target ON target.id = relation.target_item_id AND target.organization_id = relation.organization_id WHERE relation.organization_id = ${context.organizationId} AND relation.source_item_id = ${itemId} AND relation.state = 'active' ORDER BY relation.rank, relation.id`;
  const readable = await readableTargetBoards(context, source.board_id, rows);
  return rows.map((row) => ({ id: row.id, sourceItemId: row.source_item_id, sourceColumnId: row.source_column_id, targetItemId: readable.get(row.target_board_id) === false ? null : row.target_item_id, targetName: readable.get(row.target_board_id) === false ? "Restricted item" : row.target_name || null, targetBoardId: readable.get(row.target_board_id) === false ? null : row.target_board_id, targetDomainType: row.target_domain_type, targetEntityId: row.target_entity_id, relationType: row.relation_type, reverseRelationId: row.reverse_relation_id, rank: row.rank, metadata: row.metadata_json, revision: String(row.revision), redacted: readable.get(row.target_board_id) === false }));
}

async function readableTargetBoards(context, sourceBoardId, rows) {
  const readable = new Map([[sourceBoardId, true]]);
  for (const targetBoardId of new Set(rows.map((row) => row.target_board_id).filter(Boolean))) {
    if (readable.has(targetBoardId)) continue;
    try { await assertWorkFlowBoardPermission({ ...context, boardId: targetBoardId, permission: "item.read" }); readable.set(targetBoardId, true); }
    catch (error) { if (!["ACCESS_DENIED", "NOT_FOUND"].includes(error.code)) throw error; readable.set(targetBoardId, false); }
  }
  return readable;
}

export async function listWorkFlowBoardRelations({ context, boardId, sourceItemIds = [] } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "item.read" });
  if (!sourceItemIds.length) return [];
  const sql = getWorkFlowSql();
  const rows = await sql`SELECT relation.*, target.name AS target_name, target.board_id AS target_board_id FROM work_flow.item_relations relation JOIN work_flow.items source ON source.id = relation.source_item_id AND source.organization_id = relation.organization_id LEFT JOIN work_flow.items target ON target.id = relation.target_item_id AND target.organization_id = relation.organization_id WHERE relation.organization_id = ${context.organizationId} AND source.board_id = ${boardId} AND relation.source_item_id = ANY(${sourceItemIds}::uuid[]) AND relation.source_column_id IS NOT NULL AND relation.state = 'active' ORDER BY relation.rank, relation.id`;
  const readable = await readableTargetBoards(context, boardId, rows);
  return rows.map((row) => ({ id: row.id, sourceItemId: row.source_item_id, sourceColumnId: row.source_column_id, targetItemId: readable.get(row.target_board_id) === false ? null : row.target_item_id, targetName: readable.get(row.target_board_id) === false ? "Restricted item" : row.target_name || null, targetDomainType: row.target_domain_type, targetEntityId: row.target_entity_id, relationType: row.relation_type, reverseRelationId: row.reverse_relation_id, rank: row.rank, metadata: row.metadata_json, revision: String(row.revision), redacted: readable.get(row.target_board_id) === false }));
}

export async function archiveWorkFlowRelation({ context, itemId, relationId, expectedRevision } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const source = await item(sql, context.organizationId, itemId);
  if (!source) throw Object.assign(new Error("Item not found."), { code: "NOT_FOUND", status: 404 });
  await assertWorkFlowBoardPermission({ ...context, boardId: source.board_id, permission: "item.update" });
  const rows = await sql`SELECT * FROM work_flow.item_relations WHERE id = ${relationId} AND organization_id = ${context.organizationId} AND source_item_id = ${itemId} AND state = 'active' LIMIT 1`;
  const relation = rows[0];
  if (!relation) throw Object.assign(new Error("Relation not found."), { code: "NOT_FOUND", status: 404 });
  if (String(relation.revision) !== String(expectedRevision)) throw Object.assign(new Error("The relation changed after it was opened."), { code: "REVISION_CONFLICT", status: 409, details: { expectedRevision: String(expectedRevision), currentRevision: String(relation.revision) } });
  const correlationId = workFlowId();
  await sql.transaction([
    sql`UPDATE work_flow.item_relations SET state = 'archived', revision = revision + 1, updated_at = NOW() WHERE id = ${relationId} AND organization_id = ${context.organizationId} AND revision = ${Number(expectedRevision)}`,
    ...(relation.reverse_relation_id ? [sql`UPDATE work_flow.item_relations SET state = 'archived', revision = revision + 1, updated_at = NOW() WHERE id = ${relation.reverse_relation_id} AND organization_id = ${context.organizationId} AND state = 'active'`] : []),
    sql`UPDATE work_flow.items SET revision = revision + 1, updated_at = NOW() WHERE id = ${itemId} AND organization_id = ${context.organizationId}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, before_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'relation.archived', 'relation', ${relationId}, ${correlationId}, ${JSON.stringify({ sourceItemId: itemId, targetItemId: relation.target_item_id, sourceColumnId: relation.source_column_id, reverseRelationId: relation.reverse_relation_id })}::jsonb)`,
  ]);
  return { relation: { id: relationId, state: "archived", revision: String(Number(relation.revision) + 1) } };
}

export async function createWorkFlowRelation({ context, itemId, input } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const source = await item(sql, context.organizationId, itemId);
  if (!source) throw Object.assign(new Error("Source item not found."), { code: "NOT_FOUND", status: 404 });
  await assertWorkFlowBoardPermission({ ...context, boardId: source.board_id, permission: "item.update" });
  let connectedBoardId = null;
  if (input.sourceColumnId) {
    const columns = await sql`SELECT version.field_type_key, version.settings_json FROM work_flow.columns column_record JOIN work_flow.boards board ON board.id = column_record.board_id JOIN work_flow.column_versions version ON version.column_id = column_record.id AND version.schema_version_id = board.active_schema_version_id WHERE column_record.id = ${input.sourceColumnId} AND column_record.board_id = ${source.board_id} AND column_record.organization_id = ${context.organizationId} LIMIT 1`;
    if (columns[0]?.field_type_key !== "board_item_refs") throw Object.assign(new Error("The source column must be an active Connect Boards column on this board."), { code: "VALIDATION_FAILED", status: 400 });
    const settings = typeof columns[0]?.settings_json === "string" ? JSON.parse(columns[0].settings_json) : columns[0]?.settings_json;
    connectedBoardId = settings?.targetBoardId || null;
  }
  let target = null;
  if (input.targetItemId) {
    target = await item(sql, context.organizationId, input.targetItemId);
    if (!target) throw Object.assign(new Error("Target item not found."), { code: "NOT_FOUND", status: 404 });
    if (input.sourceColumnId && (!connectedBoardId || target.board_id !== connectedBoardId)) throw Object.assign(new Error("Choose the destination board in this Connect Boards column before linking an item from it."), { code: "VALIDATION_FAILED", status: 400 });
    await assertWorkFlowBoardPermission({ ...context, boardId: target.board_id, permission: "item.read" });
    if (target.id === source.id) throw Object.assign(new Error("An item cannot relate to itself."), { code: "VALIDATION_FAILED", status: 400 });
    if (input.sourceColumnId) {
      const duplicates = await sql`SELECT id FROM work_flow.item_relations WHERE organization_id = ${context.organizationId} AND source_item_id = ${itemId} AND source_column_id = ${input.sourceColumnId} AND target_item_id = ${target.id} AND state = 'active' LIMIT 1`;
      if (duplicates.length) throw Object.assign(new Error("This item is already connected in the column."), { code: "VALIDATION_FAILED", status: 400 });
    }
  } else if (!input.targetDomainType || !input.targetEntityId) throw Object.assign(new Error("A target item or domain reference is required."), { code: "VALIDATION_FAILED", status: 400 });
  const relationId = workFlowId();
  const reverseId = target && input.bidirectional !== false ? workFlowId() : null;
  const rank = workFlowRank(Date.now());
  const correlationId = workFlowId();
  const queries = [sql`INSERT INTO work_flow.item_relations (id, organization_id, source_item_id, source_column_id, target_item_id, target_domain_type, target_entity_id, relation_type, rank, metadata_json, created_by_principal_id) VALUES (${relationId}, ${context.organizationId}, ${itemId}, ${input.sourceColumnId || null}, ${input.targetItemId || null}, ${input.targetDomainType || null}, ${input.targetEntityId || null}, ${input.relationType || 'related'}, ${rank}, ${JSON.stringify(input.metadata || {})}::jsonb, ${context.principalId})`];
  if (reverseId) queries.push(
    sql`INSERT INTO work_flow.item_relations (id, organization_id, source_item_id, target_item_id, relation_type, reverse_relation_id, rank, metadata_json, created_by_principal_id) VALUES (${reverseId}, ${context.organizationId}, ${target.id}, ${source.id}, ${input.reverseRelationType || input.relationType || 'related'}, ${relationId}, ${rank}, ${JSON.stringify(input.metadata || {})}::jsonb, ${context.principalId})`,
    sql`UPDATE work_flow.item_relations SET reverse_relation_id = ${reverseId} WHERE id = ${relationId} AND organization_id = ${context.organizationId}`,
  );
  queries.push(
    sql`UPDATE work_flow.items SET revision = revision + 1, updated_at = NOW() WHERE id = ${itemId}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'relation.created', 'relation', ${relationId}, ${correlationId}, ${JSON.stringify({ sourceItemId: itemId, targetItemId: target?.id || null, targetDomainType: input.targetDomainType || null, targetEntityId: input.targetEntityId || null, reverseId })}::jsonb)`,
  );
  await sql.transaction(queries);
  return { relation: { id: relationId, sourceItemId: itemId, targetItemId: target?.id || null, targetDomainType: input.targetDomainType || null, targetEntityId: input.targetEntityId || null, relationType: input.relationType || "related", reverseRelationId: reverseId, rank, revision: "1" } };
}

export async function createWorkFlowDependency({ context, itemId, input } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const predecessor = await item(sql, context.organizationId, input.predecessorItemId || itemId);
  const successor = await item(sql, context.organizationId, input.successorItemId || itemId);
  if (!predecessor || !successor || predecessor.board_id !== successor.board_id) throw Object.assign(new Error("Dependencies require two items on the same board."), { code: "VALIDATION_FAILED", status: 400 });
  await assertWorkFlowBoardPermission({ ...context, boardId: predecessor.board_id, permission: "item.update" });
  const duplicate = await sql`SELECT * FROM work_flow.dependencies WHERE organization_id = ${context.organizationId} AND board_id = ${predecessor.board_id} AND predecessor_item_id = ${predecessor.id} AND successor_item_id = ${successor.id} AND dependency_type = ${input.dependencyType || 'finish_start'} LIMIT 1`;
  if (duplicate[0]) return { dependency: { id: duplicate[0].id, boardId: duplicate[0].board_id, predecessorItemId: duplicate[0].predecessor_item_id, successorItemId: duplicate[0].successor_item_id, dependencyType: duplicate[0].dependency_type, lagAmount: Number(duplicate[0].lag_amount), lagUnit: duplicate[0].lag_unit, locked: duplicate[0].locked, revision: String(duplicate[0].revision) }, replayed: true };
  const [items, existing] = await Promise.all([
    sql`SELECT id FROM work_flow.items WHERE organization_id = ${context.organizationId} AND board_id = ${predecessor.board_id} AND state = 'active'`,
    sql`SELECT predecessor_item_id, successor_item_id FROM work_flow.dependencies WHERE organization_id = ${context.organizationId} AND board_id = ${predecessor.board_id} AND state = 'active'`,
  ]);
  assertWorkFlowEdgeAcyclic(items.map((row) => row.id), existing.map((row) => ({ from: row.predecessor_item_id, to: row.successor_item_id })), { from: predecessor.id, to: successor.id });
  const id = workFlowId();
  const correlationId = workFlowId();
  await sql.transaction([
    sql`INSERT INTO work_flow.dependencies (id, organization_id, board_id, predecessor_item_id, successor_item_id, dependency_type, lag_amount, lag_unit, locked, created_by_principal_id) VALUES (${id}, ${context.organizationId}, ${predecessor.board_id}, ${predecessor.id}, ${successor.id}, ${input.dependencyType || 'finish_start'}, ${Number(input.lagAmount || 0)}, ${input.lagUnit || 'day'}, ${Boolean(input.locked)}, ${context.principalId})`,
    sql`UPDATE work_flow.boards SET revision = revision + 1, updated_at = NOW() WHERE id = ${predecessor.board_id} AND organization_id = ${context.organizationId}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'dependency.created', 'dependency', ${id}, ${correlationId}, ${JSON.stringify({ boardId: predecessor.board_id, predecessorItemId: predecessor.id, successorItemId: successor.id, dependencyType: input.dependencyType || 'finish_start', lagAmount: Number(input.lagAmount || 0), lagUnit: input.lagUnit || 'day' })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) SELECT ${workFlowId()}, ${context.organizationId}, 'board', board.id, board.revision, 'workflow.dependency.changed', ${JSON.stringify({ dependencyId: id, operation: 'created', predecessorItemId: predecessor.id, successorItemId: successor.id })}::jsonb, ${correlationId} FROM work_flow.boards board WHERE board.id = ${predecessor.board_id}`,
  ]);
  return { dependency: { id, boardId: predecessor.board_id, predecessorItemId: predecessor.id, successorItemId: successor.id, dependencyType: input.dependencyType || "finish_start", lagAmount: Number(input.lagAmount || 0), lagUnit: input.lagUnit || "day", locked: Boolean(input.locked), revision: "1" } };
}

export async function listWorkFlowDependencies({ context, itemId } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const source = await item(sql, context.organizationId, itemId);
  if (!source) throw Object.assign(new Error("Item not found."), { code: "NOT_FOUND", status: 404 });
  await assertWorkFlowBoardPermission({ ...context, boardId: source.board_id, permission: "item.read" });
  const rows = await sql`
    SELECT dependency.*, predecessor.name AS predecessor_name, successor.name AS successor_name
    FROM work_flow.dependencies dependency
    JOIN work_flow.items predecessor ON predecessor.id = dependency.predecessor_item_id
    JOIN work_flow.items successor ON successor.id = dependency.successor_item_id
    WHERE dependency.organization_id = ${context.organizationId} AND dependency.board_id = ${source.board_id}
      AND dependency.state = 'active' AND (${itemId} IN (dependency.predecessor_item_id, dependency.successor_item_id))
    ORDER BY dependency.created_at, dependency.id
  `;
  return rows.map((row) => ({ id: row.id, boardId: row.board_id, predecessorItemId: row.predecessor_item_id, predecessorName: row.predecessor_name, successorItemId: row.successor_item_id, successorName: row.successor_name, dependencyType: row.dependency_type, lagAmount: Number(row.lag_amount), lagUnit: row.lag_unit, locked: row.locked, direction: row.predecessor_item_id === itemId ? "outgoing" : "incoming", revision: String(row.revision) }));
}

export async function listWorkFlowBoardDependencies({ context, boardId, itemIds = [] } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "item.read" });
  if (!itemIds.length) return [];
  const sql = getWorkFlowSql();
  const rows = await sql`SELECT dependency.*, predecessor.name AS predecessor_name, successor.name AS successor_name FROM work_flow.dependencies dependency JOIN work_flow.items predecessor ON predecessor.id = dependency.predecessor_item_id JOIN work_flow.items successor ON successor.id = dependency.successor_item_id WHERE dependency.organization_id = ${context.organizationId} AND dependency.board_id = ${boardId} AND dependency.state = 'active' AND (dependency.predecessor_item_id = ANY(${itemIds}::uuid[]) OR dependency.successor_item_id = ANY(${itemIds}::uuid[])) ORDER BY dependency.created_at, dependency.id`;
  return rows.map((row) => ({ id: row.id, boardId: row.board_id, predecessorItemId: row.predecessor_item_id, predecessorName: row.predecessor_name, successorItemId: row.successor_item_id, successorName: row.successor_name, dependencyType: row.dependency_type, lagAmount: Number(row.lag_amount), lagUnit: row.lag_unit, locked: row.locked, revision: String(row.revision) }));
}

export async function updateWorkFlowDependency({ context, itemId, dependencyId, dependencyType, expectedRevision } = {}) {
  await ensureWorkFlowPlatformSchema();
  if (!["finish_start", "start_start", "finish_finish", "start_finish"].includes(dependencyType)) throw Object.assign(new Error("Choose a supported dependency rule."), { code: "VALIDATION_FAILED", status: 400 });
  const sql = getWorkFlowSql();
  const source = await item(sql, context.organizationId, itemId);
  if (!source) throw Object.assign(new Error("Item not found."), { code: "NOT_FOUND", status: 404 });
  await assertWorkFlowBoardPermission({ ...context, boardId: source.board_id, permission: "item.update" });
  const rows = await sql`SELECT * FROM work_flow.dependencies WHERE id = ${dependencyId} AND organization_id = ${context.organizationId} AND board_id = ${source.board_id} AND state = 'active' AND (${itemId} IN (predecessor_item_id, successor_item_id)) LIMIT 1`;
  const dependency = rows[0];
  if (!dependency) throw Object.assign(new Error("Dependency not found."), { code: "NOT_FOUND", status: 404 });
  if (String(dependency.revision) !== String(expectedRevision)) throw Object.assign(new Error("The dependency changed after it was opened."), { code: "REVISION_CONFLICT", status: 409, details: { expectedRevision: String(expectedRevision), currentRevision: String(dependency.revision) } });
  if (dependency.locked) throw Object.assign(new Error("This dependency is locked."), { code: "ACCESS_DENIED", status: 403 });
  if (dependency.dependency_type === dependencyType) return { dependency: { id: dependencyId, dependencyType, revision: String(dependency.revision) } };
  const correlationId = workFlowId();
  await sql.transaction([
    sql`UPDATE work_flow.dependencies SET dependency_type = ${dependencyType}, revision = revision + 1, updated_at = NOW() WHERE id = ${dependencyId} AND organization_id = ${context.organizationId} AND revision = ${Number(expectedRevision)}`,
    sql`UPDATE work_flow.boards SET revision = revision + 1, updated_at = NOW() WHERE id = ${source.board_id} AND organization_id = ${context.organizationId}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, before_json, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'dependency.updated', 'dependency', ${dependencyId}, ${correlationId}, ${JSON.stringify({ dependencyType: dependency.dependency_type })}::jsonb, ${JSON.stringify({ dependencyType })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) SELECT ${workFlowId()}, ${context.organizationId}, 'board', board.id, board.revision, 'workflow.dependency.changed', ${JSON.stringify({ dependencyId, operation: 'updated', dependencyType })}::jsonb, ${correlationId} FROM work_flow.boards board WHERE board.id = ${source.board_id}`,
  ]);
  return { dependency: { id: dependencyId, dependencyType, revision: String(Number(dependency.revision) + 1) } };
}

export async function archiveWorkFlowDependency({ context, itemId, dependencyId, expectedRevision } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const source = await item(sql, context.organizationId, itemId);
  if (!source) throw Object.assign(new Error("Item not found."), { code: "NOT_FOUND", status: 404 });
  await assertWorkFlowBoardPermission({ ...context, boardId: source.board_id, permission: "item.update" });
  const rows = await sql`SELECT * FROM work_flow.dependencies WHERE id = ${dependencyId} AND organization_id = ${context.organizationId} AND board_id = ${source.board_id} AND state = 'active' AND (${itemId} IN (predecessor_item_id, successor_item_id)) LIMIT 1`;
  const dependency = rows[0];
  if (!dependency) throw Object.assign(new Error("Dependency not found."), { code: "NOT_FOUND", status: 404 });
  if (String(dependency.revision) !== String(expectedRevision)) throw Object.assign(new Error("The dependency changed after it was opened."), { code: "REVISION_CONFLICT", status: 409, details: { expectedRevision: String(expectedRevision), currentRevision: String(dependency.revision) } });
  const correlationId = workFlowId();
  await sql.transaction([
    sql`UPDATE work_flow.dependencies SET state = 'archived', revision = revision + 1, updated_at = NOW() WHERE id = ${dependencyId} AND revision = ${Number(expectedRevision)}`,
    sql`UPDATE work_flow.boards SET revision = revision + 1, updated_at = NOW() WHERE id = ${source.board_id} AND organization_id = ${context.organizationId}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, before_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'dependency.archived', 'dependency', ${dependencyId}, ${correlationId}, ${JSON.stringify({ predecessorItemId: dependency.predecessor_item_id, successorItemId: dependency.successor_item_id, dependencyType: dependency.dependency_type })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) SELECT ${workFlowId()}, ${context.organizationId}, 'board', board.id, board.revision, 'workflow.dependency.changed', ${JSON.stringify({ dependencyId, operation: 'archived', predecessorItemId: dependency.predecessor_item_id, successorItemId: dependency.successor_item_id })}::jsonb, ${correlationId} FROM work_flow.boards board WHERE board.id = ${source.board_id}`,
  ]);
  return { dependency: { id: dependencyId, state: "archived", revision: String(Number(dependency.revision) + 1) } };
}
