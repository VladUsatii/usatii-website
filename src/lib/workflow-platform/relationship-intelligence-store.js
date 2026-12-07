import "server-only";
import { createHash } from "node:crypto";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { workFlowId, workFlowRank } from "@/lib/workflow-platform/ids";
import { assertWorkFlowBoardPermission } from "@/lib/workflow-platform/store";
import { assertWorkFlowDomainAccess, listAuthorizedWorkFlowDomainAdapterContracts } from "@/lib/workflow-platform/domain-adapters";
import { getWorkFlowDomainObject, hasWorkFlowDomainObjectProvider, listWorkFlowDomainObjects } from "@/lib/workflow-platform/domain-source";
import { listWorkFlowBoardRelations } from "@/lib/workflow-platform/relation-store";

function scalarStrings(value) {
  if (value == null) return [];
  if (["string", "number", "boolean"].includes(typeof value)) return [String(value)];
  if (Array.isArray(value)) return value.flatMap(scalarStrings);
  if (typeof value === "object") return Object.values(value).flatMap(scalarStrings);
  return [];
}

function stableRelationshipId(...parts) {
  const hex = createHash("sha256").update(parts.join("\u001f")).digest("hex").slice(0, 32).split("");
  hex[12] = "4";
  hex[16] = "8";
  const value = hex.join("");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

export function normalizeRelationshipText(value) {
  return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9@.+]+/g, " ").trim().replace(/\s+/g, " ");
}

function signals(value) {
  const text = scalarStrings(value).join(" ").trim();
  const normalized = normalizeRelationshipText(text);
  const email = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0]?.toLowerCase();
  const phone = text.replace(/\D/g, "");
  return { text, normalized, email: email || null, phone: phone.length >= 10 ? phone.slice(-10) : null, tokens: new Set(normalized.split(" ").filter((token) => token.length > 2)) };
}

export function scoreRelationshipCandidate(sourceValue, candidate) {
  const source = signals(sourceValue);
  const fields = [{ field: "label", value: candidate?.label }, ...Object.entries(candidate?.values || {}).flatMap(([field, value]) => scalarStrings(value).map((entry) => ({ field, value: entry })))].filter((entry) => entry.value);
  let confidence = 0;
  let evidence = [];
  for (const entry of fields) {
    const target = signals(entry.value);
    if (source.email && target.email === source.email) { confidence = Math.max(confidence, .99); evidence = [{ kind: "exact_email", field: entry.field, value: source.email, weight: .99 }]; break; }
    if (source.phone && target.phone === source.phone) { confidence = Math.max(confidence, .98); evidence = [{ kind: "exact_phone", field: entry.field, value: source.phone, weight: .98 }]; break; }
    const safeExactText = source.normalized.length >= 4 && (!/^\d+$/.test(source.normalized) || source.normalized.length >= 6);
    if (safeExactText && source.normalized === target.normalized) { confidence = Math.max(confidence, .94); evidence = [{ kind: "exact_text", field: entry.field, value: source.text, weight: .94 }]; }
    const common = [...source.tokens].filter((token) => target.tokens.has(token));
    const union = new Set([...source.tokens, ...target.tokens]).size;
    const similarity = union ? common.length / union : 0;
    if (common.length >= 2 && similarity >= .55 && confidence < .9) { confidence = Math.max(confidence, .55 + similarity * .35); evidence = [{ kind: "shared_terms", field: entry.field, values: common.slice(0, 6), weight: Number((.55 + similarity * .35).toFixed(4)) }]; }
  }
  return { confidence: Number(Math.min(.99, confidence).toFixed(4)), evidence };
}

function mapSuggestion(row) {
  return { id: row.id, itemId: row.item_id, itemName: row.item_name, columnId: row.column_id, sourceValue: row.source_value_json, candidateKind: row.candidate_kind, candidateDomainType: row.candidate_domain_type, candidateEntityId: row.candidate_entity_id, candidateLabel: row.candidate_label, confidence: Number(row.confidence), evidence: row.evidence_json || [], status: row.status, resultingRelationId: row.resulting_relation_id, createdAt: row.created_at, updatedAt: row.updated_at };
}

async function columnContext(sql, context, boardId, columnId) {
  const row = (await sql`SELECT column_record.id, version.label, version.field_type_key FROM work_flow.columns column_record JOIN work_flow.boards board ON board.id = column_record.board_id JOIN work_flow.column_versions version ON version.column_id = column_record.id AND version.schema_version_id = board.active_schema_version_id WHERE column_record.id = ${columnId} AND column_record.board_id = ${boardId} AND column_record.organization_id = ${context.organizationId} LIMIT 1`)[0];
  if (!row) throw Object.assign(new Error("Column not found."), { code: "NOT_FOUND", status: 404 });
  return row;
}

export async function discoverWorkFlowColumnRelationships({ context, boardId, columnId, user, capabilities, itemId = null, cursor = 0 } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "item.read" });
  const sql = getWorkFlowSql();
  const column = await columnContext(sql, context, boardId, columnId);
  const offset = Math.max(0, Number(cursor) || 0);
  const pageSize = itemId ? 1 : 10;
  const rows = column.field_type_key === "name"
    ? await sql`SELECT item.id AS item_id, item.name AS item_name, to_jsonb(item.name) AS value FROM work_flow.items item WHERE item.organization_id = ${context.organizationId} AND item.board_id = ${boardId} AND item.state = 'active' AND (${itemId}::uuid IS NULL OR item.id = ${itemId}::uuid) ORDER BY item.rank, item.id LIMIT ${pageSize + 1} OFFSET ${offset}`
    : await sql`SELECT item.id AS item_id, item.name AS item_name, cell.structured_value_json AS value FROM work_flow.items item JOIN work_flow.cell_values cell ON cell.item_id = item.id AND cell.organization_id = item.organization_id WHERE item.organization_id = ${context.organizationId} AND item.board_id = ${boardId} AND item.state = 'active' AND cell.column_id = ${columnId} AND (${itemId}::uuid IS NULL OR item.id = ${itemId}::uuid) AND cell.structured_value_json IS NOT NULL ORDER BY item.rank, item.id LIMIT ${pageSize + 1} OFFSET ${offset}`;
  const hasMore = !itemId && rows.length > pageSize;
  const cells = rows.slice(0, pageSize);
  const contracts = listAuthorizedWorkFlowDomainAdapterContracts(capabilities).filter((entry) => hasWorkFlowDomainObjectProvider(entry.domainType));
  const queries = [...new Set(cells.map((cell) => signals(cell.value).text).filter((value) => value.length >= 3))];
  const candidateSets = await Promise.all(contracts.flatMap((contract) => queries.map(async (query) => {
    try { return (await listWorkFlowDomainObjects({ domainType: contract.domainType, query, limit: 8, user, capabilities })).objects; }
    catch (error) { if ([403, 404, 501].includes(error?.status)) return []; throw error; }
  })));
  const candidates = new Map();
  for (const candidate of candidateSets.flat()) candidates.set(`${candidate.domainType}:${candidate.entityId}`, candidate);
  let found = 0;
  for (const cell of cells) {
    const sourceHash = createHash("sha256").update(JSON.stringify(cell.value)).digest("hex");
    await sql`UPDATE work_flow.relationship_suggestions SET status = 'stale', updated_at = NOW() WHERE organization_id = ${context.organizationId} AND item_id = ${cell.item_id} AND column_id = ${columnId} AND source_value_hash <> ${sourceHash} AND status = 'pending'`;
    for (const candidate of candidates.values()) {
      const scored = scoreRelationshipCandidate(cell.value, candidate);
      if (scored.confidence < .72) continue;
      found += 1;
      await sql`INSERT INTO work_flow.relationship_suggestions (id, organization_id, board_id, item_id, column_id, source_value_hash, source_value_json, candidate_kind, candidate_domain_type, candidate_entity_id, candidate_label, confidence, evidence_json) VALUES (${workFlowId()}, ${context.organizationId}, ${boardId}, ${cell.item_id}, ${columnId}, ${sourceHash}, ${JSON.stringify(cell.value)}::jsonb, 'domain_object', ${candidate.domainType}, ${candidate.entityId}, ${candidate.label}, ${scored.confidence}, ${JSON.stringify(scored.evidence)}::jsonb) ON CONFLICT (organization_id, item_id, column_id, candidate_kind, candidate_domain_type, candidate_entity_id, source_value_hash) DO UPDATE SET candidate_label = EXCLUDED.candidate_label, confidence = EXCLUDED.confidence, evidence_json = EXCLUDED.evidence_json, updated_at = NOW()`;
    }
  }
  return { scannedItems: cells.length, discovered: found, hasMore, nextCursor: hasMore ? offset + cells.length : null, graph: hasMore ? null : await getWorkFlowColumnRelationshipGraph({ context, boardId, columnId, capabilities }) };
}

export async function getWorkFlowColumnRelationshipGraph({ context, boardId, columnId, capabilities, suggestionCursor = 0 } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "item.read" });
  const sql = getWorkFlowSql();
  const column = await columnContext(sql, context, boardId, columnId);
  const allowedDomainTypes = listAuthorizedWorkFlowDomainAdapterContracts(capabilities).map((entry) => entry.domainType);
  const offset = Math.max(0, Number(suggestionCursor) || 0);
  const rows = allowedDomainTypes.length ? await sql`SELECT suggestion.*, item.name AS item_name FROM work_flow.relationship_suggestions suggestion JOIN work_flow.items item ON item.id = suggestion.item_id AND item.organization_id = suggestion.organization_id WHERE suggestion.organization_id = ${context.organizationId} AND suggestion.board_id = ${boardId} AND suggestion.column_id = ${columnId} AND suggestion.candidate_domain_type = ANY(${allowedDomainTypes}::text[]) AND suggestion.status <> 'stale' ORDER BY suggestion.confidence DESC, suggestion.created_at DESC LIMIT 251 OFFSET ${offset}` : [];
  const hasMoreSuggestions = rows.length > 250;
  const suggestions = rows.slice(0, 250).map(mapSuggestion);
  const nodes = [{ id: `column:${columnId}`, kind: "column", label: column.label }];
  const seen = new Set(nodes.map((node) => node.id));
  const edges = [];
  const suggestionRelationIds = new Set(suggestions.map((entry) => entry.resultingRelationId).filter(Boolean));
  for (const suggestion of suggestions) {
    const itemNode = `item:${suggestion.itemId}`;
    const targetNode = `domain:${suggestion.candidateDomainType}:${suggestion.candidateEntityId}`;
    if (!seen.has(itemNode)) { seen.add(itemNode); nodes.push({ id: itemNode, kind: "item", label: suggestion.itemName }); edges.push({ id: `contains:${suggestion.itemId}`, source: `column:${columnId}`, target: itemNode, kind: "observed" }); }
    if (!seen.has(targetNode)) { seen.add(targetNode); nodes.push({ id: targetNode, kind: "domain_object", domainType: suggestion.candidateDomainType, entityId: suggestion.candidateEntityId, label: suggestion.candidateLabel }); }
    if (suggestion.status !== "rejected") edges.push({ id: suggestion.id, source: itemNode, target: targetNode, kind: suggestion.status === "confirmed" ? "confirmed" : "inferred", confidence: suggestion.confidence, suggestionId: suggestion.id });
  }
  const boardItems = await sql`SELECT id FROM work_flow.items WHERE organization_id = ${context.organizationId} AND board_id = ${boardId} AND state = 'active' ORDER BY rank, id`;
  const itemIds = boardItems.map((row) => row.id);
  const nativeRelations = await listWorkFlowBoardRelations({ context, boardId, sourceItemIds: itemIds });
  const connected = new Set();
  for (const relation of nativeRelations.filter((entry) => entry.sourceColumnId === columnId && !entry.redacted && !suggestionRelationIds.has(entry.id))) {
    const itemNode = `item:${relation.sourceItemId}`;
    if (!seen.has(itemNode)) { seen.add(itemNode); nodes.push({ id: itemNode, kind: "item", label: suggestions.find((entry) => entry.itemId === relation.sourceItemId)?.itemName || "Work Flow item" }); edges.push({ id: `contains:${relation.sourceItemId}`, source: `column:${columnId}`, target: itemNode, kind: "observed" }); }
    const targetNode = relation.targetItemId ? `item:${relation.targetItemId}` : `domain:${relation.targetDomainType}:${relation.targetEntityId}`;
    if (!seen.has(targetNode)) { seen.add(targetNode); nodes.push({ id: targetNode, kind: relation.targetItemId ? "item" : "domain_object", domainType: relation.targetDomainType, entityId: relation.targetEntityId, label: relation.targetName || `${relation.targetDomainType?.replaceAll("_", " ")} ${relation.targetEntityId}` }); }
    const edgeKind = relation.relationType === "inferred_match" ? "confirmed" : /computed|formula|mirror|rollup/.test(relation.relationType) ? "computed" : "observed";
    edges.push({ id: `relation:${relation.id}`, source: itemNode, target: targetNode, kind: edgeKind, relationId: relation.id });
    if (relation.targetDomainType) connected.add(`${relation.sourceItemId}:${relation.targetDomainType}:${relation.targetEntityId}`);
  }
  if (itemIds.length && allowedDomainTypes.length) {
    const refs = await sql`SELECT ref.*, item.name AS item_name FROM work_flow.item_domain_refs ref JOIN work_flow.items item ON item.id = ref.item_id AND item.organization_id = ref.organization_id WHERE ref.organization_id = ${context.organizationId} AND ref.item_id = ANY(${itemIds}::uuid[]) AND ref.domain_type = ANY(${allowedDomainTypes}::text[]) ORDER BY ref.created_at, ref.id`;
    for (const ref of refs) {
      const key = `${ref.item_id}:${ref.domain_type}:${ref.entity_id}`;
      if (connected.has(key)) continue;
      const itemNode = `item:${ref.item_id}`;
      const targetNode = `domain:${ref.domain_type}:${ref.entity_id}`;
      if (!seen.has(itemNode)) { seen.add(itemNode); nodes.push({ id: itemNode, kind: "item", label: ref.item_name }); edges.push({ id: `contains:${ref.item_id}`, source: `column:${columnId}`, target: itemNode, kind: "observed" }); }
      if (!seen.has(targetNode)) { seen.add(targetNode); nodes.push({ id: targetNode, kind: "domain_object", domainType: ref.domain_type, entityId: ref.entity_id, label: `${ref.domain_type.replaceAll("_", " ")} ${ref.entity_id}` }); }
      edges.push({ id: `domain-ref:${ref.id}`, source: itemNode, target: targetNode, kind: "observed", domainRefId: ref.id });
    }
  }
  return { column: { id: columnId, label: column.label }, nodes, edges, suggestions, pageInfo: { hasMore: hasMoreSuggestions, nextCursor: hasMoreSuggestions ? offset + suggestions.length : null } };
}

export async function reviewWorkFlowRelationshipSuggestion({ context, suggestionId, action, user, capabilities } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const suggestion = (await sql`SELECT * FROM work_flow.relationship_suggestions WHERE id = ${suggestionId} AND organization_id = ${context.organizationId} LIMIT 1`)[0];
  if (!suggestion) throw Object.assign(new Error("Relationship suggestion not found."), { code: "NOT_FOUND", status: 404 });
  await assertWorkFlowBoardPermission({ ...context, boardId: suggestion.board_id, permission: "item.update" });
  assertWorkFlowDomainAccess(suggestion.candidate_domain_type, capabilities, "view");
  if (action === "reject") {
    await sql`UPDATE work_flow.relationship_suggestions SET status = 'rejected', reviewed_by_principal_id = ${context.principalId}, reviewed_at = NOW(), updated_at = NOW() WHERE id = ${suggestionId}`;
    return { suggestion: { ...mapSuggestion(suggestion), status: "rejected" } };
  }
  if (suggestion.status === "confirmed") return { suggestion: mapSuggestion(suggestion), replayed: true };
  const source = (await sql`SELECT item.name, version.field_type_key, cell.structured_value_json FROM work_flow.items item JOIN work_flow.columns column_record ON column_record.id = ${suggestion.column_id} AND column_record.board_id = item.board_id JOIN work_flow.boards board ON board.id = item.board_id JOIN work_flow.column_versions version ON version.column_id = column_record.id AND version.schema_version_id = board.active_schema_version_id LEFT JOIN work_flow.cell_values cell ON cell.item_id = item.id AND cell.column_id = column_record.id WHERE item.id = ${suggestion.item_id} AND item.organization_id = ${context.organizationId} LIMIT 1`)[0];
  const currentValue = source?.field_type_key === "name" ? source.name : source?.structured_value_json;
  const currentHash = createHash("sha256").update(JSON.stringify(currentValue)).digest("hex");
  if (!source || currentHash !== suggestion.source_value_hash) {
    await sql`UPDATE work_flow.relationship_suggestions SET status = 'stale', updated_at = NOW() WHERE id = ${suggestionId} AND organization_id = ${context.organizationId}`;
    throw Object.assign(new Error("The source cell changed. Run relationship discovery again before confirming this link."), { code: "REVISION_CONFLICT", status: 409 });
  }
  const { object: domainObject } = await getWorkFlowDomainObject({ domainType: suggestion.candidate_domain_type, entityId: suggestion.candidate_entity_id, user, capabilities });
  const existingRelation = (await sql`SELECT id FROM work_flow.item_relations WHERE organization_id = ${context.organizationId} AND source_item_id = ${suggestion.item_id} AND source_column_id = ${suggestion.column_id} AND target_domain_type = ${suggestion.candidate_domain_type} AND target_entity_id = ${suggestion.candidate_entity_id} AND state = 'active' LIMIT 1`)[0];
  const relationId = existingRelation?.id || stableRelationshipId(context.organizationId, suggestion.item_id, suggestion.column_id, suggestion.candidate_domain_type, suggestion.candidate_entity_id);
  const refId = workFlowId();
  const correlationId = workFlowId();
  await sql.transaction([
    sql`INSERT INTO work_flow.item_domain_refs (id, organization_id, item_id, domain_type, entity_id, role, source_revision, source_updated_at, last_projected_at, health) VALUES (${refId}, ${context.organizationId}, ${suggestion.item_id}, ${suggestion.candidate_domain_type}, ${suggestion.candidate_entity_id}, 'inferred', ${domainObject.revision || null}, ${domainObject.values?.updatedAt || null}, NOW(), 'healthy') ON CONFLICT (item_id, domain_type, entity_id, role) DO UPDATE SET source_revision = EXCLUDED.source_revision, source_updated_at = EXCLUDED.source_updated_at, last_projected_at = NOW(), updated_at = NOW(), health = 'healthy'`,
    ...(existingRelation ? [] : [sql`INSERT INTO work_flow.item_relations (id, organization_id, source_item_id, source_column_id, target_domain_type, target_entity_id, relation_type, rank, metadata_json, created_by_principal_id) VALUES (${relationId}, ${context.organizationId}, ${suggestion.item_id}, ${suggestion.column_id}, ${suggestion.candidate_domain_type}, ${suggestion.candidate_entity_id}, 'inferred_match', ${workFlowRank(Date.now())}, ${JSON.stringify({ suggestionId, confidence: Number(suggestion.confidence), evidence: suggestion.evidence_json })}::jsonb, ${context.principalId}) ON CONFLICT (id) DO UPDATE SET state = 'active', relation_type = 'inferred_match', metadata_json = EXCLUDED.metadata_json, updated_at = NOW(), revision = work_flow.item_relations.revision + 1`]),
    sql`UPDATE work_flow.relationship_suggestions SET status = 'confirmed', resulting_relation_id = ${relationId}, reviewed_by_principal_id = ${context.principalId}, reviewed_at = NOW(), updated_at = NOW() WHERE id = ${suggestionId}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'relationship_suggestion.confirmed', 'item', ${suggestion.item_id}, ${correlationId}, ${JSON.stringify({ suggestionId, relationId, domainType: suggestion.candidate_domain_type, entityId: suggestion.candidate_entity_id })}::jsonb)`,
  ]);
  return { suggestion: { ...mapSuggestion(suggestion), status: "confirmed", resultingRelationId: relationId } };
}
