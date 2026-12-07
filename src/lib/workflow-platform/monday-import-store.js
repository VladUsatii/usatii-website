import { withMondayImportAuthority } from "@/lib/workflow-platform/monday-authority";
import { isDeepStrictEqual } from 'node:util';
import "server-only";
import { createHash } from "node:crypto";
import { fetchMondayAssetsByIds, fetchMondayBoardForWorkFlow, fetchMondayUsersByIds } from "@/lib/monday-inventory";
import { analyzeMondayBoardSchema } from "@/lib/workflow-platform/monday-compatibility";
import { createWorkFlowBoard, createWorkFlowItem, createWorkFlowView, getWorkFlowBoard, transitionWorkFlowItem, updateWorkFlowItem, updateWorkFlowView } from "@/lib/workflow-platform/store";
import { createWorkFlowGroup, updateWorkFlowGroup } from "@/lib/workflow-platform/group-store";
import { createWorkFlowThread, addWorkFlowUpdate } from "@/lib/workflow-platform/collaboration-store";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { workFlowId } from "@/lib/workflow-platform/ids";
import { listWorkFlowDomainObjects } from "@/lib/workflow-platform/domain-source";
import { putWorkFlowImportCheckpoint, putWorkFlowImportReconciliation, putWorkFlowImportReconciliations, putWorkFlowMigrationIdentity, workFlowMigrationContentHash } from "@/lib/workflow-platform/migration-store";
import { archiveWorkFlowRelation, createWorkFlowDependency, createWorkFlowRelation } from "@/lib/workflow-platform/relation-store";
import { createWorkFlowAssetForTarget } from "@/lib/workflow-platform/asset-store";
import { createWorkFlowForm } from "@/lib/workflow-platform/definition-store";
import { putWorkFlowFormulaDefinition } from "@/lib/workflow-platform/formula-store";
import { addWorkFlowDraftColumn, createWorkFlowSchemaDraft, publishWorkFlowSchemaDraft, updateWorkFlowDraftColumn } from "@/lib/workflow-platform/schema-store";
import { sanitizeWorkflowFileName } from "@/lib/workflow-files";
import { deleteWorkFlowObject, putWorkFlowObject } from "@/lib/workflow-object-storage";
import { discoverMondayImportSlice } from "@/lib/workflow-platform/monday-discovery-store";

const MAX_MONDAY_ASSET_BYTES = 500 * 1024 * 1024;
const MONDAY_VIEW_TYPES = Object.freeze({ table: "table", kanban: "kanban", calendar: "calendar", timeline: "timeline", gantt: "gantt", chart: "chart", workload: "workload", files: "files", file: "files", map: "map", form: "form", cards: "cards" });

function json(value) {
  if (!value) return null;
  if (typeof value === "object") return value;
  try { return JSON.parse(value); } catch { return null; }
}

function text(value) { return String(value ?? "").trim(); }
function datePart(value) { const match = text(value).match(/^\d{4}-\d{2}-\d{2}/); return match?.[0] || null; }
function refs(ids, label = "") { return [...new Set((ids || []).filter(Boolean).map(String))].map((id) => ({ id, label: label || id })); }

async function inferExactMondayIdentityMappings({ context, candidates = [], identityMappings = {} }) {
  const result = { ...(identityMappings || {}) };
  const personIds = candidates.filter((candidate) => candidate.kind === "person" && !result[candidate.key]?.destinationId).map((candidate) => candidate.sourceId);
  if (!personIds.length) return result;
  const mondayUsers = await fetchMondayUsersByIds(personIds);
  const mondayById = new Map(mondayUsers.filter((user) => user?.id && text(user.email)).map((user) => [String(user.id), user]));
  const emails = [...new Set([...mondayById.values()].map((user) => text(user.email).toLocaleLowerCase()))];
  if (!emails.length) return result;
  const sql = getWorkFlowSql();
  const staff = await sql`
    SELECT id::text AS id, name, email
    FROM (SELECT id, email AS name, email, role, 'active' AS status FROM portal_users WHERE is_active AND role='admin') directory
    WHERE status = 'active' AND LOWER(email) = ANY(${emails}::text[])
  `;
  const staffByEmail = new Map();
  for (const user of staff) {
    const email = text(user.email).toLocaleLowerCase();
    const bucket = staffByEmail.get(email) || [];
    bucket.push(user);
    staffByEmail.set(email, bucket);
  }
  const principalQueries = [];
  for (const candidate of candidates.filter((entry) => entry.kind === "person")) {
    if (result[candidate.key]?.destinationId) continue;
    const mondayUser = mondayById.get(String(candidate.sourceId));
    const matches = staffByEmail.get(text(mondayUser?.email).toLocaleLowerCase()) || [];
    if (matches.length !== 1) continue;
    const match = matches[0];
    result[candidate.key] = { kind: "person", destinationId: String(match.id), label: text(match.name) || text(mondayUser?.name) || candidate.label, inferredBy: "exact_email" };
    principalQueries.push(sql`
      INSERT INTO work_flow.principals (id, organization_id, principal_type, source_system, source_id, display_name, metadata_json)
      VALUES (${workFlowId()}, ${context.organizationId}, 'user', 'rebuildit', ${String(match.id)}, ${text(match.name) || candidate.label}, ${JSON.stringify({ staffUserId: String(match.id), email: text(match.email) })}::jsonb)
      ON CONFLICT (organization_id, source_system, source_id, principal_type)
      DO UPDATE SET display_name = EXCLUDED.display_name, active = TRUE, metadata_json = work_flow.principals.metadata_json || EXCLUDED.metadata_json, updated_at = NOW()
    `);
  }
  if (principalQueries.length) await sql.transaction(principalQueries);
  return result;
}

// Download signatures expire even when the attachment itself is unchanged.
// Keep them out of item fingerprints so each check does not rewrite the board.
export function mondayStableItemSnapshot(value) {
  if (Array.isArray(value)) return value.map(mondayStableItemSnapshot);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "public_url").map(([key, entry]) => [key, mondayStableItemSnapshot(entry)]));
}

export function canSkipMondayImportedItem(identity, item, importJobId) {
  // Identity creation precedes child/assets/history completion. Only a completed
  // previous import may supply a hash shortcut; this job resumes via records.
  return Boolean(identity?.metadata_json?.mondaySource && identity?.content_hash && identity.last_import_job_id !== importJobId && identity.last_import_status === "completed" && identity.content_hash === workFlowMigrationContentHash(mondayStableItemSnapshot(item)));
}

function mondayDecimalValue(raw, shown) {
  const rawCandidate = ["number", "string"].includes(typeof raw) ? text(raw) : "";
  const candidate = rawCandidate || text(shown);
  if (!candidate) return null;
  const parenthesized = /^\(.*\)$/.test(candidate);
  const cleaned = candidate
    .replace(/^\((.*)\)$/, "$1")
    .replace(/,/g, "")
    .replace(/^[\s$£€¥]+|[%\s]+$/g, "");
  if (!/^[+-]?(?:\d+|\d*\.\d+)(?:[eE][+-]?\d+)?$/.test(cleaned)) return null;
  const number = Number(cleaned);
  if (!Number.isFinite(number)) return null;
  return String(parenthesized ? -Math.abs(number) : number);
}

function allMondayItems(items = []) {
  return items.flatMap((item) => [item, ...allMondayItems(item.subitems || [])]);
}

export function enrichMondayChoiceOptions(columns = [], items = []) {
  const valuesByColumn = new Map();
  for (const item of allMondayItems(items)) {
    for (const value of item.column_values || []) {
      const bucket = valuesByColumn.get(String(value.id)) || [];
      bucket.push(value);
      valuesByColumn.set(String(value.id), bucket);
    }
  }
  return columns.map((column) => {
    if (!column?.supported || !["status", "multi_select"].includes(column.workFlow?.type)) return column;
    const configured = Array.isArray(column.workFlow.settings?.options) ? column.workFlow.settings.options : [];
    const options = new Map(configured.map((option) => [String(option.id), { ...option, id: String(option.id) }]));
    const optionIdByLabel = new Map(configured.map((option) => [text(option.label).toLocaleLowerCase(), String(option.id)]));
    for (const sourceValue of valuesByColumn.get(String(column.columnId)) || []) {
      const raw = json(sourceValue?.value) || {};
      const labels = text(sourceValue?.text).split(",").map((entry) => entry.trim()).filter(Boolean);
      const ids = column.workFlow.type === "status"
        ? [raw.index ?? labels[0]].filter((entry) => entry !== null && entry !== undefined && String(entry).trim())
        : (Array.isArray(raw.ids) && raw.ids.length ? raw.ids : labels);
      ids.forEach((id, index) => {
        const label = labels[index] || labels[0] || String(id);
        const key = optionIdByLabel.get(text(label).toLocaleLowerCase()) || String(id);
        if (!options.has(key)) options.set(key, { id: key, label: labels[index] || labels[0] || key, color: "#c4c4c4", completion: false });
      });
    }
    return { ...column, workFlow: { ...column.workFlow, settings: { ...(column.workFlow.settings || {}), options: [...options.values()] } } };
  });
}

async function publishMondaySchemaExpansion({ context, targetBoard, analysis, allowAdditions }) {
  targetBoard = await getWorkFlowBoard({ organizationId: context.organizationId, principalId: context.principalId, boardId: targetBoard.board.id, includeItems: false }) || targetBoard;
  const targets = new Map((targetBoard.columns || []).map((column) => [String(column.settings?.sourceColumnId || ""), column]));
  const changes = analysis.columns.flatMap((column) => {
    const target = targets.get(String(column.columnId));
    if (!target) return [];
    if (column.connectionTarget) {
      if (target.type !== column.workFlow.type) throw Object.assign(new Error(`${column.title}: changing the connection kind requires a schema review.`), { code: "DELTA_SCHEMA_REVIEW_REQUIRED", status: 409, retryable: false });
      const desiredTarget = column.workFlow.settings.connectionTarget;
      const targetBoardId = column.workFlow.settings.targetBoardId;
      // PostgreSQL jsonb reorders object keys. Compare values so an unchanged
      // connection cannot republish the schema on every resumed import slice.
      if (isDeepStrictEqual(target.settings?.connectionTarget, desiredTarget) && (target.settings?.targetBoardId || null) === (targetBoardId || null) && Boolean(target.readOnly) === Boolean(column.workFlow.readOnly)) return [];
      return [{ target, readOnly: column.workFlow.readOnly, settings: { ...target.settings, connectionTarget: desiredTarget, targetBoardId: targetBoardId || null } }];
    }
    if (!["status", "multi_select"].includes(target.type)) return [];
    const desired = Array.isArray(column.workFlow?.settings?.options) ? column.workFlow.settings.options : [];
    const current = Array.isArray(target.settings?.options) ? target.settings.options : [];
    const currentIds = new Set(current.map((option) => String(option.id)));
    const currentLabels = new Set(current.map((option) => text(option.label).toLocaleLowerCase()).filter(Boolean));
    const missing = desired.filter((option) => !currentIds.has(String(option.id)) && !currentLabels.has(text(option.label).toLocaleLowerCase()));
    return missing.length ? [{ target, settings: { ...target.settings, options: [...current, ...missing] } }] : [];
  });
  const additions = analysis.columns.filter(column => allowAdditions && column.supported && !targets.has(String(column.columnId)));
  const summary = "Synchronize Monday column definitions";
  const safeTypes = new Set(["file", "files", "text", "long_text", "numbers", "date", "checkbox", "email", "status", "dropdown"]);
  const labels = new Set((targetBoard.columns || []).map(column => text(column.label).toLowerCase()));
  for (const column of additions) {
    const label = column.workFlow.label.trim().toLowerCase();
    if (!safeTypes.has(column.mondayType) || labels.has(label)) {
      throw Object.assign(new Error(`${column.title}: review the new Monday column mapping.`), { code: "DELTA_SCHEMA_REVIEW_REQUIRED", retryable: false });
    }
    labels.add(label);
  }
  if (!changes.length && !additions.length) return targetBoard;
  const draft = await createWorkFlowSchemaDraft({ context, boardId: targetBoard.board.id, changeSummary: summary });
  const schemaVersionId = draft.schemaVersion.id;
  if (draft.replayed) {
    const [existing] = await getWorkFlowSql()`SELECT change_summary FROM work_flow.board_schema_versions WHERE id=${schemaVersionId}`;
    if (existing?.change_summary !== summary) throw Object.assign(new Error("An existing schema draft requires review before Monday can update columns."), {code:"DELTA_SCHEMA_REVIEW_REQUIRED",retryable:false});
  }
  const pending = draft.replayed ? await getWorkFlowSql()`SELECT settings_json->>'sourceColumnId' AS source_id FROM work_flow.column_versions WHERE schema_version_id=${schemaVersionId}` : [];
  const existingIds = new Set(pending.map(row => row.source_id));
  for (const column of additions) {
    if (!existingIds.has(String(column.columnId))) await addWorkFlowDraftColumn({ context, boardId:targetBoard.board.id, schemaVersionId, input:column.workFlow });
  }
  for (const { target, settings, readOnly } of changes) {
    await updateWorkFlowDraftColumn({ context, boardId: targetBoard.board.id, schemaVersionId: draft.schemaVersion.id, columnId: target.id, input: { settings, ...(readOnly === undefined ? {} : { readOnly }) } });
  }
  await publishWorkFlowSchemaDraft({ context, schemaVersionId: draft.schemaVersion.id, expectedBoardRevision: targetBoard.board.revision });
  const refreshed = await getWorkFlowBoard({ organizationId: context.organizationId, principalId: context.principalId, boardId: targetBoard.board.id, includeItems: false });
  return { ...refreshed, schemaVersion: { id: refreshed.board.activeSchemaVersionId }, replayed: targetBoard.replayed };
}

function mondayAssetId(asset) { return text(asset?.id || asset?.asset_id || asset?.assetId || asset?.file_id); }

export function planMondayItemAssets(sourceItem, analysis) {
  const planned = new Map();
  const add = (asset, columnId = null, origin = "item") => {
    const embedded = asset?.asset || asset;
    const sourceId = mondayAssetId(embedded) || mondayAssetId(asset);
    if (!sourceId) return;
    const current = planned.get(sourceId);
    planned.set(sourceId, { sourceId, columnId: columnId || current?.columnId || null, origin: current?.columnId ? current.origin : origin, name: text(embedded?.name || asset?.name) || `monday-asset-${sourceId}`, publicUrl: text(embedded?.public_url || embedded?.publicUrl), fileExtension: text(embedded?.file_extension), sizeBytes: Number(embedded?.file_size || 0) || null, createdAt: embedded?.created_at || asset?.created_at || null, uploadedBy: embedded?.uploaded_by || null });
  };
  const fileColumns = new Set((analysis?.columns || []).filter((column) => ["file", "files"].includes(column.mondayType)).map((column) => column.columnId));
  for (const value of sourceItem?.column_values || []) if (fileColumns.has(String(value.id))) for (const file of value.files || []) add(file, String(value.id), "file_column");
  for (const asset of sourceItem?.assets || []) add(asset);
  for (const update of sourceItem?.updates || []) {
    for (const asset of update.assets || []) add(asset, null, `update:${update.id}`);
    for (const reply of update.replies || []) for (const asset of reply.assets || []) add(asset, null, `reply:${reply.id}`);
  }
  return [...planned.values()];
}

export async function importMondayAssets({ context, importJobId, sourceScope, targetItemId, targetBoard, sourceItem, analysis, refreshedAssets = new Map(), startOffset = 0, deadline = Infinity, onProgress = null, assetTimeoutMs = 120000, heartbeat = async () => {} }) {
  const sql = getWorkFlowSql();
  const targetColumns = new Map(targetBoard.columns.map((column) => [String(column.settings?.sourceColumnId || ""), column.id]));
  let imported = 0; let unresolved = 0;
  const plannedAssets = planMondayItemAssets(sourceItem, analysis);
  for (let assetIndex = startOffset; assetIndex < plannedAssets.length; assetIndex += 1) {
    if (Date.now() >= deadline) return { imported, unresolved, pending: true };
    await heartbeat();
    const plannedAsset = plannedAssets[assetIndex];
    const asset = { ...plannedAsset, ...(refreshedAssets.get(String(plannedAsset.sourceId)) || {}) };
    asset.sourceId = plannedAsset.sourceId;
    let uploaded = null;
    let durable = false;
    try {
      const prior = await sql`SELECT destination_id FROM work_flow.migration_identity_map WHERE organization_id = ${context.organizationId} AND source_system = 'monday' AND source_scope = ${sourceScope} AND source_kind = 'asset' AND source_id = ${asset.sourceId} AND state = 'active' LIMIT 1`;
      if (prior[0]) {
        await putWorkFlowImportReconciliation({ context, importJobId, category: "asset", sourceKey: asset.sourceId, destinationKind: "asset", destinationId: prior[0].destination_id, outcome: "transformed", details: { targetItemId, filename: asset.name, origin: asset.origin, replayed: true } });
        imported += 1;
        if (onProgress) await onProgress(assetIndex + 1);
        continue;
      }
      if (!asset.publicUrl) throw Object.assign(new Error("Monday did not provide a downloadable asset URL."), { code: "MONDAY_ASSET_URL_MISSING" });
      if (asset.sizeBytes && asset.sizeBytes > MAX_MONDAY_ASSET_BYTES) throw Object.assign(new Error("Monday asset exceeds the 500 MB migration limit."), { code: "MONDAY_ASSET_TOO_LARGE" });
      const response = await fetch(asset.publicUrl, { redirect: "follow", signal: AbortSignal.timeout(assetTimeoutMs) });
      if (!response.ok) throw Object.assign(new Error(`Monday asset download failed with ${response.status}.`), { code: "MONDAY_ASSET_DOWNLOAD_FAILED" });
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > MAX_MONDAY_ASSET_BYTES) throw Object.assign(new Error("Monday asset exceeds the 500 MB migration limit."), { code: "MONDAY_ASSET_TOO_LARGE" });
      const safeName = sanitizeWorkflowFileName(asset.name);
      const pathname = `work-flow/${context.organizationId}/item/${targetItemId}/monday-${asset.sourceId}-${safeName}`;
      uploaded = await putWorkFlowObject(pathname, bytes, { contentType: response.headers.get("content-type") || "application/octet-stream" });
      const assetIdempotencyKey = `monday:${sourceScope}:asset:${asset.sourceId}`;
      let created;
      try {
        created = await createWorkFlowAssetForTarget({ context, targetKind: "item", targetId: targetItemId, columnId: asset.columnId ? targetColumns.get(asset.columnId) || null : null, upload: { url: uploaded.url, pathname: uploaded.pathname, name: asset.name, contentType: uploaded.contentType || response.headers.get("content-type") || "application/octet-stream", size: bytes.length }, checksumSha256: createHash("sha256").update(bytes).digest("hex"), idempotencyKey: assetIdempotencyKey });
      } catch (error) {
        if (String(error?.code) !== "23505") throw error;
        const replay = await sql`SELECT id, active_version_id FROM work_flow.assets WHERE organization_id = ${context.organizationId} AND idempotency_key = ${assetIdempotencyKey} LIMIT 1`;
        if (!replay[0]) throw error;
        created = { assetId: replay[0].id, versionId: replay[0].active_version_id, replayed: true };
      }
      durable = true;
      await putWorkFlowMigrationIdentity({ context, importJobId, sourceSystem: "monday", sourceScope, sourceKind: "asset", sourceId: asset.sourceId, destinationKind: "asset", destinationId: created.assetId, content: asset, metadata: { targetItemId, origin: asset.origin, columnId: asset.columnId } });
      await putWorkFlowImportReconciliation({ context, importJobId, category: "asset", sourceKey: asset.sourceId, destinationKind: "asset", destinationId: created.assetId, outcome: "transformed", details: { targetItemId, filename: asset.name, sizeBytes: bytes.length, origin: asset.origin } });
      imported += 1;
      if (onProgress) await onProgress(assetIndex + 1);
    } catch (error) {
      if (!durable && uploaded?.pathname) await deleteWorkFlowObject(uploaded.pathname).catch(() => {});
      await putWorkFlowImportReconciliation({ context, importJobId, category: "asset", sourceKey: asset.sourceId, outcome: "unresolved", severity: "error", details: { targetItemId, filename: asset.name, origin: asset.origin, code: error?.code || "MONDAY_ASSET_IMPORT_FAILED", message: error?.message || "Asset import failed." } });
      unresolved += 1;
      if (onProgress) throw error;
    }
  }
  return { imported, unresolved, pending: false };
}

function mapMondayViewType(value) {
  const normalized = text(value).toLowerCase().replace(/[^a-z]/g, "");
  return Object.entries(MONDAY_VIEW_TYPES).find(([key]) => normalized.includes(key))?.[1] || "table";
}

async function importMondayViews({ context, importJobId, sourceScope, source, targetBoardId, idempotencyKey }) {
  const sql = getWorkFlowSql();
  let imported = 0;
  const orderedIds = [];
  for (const sourceView of source.views || []) {
    const viewType = mapMondayViewType(sourceView.type);
    const input = { name: sourceView.name || "Monday view", type: viewType, scope: "shared", query: { version: 1, where: null, sort: [] }, presentation: { sourceSystem: "monday", sourceViewId: sourceView.id, timezone: source.timezone, firstDay: source.firstDay, sourceType: sourceView.type, sourceFilter: sourceView.filter, sourceSort: sourceView.sort, sourceSettings: sourceView.settings, sourceViewSpecificData: sourceView.viewSpecificData, sourceTags: sourceView.tags } };
    const prior = await sql`SELECT identity.destination_id, identity.content_hash, view_record.revision FROM work_flow.migration_identity_map identity LEFT JOIN work_flow.views view_record ON view_record.id::text = identity.destination_id WHERE identity.organization_id = ${context.organizationId} AND identity.source_system = 'monday' AND identity.source_scope = ${sourceScope} AND identity.source_kind = 'view' AND identity.source_id = ${String(sourceView.id)} AND identity.state = 'active' LIMIT 1`;
    const created = prior[0]?.revision ? (prior[0].content_hash === workFlowMigrationContentHash(sourceView) ? { view: { id: prior[0].destination_id } } : await updateWorkFlowView({ context, boardId: targetBoardId, viewId: prior[0].destination_id, expectedRevision: String(prior[0].revision), input })) : await createWorkFlowView({ context, boardId: targetBoardId, idempotencyKey: `${idempotencyKey}:view:${sourceView.id}`, input });
    orderedIds.push(created.view.id);
    await putWorkFlowMigrationIdentity({ context, importJobId, sourceSystem: "monday", sourceScope, sourceKind: "view", sourceId: sourceView.id, destinationKind: "view", destinationId: created.view.id, content: sourceView });
    const exact = !sourceView.filter && !sourceView.sort && !Object.keys(sourceView.settings || {}).length && !sourceView.viewSpecificData;
    await putWorkFlowImportReconciliation({ context, importJobId, category: "view", sourceKey: sourceView.id, destinationKind: "view", destinationId: created.view.id, outcome: exact ? "exact" : "transformed", severity: exact ? "info" : "warning", details: { sourceType: sourceView.type, destinationType: viewType, sourceConfigurationPreserved: true, executableFilterTranslated: false } });
    imported += 1;
  }
  await sql`WITH changed AS (
    UPDATE work_flow.views v SET rank=lpad(ord::text,12,'0') FROM unnest(${orderedIds}::uuid[]) WITH ORDINALITY AS ordered(id,ord)
    WHERE v.organization_id=${context.organizationId} AND v.board_id=${targetBoardId} AND v.id=ordered.id
      AND v.rank IS DISTINCT FROM lpad(ord::text,12,'0') RETURNING v.id)
    UPDATE work_flow.boards SET revision=revision+1,updated_at=NOW() WHERE id=${targetBoardId} AND EXISTS (SELECT FROM changed) RETURNING id`;
  return imported;
}

async function importMondayAccess({ context, importJobId, source, targetBoardId, identityMappings }) {
  const sql = getWorkFlowSql();
  const ownerIds = new Set((source.owners || []).map((entry) => String(entry.id)));
  const subscriberIds = new Set((source.subscribers || []).map((entry) => String(entry.id)));
  let grants = 0; let subscriptions = 0; let unresolved = 0;
  for (const sourceId of new Set([...ownerIds, ...subscriberIds])) {
    const mapping = identityMappings[`person:${sourceId}`];
    const principals = mapping?.destinationId ? await sql`SELECT id FROM work_flow.principals WHERE organization_id = ${context.organizationId} AND source_system = 'rebuildit' AND source_id = ${String(mapping.destinationId)} AND principal_type = 'user' AND active = TRUE LIMIT 1` : [];
    const principalId = principals[0]?.id;
    if (!principalId) {
      await putWorkFlowImportReconciliation({ context, importJobId, category: "access", sourceKey: `person:${sourceId}`, outcome: "unresolved", severity: "error", details: { reason: "DESTINATION_PRINCIPAL_NOT_FOUND", destinationStaffUserId: mapping?.destinationId || null } });
      unresolved += 1; continue;
    }
    const roleKey = ownerIds.has(sourceId) ? "owner" : "viewer";
    await sql.transaction([
      sql`DELETE FROM work_flow.grants WHERE organization_id = ${context.organizationId} AND resource_type = 'board' AND resource_id = ${targetBoardId} AND principal_id = ${principalId}`,
      sql`INSERT INTO work_flow.grants (id, organization_id, principal_id, role_id, resource_type, resource_id, granted_by_principal_id) SELECT ${workFlowId()}, ${context.organizationId}, ${principalId}, role.id, 'board', ${targetBoardId}, ${context.principalId} FROM work_flow.roles role WHERE role.organization_id = ${context.organizationId} AND role.stable_key = ${roleKey}`,
    ]);
    grants += 1;
    if (subscriberIds.has(sourceId)) {
      await sql`INSERT INTO work_flow.subscriptions (organization_id, principal_id, target_kind, target_id, level, channels_json) VALUES (${context.organizationId}, ${principalId}, 'board', ${targetBoardId}, 'all', ${JSON.stringify({ inApp: true, sourceSystem: "monday" })}::jsonb) ON CONFLICT (principal_id, target_kind, target_id) DO UPDATE SET level = EXCLUDED.level, channels_json = EXCLUDED.channels_json, updated_at = NOW()`;
      subscriptions += 1;
    }
    await putWorkFlowImportReconciliation({ context, importJobId, category: "access", sourceKey: `person:${sourceId}`, destinationKind: "principal", destinationId: principalId, outcome: "transformed", severity: roleKey === "viewer" ? "warning" : "info", details: { roleKey, subscribed: subscriberIds.has(sourceId), sourceBoardPermission: source.permissions, note: roleKey === "viewer" ? "Monday subscriber role is not exposed; migrated conservatively as viewer." : null } });
  }
  const teams = new Map([...(source.teamOwners || []), ...(source.teamSubscribers || [])].filter((team) => team?.id).map((team) => [String(team.id), team]));
  for (const team of teams.values()) {
    await putWorkFlowImportReconciliation({ context, importJobId, category: "access", sourceKey: `team:${team.id}`, outcome: "unresolved", severity: "warning", details: { reason: "TEAM_MEMBERSHIP_GRANTS_NOT_SUPPORTED", destinationTeamId: identityMappings[`team:${team.id}`]?.destinationId || null, sourceRole: (source.teamOwners || []).some((entry) => String(entry.id) === String(team.id)) ? "owner" : "subscriber" } });
    unresolved += 1;
  }
  return { grants, subscriptions, unresolved };
}

function mondayFormQuestions(sourceView) {
  const candidates = [sourceView.viewSpecificData?.questions, sourceView.viewSpecificData?.form?.questions, sourceView.settings?.questions, sourceView.settings?.form?.questions, sourceView.viewSpecificData?.blocks];
  return candidates.find(Array.isArray) || [];
}

async function importMondayForms({ context, importJobId, sourceScope, source, targetBoard, groupIds }) {
  const targetColumns = new Map(targetBoard.columns.map((column) => [String(column.settings?.sourceColumnId || ""), column]));
  let imported = 0; let unresolved = 0;
  for (const sourceView of (source.views || []).filter((view) => mapMondayViewType(view.type) === "form")) {
    const prior = await getWorkFlowSql()`SELECT destination_id, content_hash FROM work_flow.migration_identity_map WHERE organization_id = ${context.organizationId} AND source_system = 'monday' AND source_scope = ${sourceScope} AND source_kind = 'form' AND source_id = ${String(sourceView.id)} AND state = 'active' LIMIT 1`;
    if (prior[0]) {
      const changed = prior[0].content_hash !== workFlowMigrationContentHash(sourceView);
      await putWorkFlowImportReconciliation({ context, importJobId, category: "form", sourceKey: sourceView.id, destinationKind: "form", destinationId: prior[0].destination_id, outcome: changed ? "preserved" : "exact", severity: changed ? "warning" : "info", details: changed ? { reason: "FORM_DEFINITION_CHANGED_REVIEW_REQUIRED", sourceDefinitionPreservedInView: true } : { unchanged: true } });
      imported += 1; continue;
    }
    const questions = mondayFormQuestions(sourceView);
    const fields = questions.flatMap((question, index) => {
      const sourceColumnId = text(question.columnId || question.column_id || question.connectedColumnId || question.connected_column_id || question.column?.id);
      const column = targetColumns.get(sourceColumnId);
      if (!column) return [];
      return [{ key: `monday_${text(question.id || question.questionId || index + 1).replace(/[^a-zA-Z0-9_-]/g, "_")}`, columnId: column.id, label: text(question.title || question.label || question.question || column.label), required: Boolean(question.required || question.isRequired || question.required_question), description: text(question.description), placeholder: text(question.placeholder), source: question }];
    });
    const missing = questions.length - fields.length;
    if (!fields.length) {
      await putWorkFlowImportReconciliation({ context, importJobId, category: "form", sourceKey: sourceView.id, outcome: "preserved", severity: "warning", details: { reason: "FORM_QUESTIONS_UNAVAILABLE", sourceDefinitionPreservedInView: true, sourceQuestionCount: questions.length } });
      unresolved += 1; continue;
    }
    const sourceGroupId = text(sourceView.viewSpecificData?.destinationGroupId || sourceView.settings?.destinationGroupId);
    const created = await createWorkFlowForm({ context, boardId: targetBoard.board.id, idempotencyKey: `monday:${sourceScope}:form:${sourceView.id}`, input: { name: sourceView.name || "Monday form", fields, destination: { groupId: groupIds.get(sourceGroupId) || targetBoard.groups[0].id, itemName: "Form response" }, presentation: { sourceSystem: "monday", sourceViewId: sourceView.id, appearance: sourceView.viewSpecificData?.appearance || sourceView.settings?.appearance || {}, raw: sourceView.viewSpecificData || sourceView.settings || {} }, settings: { authenticatedOnly: Boolean(sourceView.viewSpecificData?.authenticatedOnly || sourceView.settings?.authenticatedOnly), sourceSystem: "monday", sourceViewId: sourceView.id } } });
    await putWorkFlowMigrationIdentity({ context, importJobId, sourceSystem: "monday", sourceScope, sourceKind: "form", sourceId: sourceView.id, destinationKind: "form", destinationId: created.form.id, content: sourceView });
    await putWorkFlowImportReconciliation({ context, importJobId, category: "form", sourceKey: sourceView.id, destinationKind: "form", destinationId: created.form.id, outcome: missing ? "transformed" : "exact", severity: missing ? "warning" : "info", details: { sourceQuestions: questions.length, importedQuestions: fields.length, missingQuestions: missing, sourceDefinitionPreserved: true } });
    imported += 1;
  }
  return { imported, unresolved };
}

function inferMondayFormulaResultType(source, columnId) {
  const values = allMondayItems(source.items || []).map((item) => (item.column_values || []).find((value) => String(value.id) === String(columnId))?.text).filter((value) => value !== null && value !== undefined && value !== "");
  if (values.length && values.every((value) => /^-?[\d,.]+%?$/.test(String(value).trim()))) return "number";
  if (values.length && values.every((value) => /^(true|false)$/i.test(String(value).trim()))) return "boolean";
  if (values.length && values.every((value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value).trim()))) return "date";
  return "text";
}

async function importMondayFormulas({ context, importJobId, source, targetBoard }) {
  const targets = new Map(targetBoard.columns.map((column) => [String(column.settings?.sourceColumnId || ""), column]));
  const schemaVersionId = targetBoard.schemaVersion?.id || targetBoard.board?.activeSchemaVersionId;
  let translated = 0; let preserved = 0;
  for (const column of source.columns.filter((entry) => String(entry.type).toLowerCase() === "formula")) {
    const target = targets.get(String(column.id));
    const sourceExpression = text(column.settings?.formula || column.settings?.expression);
    const expression = sourceExpression.replace(/\{([^}]+)\}/g, (match, reference) => {
      const referencedTarget = targets.get(text(reference));
      return referencedTarget ? `{${referencedTarget.id}}` : match;
    });
    if (!target || !sourceExpression || !schemaVersionId) {
      await putWorkFlowImportReconciliation({ context, importJobId, category: "formula", sourceKey: String(column.id), destinationKind: target ? "column" : null, destinationId: target?.id || null, outcome: "preserved", severity: "warning", details: { reason: target ? "FORMULA_EXPRESSION_UNAVAILABLE" : "DESTINATION_COLUMN_UNAVAILABLE", snapshotValuesPreserved: true, rawSettings: column.settings || {} } });
      preserved += 1; continue;
    }
    try {
      await putWorkFlowFormulaDefinition({ context, schemaVersionId, columnId: target.id, input: { expression, resultType: inferMondayFormulaResultType(source, column.id), timezone: "UTC", locale: "en-US", precision: null } });
      await putWorkFlowImportReconciliation({ context, importJobId, category: "formula", sourceKey: String(column.id), destinationKind: "column", destinationId: target.id, outcome: "transformed", details: { sourceExpression, expression, executable: true, snapshotValuesPreserved: true } });
      translated += 1;
    } catch (error) {
      await putWorkFlowImportReconciliation({ context, importJobId, category: "formula", sourceKey: String(column.id), destinationKind: "column", destinationId: target.id, outcome: "preserved", severity: "warning", details: { reason: error?.code || "FORMULA_TRANSLATION_FAILED", message: error?.message, expression, snapshotValuesPreserved: true } });
      preserved += 1;
    }
  }
  return { translated, preserved };
}

export function planMondayNativeEdges({ items = [], analysis, destinationIds = new Map() } = {}) {
  const dependencies = [];
  const unresolved = [];
  const seen = new Set();
  const dependencyColumns = (analysis?.columns || []).filter((column) => column.supported && column.mondayType === "dependency");
  for (const sourceItem of allMondayItems(items)) {
    const successorItemId = destinationIds.get(String(sourceItem.id));
    const values = new Map((sourceItem.column_values || []).map((value) => [String(value.id), value]));
    for (const column of dependencyColumns) {
      const references = convertMondayValue(column, values.get(column.columnId)) || [];
      for (const reference of references) {
        const predecessorItemId = destinationIds.get(String(reference.id));
        const sourceKey = `${sourceItem.id}:${column.columnId}:${reference.id}`;
        if (!successorItemId || !predecessorItemId) {
          unresolved.push({ sourceKey, sourceItemId: String(sourceItem.id), linkedSourceItemId: String(reference.id), columnId: column.columnId });
          continue;
        }
        const key = `${predecessorItemId}:${successorItemId}`;
        if (predecessorItemId === successorItemId || seen.has(key)) continue;
        seen.add(key);
        dependencies.push({ sourceKey, sourceItemId: String(sourceItem.id), linkedSourceItemId: String(reference.id), columnId: column.columnId, predecessorItemId, successorItemId });
      }
    }
  }
  return { dependencies, unresolved };
}

export async function importMondayBoardLinks({ context, importJobId, source, analysis, targetBoard, destinationIds, migrationMode, deadline = Infinity, heartbeat = async () => {} } = {}) {
  const columns = analysis.columns.filter((column) => column.connectionTarget?.kind === "work_flow_board");
  if (!columns.length) return { pending: false };
  const sql = getWorkFlowSql();
  const [saved] = await sql`SELECT cursor_json FROM work_flow.import_checkpoints WHERE import_job_id = ${importJobId} AND phase = 'board_links' LIMIT 1`;
  const items = allMondayItems(source.items);
  const targetColumns = new Map(targetBoard.columns.map((column) => [String(column.settings?.sourceColumnId), column]));
  const targetBoardIds = [...new Set(columns.map((column) => column.connectionTarget.boardId))];
  const identities = await sql`SELECT identity.source_id, identity.destination_id, item.board_id FROM work_flow.migration_identity_map identity JOIN work_flow.items item ON item.id::text = identity.destination_id WHERE identity.organization_id = ${context.organizationId} AND identity.source_system = 'monday' AND identity.source_kind IN ('item','subitem') AND identity.state IN ('active','missing') AND item.organization_id = ${context.organizationId} AND item.board_id = ANY(${targetBoardIds}::uuid[]) AND item.state <> 'trashed'`;
  const mapped = new Map(identities.map((identity) => [`${identity.board_id}:${identity.source_id}`, identity.destination_id]));
  const existingRelations = await sql`SELECT relation.id, relation.source_item_id, relation.source_column_id, relation.target_item_id, relation.revision FROM work_flow.item_relations relation JOIN work_flow.items source_item ON source_item.id = relation.source_item_id WHERE relation.organization_id = ${context.organizationId} AND source_item.board_id = ${targetBoard.board.id} AND relation.source_column_id = ANY(${columns.map(column => targetColumns.get(column.columnId)?.id).filter(Boolean)}::uuid[]) AND relation.state = 'active'`;
  const existingByCell = new Map();
  for (const relation of existingRelations) {
    const key = `${relation.source_item_id}:${relation.source_column_id}`;
    const entries = existingByCell.get(key) || [];
    entries.push(relation); existingByCell.set(key, entries);
  }
  const reconcileItem = async (sourceItem) => {
    const reconciliation = [];
    const itemId = destinationIds.get(String(sourceItem.id));
    if (!itemId) throw Object.assign(new Error("The destination identity for a connected item is missing."), { code: "MONDAY_INCOMPLETE_READ" });
    for (const column of columns) {
      const targetColumn = targetColumns.get(column.columnId);
      if (!targetColumn) throw Object.assign(new Error("The destination connection column is missing."), { code: "DELTA_SCHEMA_REVIEW_REQUIRED", retryable: false });
      const value = sourceItem.column_values?.find((entry) => String(entry.id) === column.columnId);
      const refs = convertMondayValue(column, value) || [];
      const existing = existingByCell.get(`${itemId}:${targetColumn.id}`) || [];
      const desired = new Set();
      let unresolved = false;
      const reconcileReference = async (ref) => {
        const destinationId = mapped.get(`${column.connectionTarget.boardId}:${ref.id}`);
        const sourceKey = `${sourceItem.id}:${column.columnId}:${ref.id}`;
        if (!destinationId || destinationId === itemId) {
          unresolved = true;
          reconciliation.push({ category: "board_link", sourceKey, outcome: "unresolved", severity: "warning", details: { linkedSourceItemId: ref.id, label: ref.label, reason: "LINKED_ITEM_NOT_IMPORTED_TO_TARGET_BOARD" } });
          return;
        }
        desired.add(destinationId);
        const prior = existing.find((relation) => relation.target_item_id === destinationId);
        const linked = prior || (await createWorkFlowRelation({ context, itemId, input: { sourceColumnId: targetColumn.id, targetItemId: destinationId, metadata: { sourceSystem: "monday", sourceKey } } })).relation;
        reconciliation.push({ category: "board_link", sourceKey, destinationKind: "relation", destinationId: linked.id, outcome: "transformed" });
      };
      for (let refOffset = 0; refOffset < refs.length; refOffset += 4) {
        const results = await Promise.allSettled(refs.slice(refOffset, refOffset + 4).map(reconcileReference));
        const failure = results.find(result => result.status === "rejected");
        if (failure) throw failure.reason;
      }
      // Preserve previous links if any requested target is unresolved.
      if (migrationMode === "delta" && !unresolved) for (const relation of existing) if (!desired.has(relation.target_item_id)) await archiveWorkFlowRelation({ context, itemId, relationId: relation.id, expectedRevision: String(relation.revision) });
    }
    return reconciliation;
  };
  const pendingReconciliation = [];
  let offset = Number(saved?.cursor_json?.offset || 0);
  let checkpointOffset = offset;
  const saveProgress = async (completed) => {
    await putWorkFlowImportReconciliations({context, importJobId, entries: pendingReconciliation});
    pendingReconciliation.length = 0;
    await putWorkFlowImportCheckpoint({ context, importJobId, phase: "board_links", cursor: { offset: completed }, counters: { items: completed, totalItems: items.length }, status: completed === items.length ? "completed" : "running" });
    checkpointOffset = completed;
  };
  for (; offset < items.length; offset += 4) {
    if (Date.now() >= deadline) {
      // A slice may finish fewer than 32 items. Persist every successful batch
      // before yielding so the next slice cannot replay it forever.
      if (offset > checkpointOffset) await saveProgress(offset);
      return { pending: true };
    }
    if (offset % 32 === 0) await heartbeat();
    const batch = items.slice(offset, offset + 4);
    const outcomes = await Promise.allSettled(batch.map(reconcileItem));
    const failure = outcomes.find(outcome => outcome.status === "rejected");
    if (failure) throw failure.reason;
    pendingReconciliation.push(...outcomes.flatMap(outcome => outcome.value));
    const completed = offset + batch.length;
    if (completed % 32 === 0 || completed === items.length) {
      await saveProgress(completed);
    }
  }
  return { pending: false };
}

export function convertMondayValue(column, sourceValue) {
  const raw = json(sourceValue?.value) || {};
  const shown = text(sourceValue?.display_value ?? sourceValue?.text);
  const type = column.mondayType;
  if (["dependency", "board_relation", "connect_boards", "subitems"].includes(type)) {
    const ids = sourceValue?.linked_item_ids || (raw.linkedPulseIds || raw.linkedItemIds || []).map((entry) => entry.linkedPulseId || entry.linkedItemId || entry);
    const names = new Map((sourceValue?.linked_items || []).map((item) => [String(item.id), item.name]));
    return [...new Set(ids.map(String))].map((id) => ({ id, label: names.get(id) || shown || id }));
  }
  if (!shown && !sourceValue?.value) return null;
  if (["text", "long_text"].includes(type)) return shown || text(raw.text);
  if (type === "email") return text(raw.email) || shown;
  if (type === "phone") return { raw: shown || text(raw.phone), normalized: "", extension: "", country: text(raw.countryShortName).slice(0, 2).toUpperCase() };
  if (type === "link") {
    const candidate = text(raw.url) || shown;
    if (!candidate) return null;
    if (/^https?:\/\//i.test(candidate)) return candidate;
    if (/^\/\//.test(candidate)) return `https:${candidate}`;
    if (/^[a-z][a-z0-9+.-]*:/i.test(candidate)) return null;
    return `https://${candidate}`;
  }
  if (["numbers", "numeric", "progress", "progress_tracking"].includes(type)) return mondayDecimalValue(raw, shown);
  if (type === "rating") return Number(raw.rating ?? shown) || 0;
  if (type === "checkbox") return raw.checked === true || raw.checked === "true" || shown.toLowerCase() === "v" || shown.toLowerCase() === "yes";
  if (type === "date") return datePart(raw.date || shown);
  if (type === "timeline") { const start = datePart(raw.from || raw.start || shown); const end = datePart(raw.to || raw.end || shown.split("-").at(-1)); return start && end ? { start, end } : null; }
  if (type === "hour") return `${String(raw.hour ?? 0).padStart(2, "0")}:${String(raw.minute ?? 0).padStart(2, "0")}`;
  if (type === "week") return text(raw.week || shown);
  if (["status", "color"].includes(type)) return String(raw.index ?? shown);
  if (type === "dropdown") return (raw.ids || shown.split(",")).map(String).map((entry) => entry.trim()).filter(Boolean);
  if (["people", "person", "team"].includes(type)) return [...new Map((raw.personsAndTeams || raw.persons_and_teams || []).filter((entry) => entry?.id).map((entry) => {
    const kind = String(entry.kind || entry.type || type).toLowerCase().includes("team") ? "team" : "person";
    return [`${kind}:${entry.id}`, { id: String(entry.id), type: kind, label: text(entry.name || entry.label) || shown || String(entry.id) }];
  })).values()];
  if (type === "timeline") return null;
  if (type === "time_tracking") return { totalSeconds: Number(raw.duration || raw.totalSeconds || 0), runningSince: raw.running ? new Date().toISOString() : null, entries: [] };
  if (["dependency", "board_relation", "connect_boards", "subitems"].includes(type)) return refs((raw.linkedPulseIds || raw.linkedItemIds || []).map((entry) => entry.linkedPulseId || entry.linkedItemId || entry), shown);
  if (["file", "files"].includes(type)) return refs((raw.files || raw.asset_ids || []).map((entry) => entry.assetId || entry.id || entry), shown);
  if (["tags"].includes(type)) return refs((raw.tag_ids || []).map(String), shown);
  if (type === "location") return Number.isFinite(Number(raw.lat)) && Number.isFinite(Number(raw.lng)) ? { latitude: Number(raw.lat), longitude: Number(raw.lng), address: shown || text(raw.address) } : null;
  if (type === "country") return text(raw.countryCode || raw.country_code || shown).slice(0, 2).toUpperCase();
  if (type === "color_picker") return /^#[0-9a-f]{6}$/i.test(shown) ? shown : null;
  if (type === "world_clock") return shown;
  if (type === "vote") return refs(raw.votersIds || raw.voters_ids || [], shown);
  if (["doc", "monday_doc", "direct_doc"].includes(type)) { const id = text(raw.fileId || raw.object_id || raw.id); return id ? { id, label: shown || id } : null; }
  return shown || sourceValue?.value || null;
}

export function resolveMondayChoiceValue(column, targetColumn, sourceValue, value) {
  if (!['status', 'multi_select'].includes(targetColumn?.type)) return value;
  const targetOptions = Array.isArray(targetColumn?.settings?.options) ? targetColumn.settings.options : [];
  if (!targetOptions.length) return value;
  const sourceOptions = Array.isArray(column?.workFlow?.settings?.options) ? column.workFlow.settings.options : [];
  const sourceLabels = new Map(sourceOptions.map((option) => [String(option.id), text(option.label)]));
  const targetById = new Map(targetOptions.map((option) => [String(option.id), String(option.id)]));
  const targetByLabel = new Map(targetOptions.map((option) => [text(option.label).toLocaleLowerCase(), String(option.id)]));
  const resolve = (candidate, fallbackLabel = '') => {
    const id = String(candidate ?? '').trim();
    if (!id) return null;
    if (targetById.has(id)) return targetById.get(id);
    const label = text(sourceLabels.get(id) || fallbackLabel || id).toLocaleLowerCase();
    return targetByLabel.get(label) || id;
  };
  if (targetColumn.type === 'status') return resolve(value, sourceValue?.text);
  return [...new Set((Array.isArray(value) ? value : [value]).map((entry) => resolve(entry)).filter(Boolean))];
}

async function writableValues(item, analysis, targetBoard, domainActor, identityMappings = {}, onUnresolved = null) {
  const byId = new Map((item.column_values || []).map((value) => [String(value.id), value]));
  const targetColumns = new Map((targetBoard?.columns || []).map((column) => [String(column.settings?.sourceColumnId || ""), column]));
  const result = {};
  for (const column of analysis.columns.filter((entry) => entry.supported && !entry.workFlow.readOnly && entry.workFlow.type !== "name" && !["dependency", "subitems", "subtasks", "file", "files"].includes(entry.mondayType))) {
    try {
      const targetColumn = targetColumns.get(column.columnId);
      if (!targetColumn) throw Object.assign(new Error(`${column.title}: destination column is not part of the active schema.`), { code: "DELTA_SCHEMA_REVIEW_REQUIRED", status: 409, retryable: false, details: { sourceColumnId: column.columnId } });
      const sourceValue = byId.get(column.columnId);
      if (column.connectionTarget?.kind === "work_flow_board") {
        // Native connections are created after all destination identities exist.
        result[targetColumn.id] = [];
        continue;
      }
      let value = convertMondayValue(column, sourceValue);
      value = resolveMondayChoiceValue(column, targetColumn, sourceValue, value);
      if (["assignee_refs", "person_refs", "team_refs"].includes(column.workFlow.type) && Array.isArray(value)) {
        value = value.map((reference) => {
          const expectedKind = column.workFlow.type === "team_refs" ? "team" : column.workFlow.type === "person_refs" ? "person" : reference.type;
          const mapping = identityMappings[`${reference.type}:${reference.id}`] || identityMappings[String(reference.id)];
          if (!mapping?.destinationId || mapping.kind !== expectedKind) return { id: `monday:${reference.type}:${reference.id}`, ...(column.workFlow.type === "assignee_refs" ? { type: reference.type } : {}), label: reference.label || String(reference.id), external: { system: "monday", id: String(reference.id) } };
          return { id: String(mapping.destinationId), ...(column.workFlow.type === "assignee_refs" ? { type: mapping.kind } : {}), label: text(mapping.label) || reference.label || String(mapping.destinationId) };
        });
      }
      const explicitRefs = column.workFlow.type === "domain_refs" && Array.isArray(value) && value.length && value.every((ref) => column.connectionTarget.itemMappings?.[ref.id]);
      if (explicitRefs) value = value.map((ref) => ({ type: column.connectionTarget.domainType, id: column.connectionTarget.itemMappings[ref.id] }));
      const linkedNames = sourceValue?.linked_items?.map((item) => text(item.name)).filter(Boolean);
      const connectionText = text(sourceValue?.display_value ?? sourceValue?.text);
      if (!explicitRefs && column.workFlow.type === "domain_refs" && value?.length && !connectionText && !linkedNames?.length) throw Object.assign(new Error(`${column.title}: Monday did not return names that can be matched to ${column.connectionTarget.label}.`), { code: "MONDAY_CONNECTION_MATCH_REQUIRED", status: 400, details: { columnId: column.columnId } });
      if (!explicitRefs && column.workFlow.type === "domain_refs" && (connectionText || linkedNames?.length)) {
        const domainType = column.connectionTarget.domainType;
        const labels = linkedNames?.length ? linkedNames : connectionText.split(",").map((entry) => entry.trim()).filter(Boolean);
        if (value?.length && labels.length !== value.length) throw Object.assign(new Error(`${column.title}: linked item names are incomplete. Provide explicit item mappings.`), { code: "MONDAY_CONNECTION_MATCH_REQUIRED", status: 400 });
        const resolved = [];
        for (const label of labels) {
          const found = await listWorkFlowDomainObjects({ domainType, query: label, limit: 20, user: domainActor?.user, capabilities: domainActor?.capabilities });
          const exact = found.objects.filter((entry) => entry.label.toLocaleLowerCase() === label.toLocaleLowerCase());
          if (exact.length !== 1 || found.pageInfo?.hasNextPage) throw Object.assign(new Error(`${column.title}: could not uniquely match “${label}” to ${column.connectionTarget.label}. Provide explicit item mappings for ambiguous records.`), { code: "MONDAY_CONNECTION_MATCH_REQUIRED", status: 400, details: { columnId: column.columnId, label, matches: exact.map((entry) => ({ id: entry.entityId, label: entry.label })) } });
          resolved.push({ id: exact[0].entityId, type: domainType, label: exact[0].label });
        }
        value = resolved;
      }
      result[targetColumn.id] = value === "" ? null : value;
    } catch (error) {
      if (error?.code !== "MONDAY_CONNECTION_MATCH_REQUIRED" || !onUnresolved) throw error;
      await onUnresolved({ column, error });
    }
  }
  return result;
}

export async function importUpdates({ context, importJobId, sourceScope, targetId, itemName, updates, startOffset = 0, deadline = Infinity, onProgress = null }) {
  const messageText = message => text(message.text_body || message.body) || (message.assets || []).map(asset => text(asset.name) || "Attachment").join("\n");
  const usable = (updates || []).filter(messageText);
  if (!usable.length) return onProgress ? { count: 0, pending: false } : 0;
  const sql = getWorkFlowSql();
  const bodyFor = update => {
    const bodyText = messageText(update);
    const body = { type: "monday_update", text: bodyText, source: { system: "monday", id: String(update.id || ""), author: update.creator || null, createdAt: update.created_at || null } };
    if (!text(update.text_body || update.body)) body.attachmentIds = update.assets.map(asset => String(asset.id));
    return { bodyText, body };
  };
  const threadKey = `monday:${sourceScope}:item:${targetId}:updates`;
  const created = await createWorkFlowThread({ context, targetKind: "item", targetId, idempotencyKey: threadKey, input: { title: `Updates on ${itemName}`, ...bodyFor(usable[0]) } });
  const sourceIds = usable.flatMap(update => [update.id, ...(update.replies || []).map(reply => reply.id)]).map(String);
  const existing = await sql`SELECT identity.source_kind,identity.source_id,identity.destination_id,identity.content_hash,u.body_json,u.body_text
    FROM work_flow.migration_identity_map identity JOIN work_flow.updates u ON u.id::text=identity.destination_id AND u.organization_id=identity.organization_id
    JOIN work_flow.threads t ON t.id=u.thread_id AND t.target_id=${String(targetId)} AND t.target_kind='item' AND t.organization_id=identity.organization_id
    WHERE identity.organization_id=${context.organizationId} AND identity.source_system='monday' AND identity.source_scope=${sourceScope}
      AND identity.source_kind IN ('update','reply') AND identity.source_id=ANY(${sourceIds}::text[]) AND identity.state='active'`;
  const known = new Map(existing.map(row => [`${row.source_kind}:${row.source_id}`,row]));
  const unchanged = (value,kind) => { const row=known.get(`${kind}:${value.id}`),input=bodyFor(value);return row && row.content_hash===workFlowMigrationContentHash(value) && row.body_text===input.bodyText && isDeepStrictEqual(row.body_json,input.body); };
  if (usable.every(update => unchanged(update,'update') && (update.replies || []).filter(messageText).every(reply => unchanged(reply,'reply')))) {
    if (onProgress) await onProgress(usable.length);
    const count=usable.reduce((count,update)=>count+1+(update.replies||[]).filter(messageText).length,0);
    return onProgress ? {count,pending:false} : count;
  }
  const firstDestination = created.thread.updates[0];
  // Monday normally returns newest updates first. A new update must not take
  // over the destination identity of the thread's original first update.
  const originalFirstSourceId = firstDestination.body?.source?.id || (!created.replayed ? String(usable[0].id) : null);
  const syncBody = async (destination, sourceUpdate, replayed) => {
    const input = bodyFor(sourceUpdate);
    if (!replayed || (destination.bodyText === input.bodyText && isDeepStrictEqual(destination.body, input.body))) return;
    // createThread/addUpdate have already authorized this item's update access.
    // Only content carrying the exact Monday source identity may be refreshed.
    await sql`WITH changed AS (
      UPDATE work_flow.updates SET body_json = ${JSON.stringify(input.body)}::jsonb, body_text = ${input.bodyText}, state = 'edited', edited_at = NOW(), updated_at = NOW(), revision = revision + 1
      WHERE id = ${destination.id} AND organization_id = ${context.organizationId} AND thread_id = ${created.thread.id} AND body_json->'source'->>'system' = 'monday' AND body_json->'source'->>'id' = ${String(sourceUpdate.id)}
        AND (body_text IS DISTINCT FROM ${input.bodyText} OR body_json IS DISTINCT FROM ${JSON.stringify(input.body)}::jsonb)
      RETURNING id
    ) INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, after_json)
      SELECT ${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'monday.update.synced', 'update', changed.id, ${workFlowId()}, ${JSON.stringify({ sourceId: String(sourceUpdate.id), importJobId })}::jsonb FROM changed`;
  };
  let count = 0;
  for (let updateIndex = startOffset; updateIndex < usable.length; updateIndex += 1) {
    if (Date.now() >= deadline) return { count, pending: true };
    const update = usable[updateIndex];
    const cachedParent=unchanged(update,'update') ? known.get(`update:${update.id}`) : null;
    const added = cachedParent
      ? {update:{id:cachedParent.destination_id,bodyText:cachedParent.body_text,body:cachedParent.body_json},replayed:true}
      : String(update.id) === String(originalFirstSourceId)
      ? { update: firstDestination, replayed: created.replayed }
      : await addWorkFlowUpdate({ context, threadId: created.thread.id, idempotencyKey: `${threadKey}:update:${update.id}`, input: bodyFor(update) });
    if(!cachedParent) {
    await syncBody(added.update, update, added.replayed);
    await putWorkFlowMigrationIdentity({ context, importJobId, sourceSystem: "monday", sourceScope, sourceKind: "update", sourceId: update.id, destinationKind: "update", destinationId: added.update.id, content: update, metadata: { targetItemId: targetId, threadId: created.thread.id } });
    }
    count += 1;
    for (const reply of (update.replies || []).filter(messageText)) {
      if(unchanged(reply,'reply')) { count+=1; continue; }
      const saved = await addWorkFlowUpdate({ context, threadId: created.thread.id, idempotencyKey: `${threadKey}:reply:${reply.id}`, input: { ...bodyFor(reply), parentUpdateId: added.update.id } });
      await syncBody(saved.update, reply, saved.replayed);
      await putWorkFlowMigrationIdentity({ context, importJobId, sourceSystem: "monday", sourceScope, sourceKind: "reply", sourceId: reply.id, destinationKind: "update", destinationId: saved.update.id, content: reply, metadata: { targetItemId: targetId, threadId: created.thread.id, parentSourceUpdateId: String(update.id) } });
      count += 1;
    }
    if (onProgress) await onProgress(updateIndex + 1);
  }
  return onProgress ? { count, pending: false } : count;
}

async function persistReadOnlyValues({ context, targetItemId, targetBoard, sourceItem, analysis }) {
  const sql = getWorkFlowSql();
  const schemaVersionId = targetBoard.schemaVersion?.id || targetBoard.board?.activeSchemaVersionId;
  const byId = new Map((sourceItem.column_values || []).map((value) => [String(value.id), value]));
  const targets = new Map(targetBoard.columns.map((column) => [String(column.settings?.sourceColumnId || ""), column]));
  const queries = analysis.columns.filter((column) => column.supported && column.workFlow.readOnly && !["button", "auto_number", "created_at", "updated_at"].includes(column.workFlow.type)).map((column) => {
    const target = targets.get(column.columnId); const value = convertMondayValue(column, byId.get(column.columnId));
    if (!target || value === null || value === "") return null;
    return sql`INSERT INTO work_flow.cell_values (id, organization_id, item_id, column_id, schema_version_id, value_kind, structured_value_json) VALUES (${workFlowId()}, ${context.organizationId}, ${targetItemId}, ${target.id}, ${schemaVersionId}, ${column.workFlow.type}, ${JSON.stringify(value)}::jsonb) ON CONFLICT (item_id, column_id) DO UPDATE SET structured_value_json = EXCLUDED.structured_value_json, value_kind = EXCLUDED.value_kind, updated_at = NOW(), revision = work_flow.cell_values.revision + 1 WHERE work_flow.cell_values.structured_value_json IS DISTINCT FROM EXCLUDED.structured_value_json OR work_flow.cell_values.value_kind IS DISTINCT FROM EXCLUDED.value_kind`;
  }).filter(Boolean);
  if (queries.length) await sql.transaction(queries);
}

async function preserveMondayItemTimestamps({ context, targetItemId, sourceItem }) {
  const createdAt = sourceItem?.created_at && !Number.isNaN(Date.parse(sourceItem.created_at)) ? new Date(sourceItem.created_at).toISOString() : null;
  const updatedAt = sourceItem?.updated_at && !Number.isNaN(Date.parse(sourceItem.updated_at)) ? new Date(sourceItem.updated_at).toISOString() : createdAt;
  if (!createdAt && !updatedAt) return;
  const sql = getWorkFlowSql();
  await sql`
    UPDATE work_flow.items
    SET created_at = COALESCE(${createdAt}::timestamptz, created_at),
      updated_at = COALESCE(${updatedAt}::timestamptz, updated_at)
    WHERE id = ${targetItemId} AND organization_id = ${context.organizationId}
  `;
}

export async function retryMondayImportAssets({ importJobId, concurrency = 6 } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const jobs = await sql`
    SELECT id, organization_id, requested_by_principal_id, board_id, options_json, result_json
    FROM work_flow.import_jobs
    WHERE id = ${importJobId} AND source_kind = 'monday' AND status = 'completed'
    LIMIT 1
  `;
  const job = jobs[0];
  if (!job?.board_id) throw Object.assign(new Error("Completed Monday import not found."), { code: "NOT_FOUND", status: 404 });
  const context = { organizationId: job.organization_id, principalId: job.requested_by_principal_id };
  const targetBoard = await getWorkFlowBoard({ organizationId: context.organizationId, principalId: context.principalId, boardId: job.board_id, includeItems: false });
  if (!targetBoard) throw Object.assign(new Error("The Work Flow destination board is unavailable."), { code: "NOT_FOUND", status: 404 });
  const sourceBoardId = String(job.options_json?.sourceBoardId || job.result_json?.sourceBoardId || "");
  const analysis = job.result_json?.analysis;
  if (!sourceBoardId || !analysis?.columns) throw Object.assign(new Error("The completed import is missing its Monday analysis snapshot."), { code: "VALIDATION_FAILED", status: 409 });
  const sourceScope = `board:${sourceBoardId}`;
  const records = await sql`
    SELECT source_payload_json, destination_item_id
    FROM work_flow.import_records
    WHERE organization_id = ${context.organizationId} AND import_job_id = ${job.id}
      AND status = 'completed' AND destination_item_id IS NOT NULL
    ORDER BY created_at, source_record_key
  `;
  const plannedRecords = records.map((record) => ({ ...record, plannedAssets: planMondayItemAssets(record.source_payload_json, analysis) }));
  const assetIds = [...new Set(plannedRecords.flatMap((record) => record.plannedAssets.map((asset) => String(asset.sourceId))).filter((id) => /^\d+$/.test(id)))];
  const refreshedAssets = new Map((await fetchMondayAssetsByIds(assetIds)).map((asset) => [String(asset.id), {
    name: text(asset.name), publicUrl: text(asset.public_url), fileExtension: text(asset.file_extension),
    sizeBytes: Number(asset.file_size || 0) || null, createdAt: asset.created_at || null, uploadedBy: asset.uploaded_by || null,
  }]));
  let attempted = 0;
  const width = Math.max(1, Math.min(12, Number(concurrency) || 6));
  for (let offset = 0; offset < plannedRecords.length; offset += width) {
    await Promise.all(plannedRecords.slice(offset, offset + width).map(async (record) => {
      if (!record.plannedAssets.length) return;
      attempted += record.plannedAssets.length;
      await importMondayAssets({ context, importJobId: job.id, sourceScope, targetItemId: record.destination_item_id, targetBoard, sourceItem: record.source_payload_json, analysis, refreshedAssets });
    }));
  }
  const [assetCounts, unresolvedCounts] = await Promise.all([
    sql`SELECT count(*)::integer AS count FROM work_flow.migration_identity_map WHERE organization_id = ${context.organizationId} AND source_system = 'monday' AND source_scope = ${sourceScope} AND source_kind = 'asset' AND state = 'active'`,
    sql`SELECT count(*)::integer AS count FROM work_flow.import_reconciliation WHERE organization_id = ${context.organizationId} AND import_job_id = ${job.id} AND category = 'asset' AND outcome = 'unresolved'`,
  ]);
  const imported = Number(assetCounts[0]?.count || 0);
  const unresolved = Number(unresolvedCounts[0]?.count || 0);
  const result = {
    ...(job.result_json || {}),
    imported: { ...(job.result_json?.imported || {}), assets: imported },
    unresolved: { ...(job.result_json?.unresolved || {}), assets: unresolved },
  };
  await sql`UPDATE work_flow.import_jobs SET result_json = ${JSON.stringify(result)}::jsonb WHERE id = ${job.id}`;
  return { importJobId: job.id, boardId: job.board_id, sourceBoardId, attempted, imported, unresolved };
}

export async function retryMondayImportFormulas({ importJobId } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const jobs = await sql`
    SELECT id, organization_id, requested_by_principal_id, board_id, result_json
    FROM work_flow.import_jobs
    WHERE id = ${importJobId} AND source_kind = 'monday' AND status = 'completed'
    LIMIT 1
  `;
  const job = jobs[0];
  if (!job?.board_id) throw Object.assign(new Error("Completed Monday import not found."), { code: "NOT_FOUND", status: 404 });
  const context = { organizationId: job.organization_id, principalId: job.requested_by_principal_id };
  const targetBoard = await getWorkFlowBoard({ organizationId: context.organizationId, principalId: context.principalId, boardId: job.board_id, includeItems: false });
  if (!targetBoard) throw Object.assign(new Error("The Work Flow destination board is unavailable."), { code: "NOT_FOUND", status: 404 });
  const analysis = job.result_json?.analysis;
  if (!Array.isArray(analysis?.columns)) throw Object.assign(new Error("The completed import is missing its Monday analysis snapshot."), { code: "VALIDATION_FAILED", status: 409 });
  const records = await sql`
    SELECT source_payload_json
    FROM work_flow.import_records
    WHERE organization_id = ${context.organizationId} AND import_job_id = ${job.id} AND status = 'completed'
    ORDER BY created_at, source_record_key
  `;
  const source = {
    columns: analysis.columns.map((column) => ({
      id: String(column.columnId),
      type: String(column.mondayType || ""),
      settings: column.workFlow?.settings || {},
    })),
    items: records.map((record) => record.source_payload_json).filter(Boolean),
  };
  const formulas = await importMondayFormulas({ context, importJobId: job.id, source, targetBoard });
  const result = {
    ...(job.result_json || {}),
    imported: { ...(job.result_json?.imported || {}), formulas: formulas.translated },
    unresolved: { ...(job.result_json?.unresolved || {}), formulas: formulas.preserved },
  };
  await sql`UPDATE work_flow.import_jobs SET result_json = ${JSON.stringify(result)}::jsonb WHERE id = ${job.id}`;
  return { importJobId: job.id, boardId: job.board_id, ...formulas };
}

export async function retryMondayImportIdentities({ importJobId, identityMappings = {} } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const jobs = await sql`
    SELECT id, organization_id, requested_by_principal_id, board_id, mapping_json, options_json, result_json
    FROM work_flow.import_jobs
    WHERE id = ${importJobId} AND source_kind = 'monday' AND status = 'completed'
    LIMIT 1
  `;
  const job = jobs[0];
  if (!job?.board_id) throw Object.assign(new Error("Completed Monday import not found."), { code: "NOT_FOUND", status: 404 });
  const context = { organizationId: job.organization_id, principalId: job.requested_by_principal_id };
  const sourceBoardId = String(job.options_json?.sourceBoardId || job.result_json?.sourceBoardId || "");
  if (!sourceBoardId) throw Object.assign(new Error("The completed import is missing its Monday board ID."), { code: "VALIDATION_FAILED", status: 409 });
  const source = await fetchMondayBoardForWorkFlow({ boardId: sourceBoardId, archivedItemIds: job.options_json?.archivedItemIds || [] });
  const existingMappings = { ...(job.mapping_json?.identityMappings || {}), ...(identityMappings || {}) };
  let analysis = analyzeMondayBoardSchema({ ...source, connectionMappings: job.mapping_json?.connectionMappings || {}, automationMappings: job.mapping_json?.automationMappings || {}, identityMappings: existingMappings, archivedPolicy: job.options_json?.archivedPolicy || "exclude", archivedItemIds: job.options_json?.archivedItemIds || [] });
  const mappings = await inferExactMondayIdentityMappings({ context, candidates: analysis.identityCandidates, identityMappings: existingMappings });
  analysis = analyzeMondayBoardSchema({ ...source, connectionMappings: job.mapping_json?.connectionMappings || {}, automationMappings: job.mapping_json?.automationMappings || {}, identityMappings: mappings, archivedPolicy: job.options_json?.archivedPolicy || "exclude", archivedItemIds: job.options_json?.archivedItemIds || [] });
  const matchedCandidates = analysis.identityCandidates.filter((candidate) => mappings[candidate.key]?.destinationId);
  const targetBoard = await getWorkFlowBoard({ organizationId: context.organizationId, principalId: context.principalId, boardId: job.board_id, includeItems: false });
  if (!targetBoard) throw Object.assign(new Error("The Work Flow destination board is unavailable."), { code: "NOT_FOUND", status: 404 });
  const records = await sql`
    SELECT source_payload_json, destination_item_id
    FROM work_flow.import_records
    WHERE organization_id = ${context.organizationId} AND import_job_id = ${job.id}
      AND status = 'completed' AND destination_item_id IS NOT NULL
    ORDER BY created_at, source_record_key
  `;
  const identityAnalysis = { columns: analysis.columns.filter((column) => ["assignee_refs", "person_refs", "team_refs"].includes(column.workFlow?.type)) };
  let updatedItems = 0;
  for (const record of records) {
    const values = await writableValues(record.source_payload_json, identityAnalysis, targetBoard, {}, mappings);
    if (!Object.keys(values).length) continue;
    const current = (await sql`SELECT revision FROM work_flow.items WHERE id = ${record.destination_item_id} AND organization_id = ${context.organizationId} AND board_id = ${job.board_id} AND state <> 'trashed' LIMIT 1`)[0];
    if (!current) continue;
    await updateWorkFlowItem({ context, boardId: job.board_id, itemId: record.destination_item_id, expectedRevision: String(current.revision), idempotencyKey: `monday:${sourceBoardId}:identity-recovery:${record.destination_item_id}`, input: { values } });
    await preserveMondayItemTimestamps({ context, targetItemId: record.destination_item_id, sourceItem: record.source_payload_json });
    updatedItems += 1;
  }
  const access = await importMondayAccess({ context, importJobId: job.id, source, targetBoardId: job.board_id, identityMappings: mappings });
  const sourceScope = `board:${sourceBoardId}`;
  for (const candidate of matchedCandidates) {
    const mapping = mappings[candidate.key];
    await putWorkFlowMigrationIdentity({ context, importJobId: job.id, sourceSystem: "monday", sourceScope, sourceKind: candidate.kind, sourceId: candidate.sourceId, destinationKind: mapping.kind === "team" ? "team" : "staff_user", destinationId: mapping.destinationId, content: candidate, metadata: { label: mapping.label || candidate.label, inferredBy: mapping.inferredBy || null } });
    await putWorkFlowImportReconciliation({ context, importJobId: job.id, category: "identity", sourceKey: candidate.key, destinationKind: mapping.kind === "team" ? "team" : "staff_user", destinationId: mapping.destinationId, outcome: "transformed", details: { sourceLabel: candidate.label, destinationLabel: mapping.label || mapping.destinationId, inferredBy: mapping.inferredBy || null } });
  }
  const result = {
    ...(job.result_json || {}),
    imported: { ...(job.result_json?.imported || {}), grants: access.grants, subscriptions: access.subscriptions },
    unresolved: { ...(job.result_json?.unresolved || {}), access: access.unresolved },
  };
  await sql`
    UPDATE work_flow.import_jobs
    SET mapping_json = ${JSON.stringify({ ...(job.mapping_json || {}), identityMappings: mappings })}::jsonb,
      result_json = ${JSON.stringify(result)}::jsonb
    WHERE id = ${job.id}
  `;
  return { importJobId: job.id, boardId: job.board_id, sourceBoardId, matched: matchedCandidates.length, updatedItems, ...access };
}

export function importMondayBoardToWorkFlow(options = {}) {
  return withMondayImportAuthority(options.context.organizationId, options.boardId, () => importMondayBoard(options));
}

async function importMondayBoard({ context, boardId, connectionMappings = {}, automationMappings = {}, identityMappings = {}, archivedPolicy = "exclude", archivedItemIds = [], migrationMode = "initial", cutoverAcknowledged = false, missingItemPolicy = "preserve", idempotencyKey, domainActor, importJobId = null, workerId = null, timeBudgetMs = 90000, includeHistory = true } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql(); let importId = importJobId;
  if (!importId) {
    const existing = await sql`SELECT id, status, result_json FROM work_flow.import_jobs WHERE organization_id = ${context.organizationId} AND requested_by_principal_id = ${context.principalId} AND options_json->>'idempotencyKey' = ${idempotencyKey} LIMIT 1`;
    if (existing[0]?.status === "completed") return { ...existing[0].result_json, replayed: true };
    if (existing[0]) throw Object.assign(new Error("This Monday import already exists."), { code: "JOB_PENDING", status: 409, retryable: ["queued", "retrying", "running"].includes(existing[0].status), details: { importId: existing[0].id, status: existing[0].status } });
    importId = workFlowId();
    await sql`INSERT INTO work_flow.import_jobs (id, organization_id, source_kind, requested_by_principal_id, status, mapping_json, options_json, started_at, attempts) VALUES (${importId}, ${context.organizationId}, 'monday', ${context.principalId}, 'running', ${JSON.stringify({ connectionMappings, automationMappings, identityMappings })}::jsonb, ${JSON.stringify({ idempotencyKey, sourceBoardId: String(boardId), archivedPolicy, archivedItemIds })}::jsonb, NOW(), 1)`;
  }
  const deadline = Date.now() + timeBudgetMs;
  const heartbeat = async () => {
    if (!workerId) return;
    const rows = await sql`UPDATE work_flow.import_jobs SET last_heartbeat_at = NOW(), leased_at = NOW() WHERE id = ${importId} AND organization_id = ${context.organizationId} AND lease_owner = ${workerId} AND cancel_requested_at IS NULL RETURNING id`;
    if (!rows[0]) throw Object.assign(new Error("Monday import canceled or its lease was lost."), { code: "IMPORT_CANCELED", retryable: false });
  };
  try {
    const discovery = workerId ? await discoverMondayImportSlice({ context, importJobId: importId, boardId, archivedItemIds, deadline, heartbeat }) : { source: await fetchMondayBoardForWorkFlow({ boardId, archivedItemIds }) };
    if (discovery.pending) return { pending: true, importId };
    const source = discovery.source;
    await heartbeat();
    let analysis = analyzeMondayBoardSchema({ ...source, connectionMappings, automationMappings, identityMappings, archivedPolicy, archivedItemIds });
    identityMappings = await inferExactMondayIdentityMappings({ context, candidates: analysis.identityCandidates, identityMappings });
    analysis = analyzeMondayBoardSchema({ ...source, connectionMappings, automationMappings, identityMappings, archivedPolicy, archivedItemIds });
    analysis.columns = enrichMondayChoiceOptions(analysis.columns, source.items);
    if (!analysis.migrationReady) throw Object.assign(new Error("Map every unsupported or connected Monday column before importing."), { code: "MONDAY_MAPPING_REQUIRED", status: 400, details: analysis });
    const columns = analysis.columns.filter((column) => column.supported).map((column) => ({ ...column.workFlow, required: column.workFlow.type === "name" }));
    if (!columns.some((column) => column.type === "name")) columns.unshift({ label: "Item", type: "name", required: true });
    const firstSourceGroup = source.groups[0] || { id: "items", title: "Items", color: "#579bfc" };
    const sourceScope = `board:${source.id}`;
    const jobTarget = importJobId ? (await sql`SELECT board_id AS destination_id FROM work_flow.import_jobs WHERE id = ${importId} AND organization_id = ${context.organizationId} AND board_id IS NOT NULL LIMIT 1`)[0] : null;
    const boardIdentity = jobTarget || (migrationMode === "delta" ? (await sql`SELECT destination_id FROM work_flow.migration_identity_map WHERE organization_id = ${context.organizationId} AND source_system = 'monday' AND source_scope = ${sourceScope} AND source_kind = 'board' AND source_id = ${String(source.id)} AND state = 'active' LIMIT 1`)[0] : null);
    if (migrationMode === "delta" && !boardIdentity) throw Object.assign(new Error("Run an initial Monday import before applying a delta sync."), { code: "DELTA_BASELINE_REQUIRED", status: 409, retryable: false });
    if (migrationMode === "delta" && !cutoverAcknowledged) throw Object.assign(new Error("Confirm the Monday cutover window before applying a delta sync."), { code: "CUTOVER_CONFIRMATION_REQUIRED", status: 409, retryable: false });
    let created;
    if (boardIdentity) {
      const existingBoard = await getWorkFlowBoard({ organizationId: context.organizationId, principalId: context.principalId, boardId: boardIdentity.destination_id, includeItems: false });
      if (!existingBoard) throw Object.assign(new Error("The prior Work Flow destination board is unavailable."), { code: "DELTA_DESTINATION_NOT_FOUND", status: 409, retryable: false });
      created = { ...existingBoard, schemaVersion: { id: existingBoard.board.activeSchemaVersionId }, replayed: true };
    } else created = await createWorkFlowBoard({ context, idempotencyKey: `${idempotencyKey}:board`, input: { name: source.name, description: source.description, boardKind: Object.keys(connectionMappings).length ? "mixed" : "native", visibility: source.boardKind === "public" ? "organization" : "private", columns, initialGroup: { title: firstSourceGroup.title, color: firstSourceGroup.color } } });
    created = await publishMondaySchemaExpansion({ context, targetBoard: created, analysis, allowAdditions: migrationMode === "delta" });
    await sql`UPDATE work_flow.import_jobs SET board_id = ${created.board.id} WHERE id = ${importId}`;
    const priorIdentities = await sql`SELECT identity.source_kind, identity.source_id, identity.destination_id, identity.content_hash, identity.metadata_json, identity.last_import_job_id, previous_job.status AS last_import_status FROM work_flow.migration_identity_map identity LEFT JOIN work_flow.import_jobs previous_job ON previous_job.id = identity.last_import_job_id WHERE identity.organization_id = ${context.organizationId} AND identity.source_system = 'monday' AND identity.source_scope = ${sourceScope} AND identity.state IN ('active','missing')`;
    const identityByKey = new Map(priorIdentities.map((entry) => [`${entry.source_kind}:${entry.source_id}`, entry]));
    const completedRecords = await sql`SELECT source_record_key, destination_item_id FROM work_flow.import_records WHERE organization_id = ${context.organizationId} AND import_job_id = ${importId} AND status = 'completed'`;
    const completedBySourceId = new Map(completedRecords.map((entry) => [String(entry.source_record_key), entry.destination_item_id]));
    const savedCheckpoints = await sql`SELECT phase, status, cursor_json, counters_json FROM work_flow.import_checkpoints WHERE organization_id = ${context.organizationId} AND import_job_id = ${importId}`;
    const checkpointByPhase = new Map(savedCheckpoints.map((entry) => [entry.phase, entry]));
    await putWorkFlowMigrationIdentity({ context, importJobId: importId, sourceSystem: "monday", sourceScope, sourceKind: "board", sourceId: source.id, destinationKind: "board", destinationId: created.board.id, content: source, metadata: { workspaceId: source.workspaceId || null, columnOrder: source.columns.filter(c => c.sourceLevel !== "subitem").map(c => String(c.id)), ...(Array.isArray(source.views) ? { viewOrder: source.views.map(v => String(v.id)) } : {}) } });
    await putWorkFlowImportReconciliation({ context, importJobId: importId, category: "board", sourceKey: source.id, destinationKind: "board", destinationId: created.board.id, outcome: "transformed", details: { sourceName: source.name, destinationName: created.board.name } });
    for (const candidate of analysis.identityCandidates || []) {
      const mapping = identityMappings[candidate.key];
      if (!mapping?.destinationId) {
        await putWorkFlowImportReconciliation({ context, importJobId: importId, category: "identity", sourceKey: candidate.key, outcome: "preserved", severity: "warning", details: { sourceLabel: candidate.label, sourceId: candidate.sourceId, reason: "NO_EXACT_DESTINATION_IDENTITY_MATCH" } });
        continue;
      }
      await putWorkFlowMigrationIdentity({ context, importJobId: importId, sourceSystem: "monday", sourceScope, sourceKind: candidate.kind, sourceId: candidate.sourceId, destinationKind: mapping.kind === "team" ? "team" : "staff_user", destinationId: mapping.destinationId, content: candidate, metadata: { label: mapping.label || candidate.label } });
      await putWorkFlowImportReconciliation({ context, importJobId: importId, category: "identity", sourceKey: candidate.key, destinationKind: mapping.kind === "team" ? "team" : "staff_user", destinationId: mapping.destinationId, outcome: "transformed", details: { sourceLabel: candidate.label, destinationLabel: mapping.label || mapping.destinationId } });
    }
    // A saved layout may put another group first. Keep source ownership tied to its migration identity.
    const firstDestinationGroupId = identityByKey.get(`group:${firstSourceGroup.id}`)?.destination_id;
    let initialDestinationGroup = created.groups[0];
    if (firstDestinationGroupId) {
      [initialDestinationGroup] = await sql`SELECT id, title, color, state, revision FROM work_flow.groups WHERE id = ${firstDestinationGroupId} AND organization_id = ${context.organizationId} AND board_id = ${created.board.id} LIMIT 1`;
      if (!initialDestinationGroup) throw new Error("The mapped Monday group is missing from its destination board.");
    } else if (migrationMode === "delta") {
      initialDestinationGroup = (await createWorkFlowGroup({ context, boardId: created.board.id,
        idempotencyKey: `monday:${sourceScope}:group:${firstSourceGroup.id}`,
        input: { title: firstSourceGroup.title, color: firstSourceGroup.color } })).group;
    }
    const groupIds = new Map([[firstSourceGroup.id, initialDestinationGroup.id]]);
    const destinationGroups = new Map([[String(firstSourceGroup.id), initialDestinationGroup]]);
    const usedGroupIds = new Set([initialDestinationGroup.id]);
    await putWorkFlowMigrationIdentity({ context, importJobId: importId, sourceSystem: "monday", sourceScope, sourceKind: "group", sourceId: firstSourceGroup.id, destinationKind: "group", destinationId: initialDestinationGroup.id, content: firstSourceGroup });
    for (const group of source.groups.slice(1)) {
      const priorGroupId = identityByKey.get(`group:${group.id}`)?.destination_id;
      const priorGroups = priorGroupId ? await sql`SELECT id, title, color, state, revision FROM work_flow.groups WHERE id = ${priorGroupId} AND organization_id = ${context.organizationId} AND board_id = ${created.board.id} LIMIT 1` : [];
      const collision = usedGroupIds.has(priorGroupId);
      const destination = (!collision && priorGroups[0]) || (await createWorkFlowGroup({ context, boardId: created.board.id, idempotencyKey: `monday:${sourceScope}:${collision ? "distinct-group" : "group"}:${group.id}`, input: { title: group.title, color: group.color } })).group;
      usedGroupIds.add(destination.id);
      groupIds.set(group.id, destination.id);
      destinationGroups.set(String(group.id), destination);
      await putWorkFlowMigrationIdentity({ context, importJobId: importId, sourceSystem: "monday", sourceScope, sourceKind: "group", sourceId: group.id, destinationKind: "group", destinationId: destination.id, content: group });
    }
    // The durable discovery checkpoint owns its saved census and hydration cursor.
    // Replacing it here would make every destination slice fetch the source again.
    if (!workerId) await putWorkFlowImportCheckpoint({ context, importJobId: importId, phase: "discovery", status: "completed", counters: { columns: source.columns.length, groups: source.groups.length, items: source.items.length } });
    let viewCount = Number(checkpointByPhase.get("views")?.counters_json?.views || 0);
    if (checkpointByPhase.get("views")?.status !== "completed") { await putWorkFlowImportCheckpoint({ context, importJobId: importId, phase: "views", status: "running", counters: { views: 0 } }); viewCount = await importMondayViews({ context, importJobId: importId, sourceScope, source, targetBoardId: created.board.id, idempotencyKey }); await putWorkFlowImportCheckpoint({ context, importJobId: importId, phase: "views", status: "completed", counters: { views: viewCount } }); }
    let forms = checkpointByPhase.get("forms")?.counters_json || { imported: 0, unresolved: 0 };
    if (checkpointByPhase.get("forms")?.status !== "completed") { await putWorkFlowImportCheckpoint({ context, importJobId: importId, phase: "forms", status: "running" }); forms = await importMondayForms({ context, importJobId: importId, sourceScope, source, targetBoard: created, groupIds }); await putWorkFlowImportCheckpoint({ context, importJobId: importId, phase: "forms", status: "completed", counters: forms }); }
    let formulas = checkpointByPhase.get("formulas")?.counters_json || { translated: 0, preserved: 0 };
    if (checkpointByPhase.get("formulas")?.status !== "completed") { await putWorkFlowImportCheckpoint({ context, importJobId: importId, phase: "formulas", status: "running" }); formulas = await importMondayFormulas({ context, importJobId: importId, source, targetBoard: created }); await putWorkFlowImportCheckpoint({ context, importJobId: importId, phase: "formulas", status: "completed", counters: formulas }); }
    let automations = checkpointByPhase.get("automations")?.counters_json || { imported: 0, preserved: 0, unavailable: 0 };
    if (checkpointByPhase.get("automations")?.status !== "completed") {
      const exposedAutomations = Array.isArray(source.automations) ? source.automations : [];
      automations = { imported: 0, preserved: exposedAutomations.length, unavailable: exposedAutomations.length ? 0 : 1 };
      if (exposedAutomations.length) for (const automation of exposedAutomations) await putWorkFlowImportReconciliation({ context, importJobId: importId, category: "automation", sourceKey: String(automation.id || workFlowMigrationContentHash(automation)), outcome: "preserved", severity: "warning", details: { reason: "MONDAY_AUTOMATION_RECIPE_REVIEW_REQUIRED", sourceDefinition: automation } });
      else await putWorkFlowImportReconciliation({ context, importJobId: importId, category: "automation", sourceKey: `board:${source.id}`, outcome: "unresolved", severity: "warning", details: { reason: "MONDAY_AUTOMATIONS_API_UNAVAILABLE", note: "Monday's public board API does not expose automation recipe definitions. Button columns are mapped to explicit Work Flow automations; other recipes require an exported definition or manual review." } });
      await putWorkFlowImportCheckpoint({ context, importJobId: importId, phase: "automations", status: "completed", counters: automations });
    }
    let access = checkpointByPhase.get("access")?.counters_json || { grants: 0, subscriptions: 0, unresolved: 0 };
    if (checkpointByPhase.get("access")?.status !== "completed") { await putWorkFlowImportCheckpoint({ context, importJobId: importId, phase: "access", status: "running" }); access = await importMondayAccess({ context, importJobId: importId, source, targetBoardId: created.board.id, identityMappings }); await putWorkFlowImportCheckpoint({ context, importJobId: importId, phase: "access", status: "completed", counters: access }); }
    let itemCount = 0; let subitemCount = 0;
    const previousCounters = checkpointByPhase.get("items")?.counters_json || {};
    let updateCount = Number(previousCounters.updates || 0); let assetCount = Number(previousCounters.assets || 0); let unresolvedAssetCount = Number(previousCounters.unresolvedAssets || 0);
    const destinationItemIds = new Map();
    const unresolvedConnection = (sourceItem) => async ({ column, error }) => putWorkFlowImportReconciliation({ context, importJobId: importId, category: "domain_link", sourceKey: `${sourceItem.id}:${column.columnId}`, outcome: "unresolved", severity: "warning", details: { sourceItemId: String(sourceItem.id), sourceColumnId: column.columnId, sourceValue: sourceItem.column_values?.find((value) => String(value.id) === column.columnId) || null, reason: error.code, message: error.message, domainType: column.connectionTarget?.domainType } });
    const rememberCompletedDescendants = (children = []) => {
      for (const child of children) {
        const destinationId = completedBySourceId.get(String(child.id)) || identityByKey.get(`subitem:${child.id}`)?.destination_id;
        if (destinationId) destinationItemIds.set(String(child.id), destinationId);
        subitemCount += 1;
        rememberCompletedDescendants(child.subitems || []);
      }
    };
    const sourceImportFor = async (identity, previousItem) => {
      if (identity?.metadata_json?.mondaySource) return { system: "monday", scope: sourceScope, sourceId: identity.source_id };
      const records = await sql`SELECT record.source_payload_json FROM work_flow.import_records record
        JOIN work_flow.import_jobs job ON job.id = record.import_job_id AND job.organization_id = record.organization_id
        WHERE record.organization_id = ${context.organizationId} AND record.destination_item_id = ${previousItem.id}
          AND record.status = 'completed' AND job.source_kind = 'monday' AND job.status = 'completed'
        ORDER BY job.finished_at DESC, record.created_at DESC LIMIT 1`;
      const prior = records[0]?.source_payload_json;
      let baseline;
      if (prior) {
        try { baseline = { name: prior.name || "Untitled item", groupId: groupIds.get(String(prior.group?.id)) || previousItem.group_id, values: await writableValues(prior, analysis, created, domainActor, identityMappings) }; }
        catch { /* Without a trusted baseline, keep existing values and mark differences. */ }
      }
      return { system: "monday", scope: sourceScope, sourceId: identity.source_id, baseline };
    };
    const importSubitems = async (children = [], parentSourceItem, parentItem) => {
      const importSubitem = async (sourceSubitem) => {
        if (completedBySourceId.has(String(sourceSubitem.id))) {
          destinationItemIds.set(String(sourceSubitem.id), completedBySourceId.get(String(sourceSubitem.id)));
          subitemCount += 1;
          rememberCompletedDescendants(sourceSubitem.subitems || []);
          return;
        }
        const priorSubitemIdentity = identityByKey.get(`subitem:${sourceSubitem.id}`);
        if (migrationMode === "delta" && canSkipMondayImportedItem(priorSubitemIdentity, sourceSubitem, importId)) {
          destinationItemIds.set(String(sourceSubitem.id), priorSubitemIdentity.destination_id);
          subitemCount += 1;
          rememberCompletedDescendants(sourceSubitem.subitems || []);
          return;
        }
        if (workerId && Date.now() >= deadline) throw Object.assign(new Error("Continue the saved import in the next worker slice."), { code: "IMPORT_CONTINUE" });
        await heartbeat();
        const priorSubitemRows = priorSubitemIdentity ? await sql`SELECT id, board_id, group_id, parent_item_id, name, state, revision FROM work_flow.items WHERE id = ${priorSubitemIdentity.destination_id} AND organization_id = ${context.organizationId} AND board_id = ${created.board.id} AND state <> 'trashed' LIMIT 1` : [];
        const subitemInput = { name: sourceSubitem.name || "Untitled subitem", groupId: parentItem.groupId, parentItemId: parentItem.id, values: await writableValues(sourceSubitem, analysis, created, domainActor, identityMappings, unresolvedConnection(sourceSubitem)) };
        const subitem = priorSubitemRows[0] ? await updateWorkFlowItem({ context, boardId: created.board.id, itemId: priorSubitemRows[0].id, expectedRevision: String(priorSubitemRows[0].revision), idempotencyKey: `${idempotencyKey}:delta:item:${sourceSubitem.id}:revision:${priorSubitemRows[0].revision}`, domainActor, input: subitemInput, sourceImport: await sourceImportFor(priorSubitemIdentity, priorSubitemRows[0]) }) : await createWorkFlowItem({ context, boardId: created.board.id, idempotencyKey: `${idempotencyKey}:item:${sourceSubitem.id}`, domainActor, input: subitemInput, sourceImport: {system:"monday"} });
        const currentSubitemRows = await sql`SELECT id, group_id, state, revision FROM work_flow.items WHERE id = ${subitem.item.id} AND organization_id = ${context.organizationId} LIMIT 1`;
        if (currentSubitemRows[0]) subitem.item = { ...subitem.item, groupId: currentSubitemRows[0].group_id, state: currentSubitemRows[0].state, revision: String(currentSubitemRows[0].revision) };
        destinationItemIds.set(String(sourceSubitem.id), subitem.item.id);
        await preserveMondayItemTimestamps({ context, targetItemId: subitem.item.id, sourceItem: sourceSubitem });
        await persistReadOnlyValues({ context, targetItemId: subitem.item.id, targetBoard: created, sourceItem: sourceSubitem, analysis });
        await putWorkFlowMigrationIdentity({ context, importJobId: importId, sourceSystem: "monday", sourceScope, sourceKind: "subitem", sourceId: sourceSubitem.id, destinationKind: "item", destinationId: subitem.item.id, sourceRevision: sourceSubitem.updated_at, content: mondayStableItemSnapshot(sourceSubitem), metadata: { parentSourceId: String(parentSourceItem.id), parentDestinationId: parentItem.id, mondaySource: subitem.sourceSnapshot || { name: subitem.item.name, groupId: subitem.item.groupId, values: { ...Object.fromEntries(Object.keys(subitemInput.values || {}).map((id) => [id, null])), ...subitem.item.values } } } });
        await putWorkFlowImportReconciliation({ context, importJobId: importId, category: "subitem", sourceKey: String(sourceSubitem.id), destinationKind: "item", destinationId: subitem.item.id, outcome: "transformed", details: { parentSourceId: String(parentSourceItem.id), parentDestinationId: parentItem.id } });
        if (includeHistory) {
          const subitemAssets = await importMondayAssets({ context, importJobId: importId, sourceScope, targetItemId: subitem.item.id, targetBoard: created, sourceItem: sourceSubitem, analysis });
          assetCount += subitemAssets.imported; unresolvedAssetCount += subitemAssets.unresolved;
          updateCount += await importUpdates({ context, importJobId: importId, sourceScope, targetId: subitem.item.id, itemName: sourceSubitem.name, updates: sourceSubitem.updates });
        }
        subitemCount += 1;
        await importSubitems(sourceSubitem.subitems || [], sourceSubitem, subitem.item);
        const subitemArchived = String(sourceSubitem.state).toLowerCase() === "archived";
        if (subitemArchived && subitem.item.state !== "archived") await transitionWorkFlowItem({ context, boardId: created.board.id, itemId: subitem.item.id, action: "archive", expectedRevision: subitem.item.revision || "1", cascade: true });
        else if (!subitemArchived && subitem.item.state === "archived") await transitionWorkFlowItem({ context, boardId: created.board.id, itemId: subitem.item.id, action: "restore", expectedRevision: subitem.item.revision || "1", cascade: true });
        await sql`INSERT INTO work_flow.import_records (id, organization_id, import_job_id, source_record_key, source_payload_json, destination_item_id, status) VALUES (${workFlowId()}, ${context.organizationId}, ${importId}, ${String(sourceSubitem.id)}, ${JSON.stringify(sourceSubitem)}::jsonb, ${subitem.item.id}, 'completed') ON CONFLICT (import_job_id, source_record_key) DO UPDATE SET source_payload_json = EXCLUDED.source_payload_json, destination_item_id = EXCLUDED.destination_item_id, status = EXCLUDED.status, error_json = NULL`;
      };
      for (let offset = 0; offset < children.length; offset += 4) {
        const outcomes = await Promise.allSettled(children.slice(offset, offset + 4).map(importSubitem));
        const failure = outcomes.find((outcome) => outcome.status === "rejected" && outcome.reason?.code !== "IMPORT_CONTINUE") || outcomes.find((outcome) => outcome.status === "rejected");
        if (failure) throw failure.reason;
      }
    };
    const importSourceItem = async (sourceItem) => {
      if (completedBySourceId.has(String(sourceItem.id))) {
        destinationItemIds.set(String(sourceItem.id), completedBySourceId.get(String(sourceItem.id)));
        itemCount += 1;
        rememberCompletedDescendants(sourceItem.subitems || []);
        return;
      }
      const priorItemIdentity = identityByKey.get(`item:${sourceItem.id}`);
      if (migrationMode === "delta" && canSkipMondayImportedItem(priorItemIdentity, sourceItem, importId)) {
        destinationItemIds.set(String(sourceItem.id), priorItemIdentity.destination_id);
        itemCount += 1;
        rememberCompletedDescendants(sourceItem.subitems || []);
        return;
      }
      await heartbeat();
      if (importJobId && !workerId) {
        const lease = await sql`UPDATE work_flow.import_jobs SET last_heartbeat_at = NOW(), leased_at = NOW() WHERE id = ${importId} AND organization_id = ${context.organizationId} AND cancel_requested_at IS NULL RETURNING id`;
        if (!lease[0]) throw Object.assign(new Error("Monday import canceled."), { code: "IMPORT_CANCELED", retryable: false });
      }
      const priorItemRows = priorItemIdentity ? await sql`SELECT id, board_id, group_id, parent_item_id, name, state, revision FROM work_flow.items WHERE id = ${priorItemIdentity.destination_id} AND organization_id = ${context.organizationId} AND board_id = ${created.board.id} AND state <> 'trashed' LIMIT 1` : [];
      const itemInput = { name: sourceItem.name || "Untitled item", groupId: groupIds.get(String(sourceItem.group?.id)) || created.groups[0].id, values: await writableValues(sourceItem, analysis, created, domainActor, identityMappings, unresolvedConnection(sourceItem)) };
      const item = priorItemRows[0] ? await updateWorkFlowItem({ context, boardId: created.board.id, itemId: priorItemRows[0].id, expectedRevision: String(priorItemRows[0].revision), idempotencyKey: `${idempotencyKey}:delta:item:${sourceItem.id}:revision:${priorItemRows[0].revision}`, domainActor, input: itemInput, sourceImport: await sourceImportFor(priorItemIdentity, priorItemRows[0]) }) : await createWorkFlowItem({ context, boardId: created.board.id, idempotencyKey: `${idempotencyKey}:item:${sourceItem.id}`, domainActor, input: itemInput, sourceImport: {system:"monday"} });
      const currentItemRows = await sql`SELECT id, group_id, state, revision FROM work_flow.items WHERE id = ${item.item.id} AND organization_id = ${context.organizationId} LIMIT 1`;
      if (currentItemRows[0]) item.item = { ...item.item, groupId: currentItemRows[0].group_id, state: currentItemRows[0].state, revision: String(currentItemRows[0].revision) };
      destinationItemIds.set(String(sourceItem.id), item.item.id);
      await preserveMondayItemTimestamps({ context, targetItemId: item.item.id, sourceItem });
      await persistReadOnlyValues({ context, targetItemId: item.item.id, targetBoard: created, sourceItem, analysis });
      await putWorkFlowMigrationIdentity({ context, importJobId: importId, sourceSystem: "monday", sourceScope, sourceKind: "item", sourceId: sourceItem.id, destinationKind: "item", destinationId: item.item.id, sourceRevision: sourceItem.updated_at, content: mondayStableItemSnapshot(sourceItem), metadata: { parentSourceId: null, mondaySource: item.sourceSnapshot || { name: item.item.name, groupId: item.item.groupId, values: { ...Object.fromEntries(Object.keys(itemInput.values || {}).map((id) => [id, null])), ...item.item.values } } } });
      await putWorkFlowImportReconciliation({ context, importJobId: importId, category: "item", sourceKey: String(sourceItem.id), destinationKind: "item", destinationId: item.item.id, outcome: "transformed", details: { name: sourceItem.name || "Untitled item" } });
      if (includeHistory) {
        const itemAssets = await importMondayAssets({ context, importJobId: importId, sourceScope, targetItemId: item.item.id, targetBoard: created, sourceItem, analysis });
        assetCount += itemAssets.imported; unresolvedAssetCount += itemAssets.unresolved;
        updateCount += await importUpdates({ context, importJobId: importId, sourceScope, targetId: item.item.id, itemName: sourceItem.name, updates: sourceItem.updates });
      }
      itemCount += 1;
      await importSubitems(sourceItem.subitems || [], sourceItem, item.item);
      const itemArchived = String(sourceItem.state).toLowerCase() === "archived";
      if (itemArchived && item.item.state !== "archived") await transitionWorkFlowItem({ context, boardId: created.board.id, itemId: item.item.id, action: "archive", expectedRevision: item.item.revision || "1", cascade: true });
      else if (!itemArchived && item.item.state === "archived") await transitionWorkFlowItem({ context, boardId: created.board.id, itemId: item.item.id, action: "restore", expectedRevision: item.item.revision || "1", cascade: true });
      await sql`INSERT INTO work_flow.import_records (id, organization_id, import_job_id, source_record_key, source_payload_json, destination_item_id, status) VALUES (${workFlowId()}, ${context.organizationId}, ${importId}, ${String(sourceItem.id)}, ${JSON.stringify(sourceItem)}::jsonb, ${item.item.id}, 'completed') ON CONFLICT (import_job_id, source_record_key) DO UPDATE SET source_payload_json = EXCLUDED.source_payload_json, destination_item_id = EXCLUDED.destination_item_id, status = EXCLUDED.status, error_json = NULL`;
      completedBySourceId.set(String(sourceItem.id), item.item.id);
    };
    const itemConcurrency = 4;
    let processed = 0;
    for (let offset = 0; offset < source.items.length; offset += itemConcurrency) {
      const batch = source.items.slice(offset, offset + itemConcurrency);
      const pendingCount = batch.filter((item) => !completedBySourceId.has(String(item.id)) && !(migrationMode === "delta" && canSkipMondayImportedItem(identityByKey.get(`item:${item.id}`), item, importId))).length;
      if (workerId && pendingCount && (processed >= 32 || Date.now() >= deadline)) return { pending: true, importId };
      const outcomes = await Promise.allSettled(batch.map(importSourceItem));
      if (pendingCount) await putWorkFlowImportCheckpoint({ context, importJobId: importId, phase: "items", status: "running", counters: { items: itemCount, subitems: subitemCount, updates: updateCount, assets: assetCount, unresolvedAssets: unresolvedAssetCount, totalItems: source.items.length } });
      const failure = outcomes.find((outcome) => outcome.status === "rejected" && outcome.reason?.code !== "IMPORT_CONTINUE") || outcomes.find((outcome) => outcome.status === "rejected");
      if (failure) throw failure.reason;
      processed += pendingCount;
    }
    await heartbeat();
    const boardLinks = await importMondayBoardLinks({ context, importJobId: importId, source, analysis, targetBoard: created, destinationIds: destinationItemIds, migrationMode, deadline: workerId ? deadline : Infinity, heartbeat });
    if (boardLinks.pending) return { pending: true, importId };
    if (checkpointByPhase.get("archive_groups")?.status !== "completed") for (const sourceGroup of source.groups.filter((group) => group.state === "archived")) {
      const destination = destinationGroups.get(String(sourceGroup.id));
      if (destination) await updateWorkFlowGroup({ context, boardId: created.board.id, groupId: destination.id, expectedRevision: destination.revision || "1", input: { state: "archived" } });
    }
    await putWorkFlowImportCheckpoint({ context, importJobId: importId, phase: "archive_groups", status: "completed" });
    let missingSourceItems = 0;
    if (migrationMode === "delta") {
      const currentSourceIds = new Set(allMondayItems(source.items).map((entry) => String(entry.id)));
      const missing = priorIdentities.filter((entry) => ["item", "subitem"].includes(entry.source_kind) && !currentSourceIds.has(String(entry.source_id))).sort((a, b) => `${a.source_kind}:${a.source_id}`.localeCompare(`${b.source_kind}:${b.source_id}`));
      missingSourceItems = missing.length;
      for (let offset = Number(checkpointByPhase.get("delta_missing")?.cursor_json?.offset || 0); offset < missing.length; offset += 1) {
        if (workerId && Date.now() >= deadline) return { pending: true, importId };
        await heartbeat();
        const identity = missing[offset];
        const destinationRows = await sql`SELECT id, revision, state FROM work_flow.items WHERE id = ${identity.destination_id} AND organization_id = ${context.organizationId} AND board_id = ${created.board.id} AND state <> 'trashed' LIMIT 1`;
        if (missingItemPolicy === "archive" && destinationRows[0] && destinationRows[0].state === "active") await transitionWorkFlowItem({ context, boardId: created.board.id, itemId: destinationRows[0].id, action: "archive", expectedRevision: String(destinationRows[0].revision), cascade: true });
        await putWorkFlowMigrationIdentity({ context, importJobId: importId, sourceSystem: "monday", sourceScope, sourceKind: identity.source_kind, sourceId: identity.source_id, destinationKind: "item", destinationId: identity.destination_id, state: "missing", metadata: { ...(identity.metadata_json || {}), missingItemPolicy } });
        await putWorkFlowImportReconciliation({ context, importJobId: importId, category: "delta_missing", sourceKey: `${identity.source_kind}:${identity.source_id}`, destinationKind: "item", destinationId: identity.destination_id, outcome: missingItemPolicy === "archive" ? "transformed" : "preserved", severity: "warning", details: { policy: missingItemPolicy, note: "The source item was not returned by Monday during delta sync." } });
        await putWorkFlowImportCheckpoint({ context, importJobId: importId, phase: "delta_missing", cursor: { offset: offset + 1 }, counters: { items: offset + 1, totalItems: missing.length }, status: offset + 1 === missing.length ? "completed" : "running" });
      }
    }
    await putWorkFlowImportCheckpoint({ context, importJobId: importId, phase: "items", status: "completed", counters: { items: itemCount, subitems: subitemCount, updates: updateCount, assets: assetCount, unresolvedAssets: unresolvedAssetCount, totalItems: source.items.length } });
    const edgePlan = planMondayNativeEdges({ items: source.items, analysis, destinationIds: destinationItemIds });
    let dependencyCount = Number(checkpointByPhase.get("native_edges")?.cursor_json?.dependencies || 0);
    let unresolvedCount = Number(checkpointByPhase.get("native_edges")?.cursor_json?.unresolved || 0);
    const saveEdges = (status = "running") => putWorkFlowImportCheckpoint({ context, importJobId: importId, phase: "native_edges", status, cursor: { dependencies: dependencyCount, unresolved: unresolvedCount }, counters: { dependencies: dependencyCount, unresolved: unresolvedCount } });
    for (const dependency of edgePlan.dependencies.slice(dependencyCount)) {
      if (workerId && Date.now() >= deadline) return { pending: true, importId };
      await heartbeat();
      const createdDependency = await createWorkFlowDependency({ context, itemId: dependency.successorItemId, input: { predecessorItemId: dependency.predecessorItemId, successorItemId: dependency.successorItemId, dependencyType: "finish_start" } });
      dependencyCount += 1;
      await putWorkFlowImportReconciliation({ context, importJobId: importId, category: "dependency", sourceKey: dependency.sourceKey, destinationKind: "dependency", destinationId: createdDependency.dependency.id, outcome: "transformed", details: { sourceColumnId: dependency.columnId, sourcePredecessorId: dependency.linkedSourceItemId, sourceSuccessorId: dependency.sourceItemId } });
      await saveEdges();
    }
    for (const unresolved of edgePlan.unresolved.slice(unresolvedCount)) {
      if (workerId && Date.now() >= deadline) return { pending: true, importId };
      await heartbeat();
      await putWorkFlowImportReconciliation({ context, importJobId: importId, category: "dependency", sourceKey: unresolved.sourceKey, outcome: "unresolved", severity: "warning", details: { sourceColumnId: unresolved.columnId, sourceItemId: unresolved.sourceItemId, linkedSourceItemId: unresolved.linkedSourceItemId, reason: "LINKED_ITEM_NOT_IMPORTED" } });
      unresolvedCount += 1;
      await saveEdges();
    }
    await saveEdges("completed");
    if (workerId) {
      itemCount = source.items.length;
      const snapshotItems = allMondayItems(source.items);
      subitemCount = snapshotItems.length - itemCount;
      const [updates] = await sql`SELECT COUNT(*) AS imported FROM work_flow.migration_identity_map WHERE organization_id = ${context.organizationId} AND last_import_job_id = ${importId} AND source_system = 'monday' AND source_scope = ${sourceScope} AND source_kind IN ('update','reply') AND state = 'active'`;
      updateCount = Number(updates?.imported || 0);
      const [assets] = await sql`SELECT COUNT(*) FILTER (WHERE outcome = 'transformed') AS imported, COUNT(*) FILTER (WHERE outcome = 'unresolved') AS unresolved FROM work_flow.import_reconciliation WHERE import_job_id = ${importId} AND category = 'asset'`;
      assetCount = Number(assets?.imported || 0);
      unresolvedAssetCount = Number(assets?.unresolved || 0);
    }
    const [unresolvedLinks] = await sql`SELECT COUNT(*) AS count FROM work_flow.import_reconciliation WHERE import_job_id = ${importId} AND organization_id = ${context.organizationId} AND category = 'board_link' AND outcome = 'unresolved'`;
    const result = { board: created.board, sourceBoardId: source.id, sourceFullDiscoveryAt: source.sourceFullDiscoveryAt || new Date().toISOString(), migrationMode, historyIncluded: includeHistory, imported: { items: itemCount, subitems: subitemCount, updates: updateCount, dependencies: dependencyCount, assets: assetCount, views: viewCount, forms: forms.imported, formulas: formulas.translated, automations: automations.imported, grants: access.grants, subscriptions: access.subscriptions }, unresolved: { boardLinks: Number(unresolvedLinks?.count || 0), dependencies: edgePlan.unresolved.length, assets: unresolvedAssetCount, forms: forms.unresolved, formulas: formulas.preserved, automations: automations.preserved + automations.unavailable, access: access.unresolved, missingSourceItems }, analysis, replayed: false };
    // Publish the frozen census order only after the complete import owns its lease.
    // Include skipped delta rows because movement need not change any cell value.
    const itemIds = [];
    const itemGroups = [];
    for (const root of source.items) {
      const groupId = groupIds.get(root.group?.id) || initialDestinationGroup.id;
      for (const item of allMondayItems([root])) {
        itemIds.push(destinationItemIds.get(String(item.id)));
        itemGroups.push(groupId);
      }
    }
    const orderedGroups = source.groups.map(group => groupIds.get(group.id));
    if ([...itemIds, ...orderedGroups].some(id => !id)) throw new Error("Monday order contains an unmapped record.");
    const orderReady = new Set(itemIds).size === itemIds.length && new Set(orderedGroups).size === orderedGroups.length;
    if (orderReady) result.sourceOrderVersion = 1;
    else await putWorkFlowImportReconciliation({ context, importJobId: importId, category: "identity", sourceKey: sourceScope,
      outcome: "unresolved", severity: "warning", details: { reason: "AMBIGUOUS_ORDER_IDENTITIES" } });
    const finished = await sql`WITH finished_job AS (
      UPDATE work_flow.import_jobs SET status = 'completed', result_json = ${JSON.stringify(result)}::jsonb, error_json = NULL, finished_at = NOW(), leased_at = NULL, lease_owner = NULL, last_heartbeat_at = NOW() WHERE id = ${importId} AND cancel_requested_at IS NULL AND (${workerId}::text IS NULL OR lease_owner = ${workerId}) RETURNING id
    ), ranked_items AS (
      UPDATE work_flow.items item SET rank = lpad(position::text, 12, '0'), group_id=ordered.group_id
      FROM unnest(${orderReady ? itemIds : []}::uuid[], ${orderReady ? itemGroups : []}::uuid[]) WITH ORDINALITY AS ordered(id, group_id, position), finished_job
      WHERE item.id = ordered.id AND item.board_id = ${created.board.id} AND item.organization_id = ${context.organizationId}
        AND (item.rank IS DISTINCT FROM lpad(position::text, 12, '0') OR item.group_id IS DISTINCT FROM ordered.group_id) RETURNING item.id
    ), ranked_groups AS (
      UPDATE work_flow.groups g SET rank = lpad(position::text, 12, '0'), title=ordered.title, color=ordered.color
      FROM unnest(${orderReady ? orderedGroups : []}::uuid[], ${orderReady ? source.groups.map(g=>g.title) : []}::text[],
        ${orderReady ? source.groups.map(g=>g.color) : []}::text[]) WITH ORDINALITY AS ordered(id, title, color, position), finished_job
      WHERE g.id = ordered.id AND g.board_id = ${created.board.id} AND g.organization_id = ${context.organizationId}
        AND (g.rank IS DISTINCT FROM lpad(position::text, 12, '0') OR g.title IS DISTINCT FROM ordered.title OR g.color IS DISTINCT FROM ordered.color) RETURNING g.id
    ), bumped AS (
      UPDATE work_flow.boards SET revision = revision + 1, updated_at = NOW()
      WHERE id = ${created.board.id} AND (EXISTS (SELECT FROM ranked_items) OR EXISTS (SELECT FROM ranked_groups))
    ) SELECT id FROM finished_job`;
    if (workerId && !finished.length) throw Object.assign(new Error("Monday import canceled or its lease was lost."), { code: "IMPORT_CANCELED", retryable: false });
    return result;
  } catch (error) {
    if (error?.code === "IMPORT_CONTINUE") return { pending: true, importId };
    const [lastItemCheckpoint] = await sql`SELECT cursor_json, counters_json FROM work_flow.import_checkpoints WHERE import_job_id = ${importId} AND phase = 'items' LIMIT 1`;
    await putWorkFlowImportCheckpoint({ context, importJobId: importId, phase: "items", status: "failed", cursor: lastItemCheckpoint?.cursor_json || {}, counters: lastItemCheckpoint?.counters_json || {}, error: { code: error?.code || "IMPORT_FAILED", message: error?.message || "Monday import failed." } });
    if (!importJobId) await sql`UPDATE work_flow.import_jobs SET status = 'failed', error_json = ${JSON.stringify({ code: error?.code || "IMPORT_FAILED", message: error?.message || "Monday import failed." })}::jsonb, finished_at = NOW(), leased_at = NULL, lease_owner = NULL WHERE id = ${importId}`;
    throw error;
  }
}

export async function enqueueMondayBoardImport({ context, boardId, connectionMappings = {}, automationMappings = {}, identityMappings = {}, archivedPolicy = "exclude", archivedItemIds = [], migrationMode = "initial", cutoverAcknowledged = false, missingItemPolicy = "preserve", idempotencyKey, domainActor } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const existing = await sql`SELECT id, board_id, status, result_json, error_json, created_at FROM work_flow.import_jobs WHERE organization_id = ${context.organizationId} AND requested_by_principal_id = ${context.principalId} AND options_json->>'idempotencyKey' = ${idempotencyKey} LIMIT 1`;
  if (existing[0]) return { job: { id: existing[0].id, boardId: existing[0].board_id, status: existing[0].status, result: existing[0].result_json, error: existing[0].error_json, createdAt: existing[0].created_at }, replayed: true };
  const importId = workFlowId();
  const actor = { user: domainActor?.user ? { id: domainActor.user.id, role: domainActor.user.role, email: domainActor.user.email } : null, capabilities: domainActor?.capabilities || null };
  const options = { idempotencyKey, sourceBoardId: String(boardId), archivedPolicy, archivedItemIds, migrationMode, cutoverAcknowledged, missingItemPolicy, workspaceId: context.workspaceId || null, domainActor: actor };
  const [, inserted] = await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`monday-sync:${context.organizationId}:${boardId}`}, 0))`,
    sql`INSERT INTO work_flow.import_jobs (id, organization_id, source_kind, requested_by_principal_id, status, mapping_json, options_json, available_at)
      SELECT ${importId}, ${context.organizationId}, 'monday', ${context.principalId}, 'queued', ${JSON.stringify({ connectionMappings, automationMappings, identityMappings })}::jsonb, ${JSON.stringify(options)}::jsonb, NOW()
      WHERE NOT EXISTS (SELECT 1 FROM work_flow.import_jobs pending WHERE pending.organization_id = ${context.organizationId}
        AND pending.source_kind = 'monday' AND pending.options_json->>'sourceBoardId' = ${String(boardId)}
        AND pending.status IN ('queued','running','retrying'))
      AND (${migrationMode !== "initial"} OR NOT EXISTS (SELECT 1 FROM work_flow.migration_identity_map identity
        WHERE identity.organization_id = ${context.organizationId} AND identity.source_system = 'monday'
        AND identity.source_scope = ${`board:${boardId}`} AND identity.source_kind = 'board' AND identity.source_id = ${String(boardId)}))
      ON CONFLICT DO NOTHING RETURNING id`,
  ]);
  if (!inserted.length) {
    const [replay] = await sql`SELECT id, board_id, status, result_json, error_json, created_at FROM work_flow.import_jobs
      WHERE organization_id = ${context.organizationId} AND requested_by_principal_id = ${context.principalId} AND options_json->>'idempotencyKey' = ${idempotencyKey} LIMIT 1`;
    if (replay) return { job: { id: replay.id, boardId: replay.board_id, status: replay.status, result: replay.result_json, error: replay.error_json, createdAt: replay.created_at }, replayed: true };
    throw Object.assign(new Error("This Monday board already has a destination or a pending import. Review the existing import before syncing."), { code: "MONDAY_IMPORT_CONFLICT", status: 409 });
  }
  return { job: { id: importId, boardId: null, status: "queued", result: null, error: null }, replayed: false };
}

export function planMondayDeltaChanges({ source, identities = [] } = {}) {
  const current = [];
  const add = (sourceKind, sourceId, value) => { if (sourceId !== null && sourceId !== undefined && String(sourceId)) current.push({ sourceKind, sourceId: String(sourceId), contentHash: workFlowMigrationContentHash(["item", "subitem"].includes(sourceKind) ? mondayStableItemSnapshot(value) : value), value }); };
  add("board", source?.id, source);
  for (const group of source?.groups || []) add("group", group.id, group);
  for (const view of source?.views || []) { add("view", view.id, view); if (mapMondayViewType(view.type) === "form") add("form", view.id, view); }
  const addItem = (item, kind) => { add(kind, item.id, item); for (const asset of planMondayItemAssets(item, { columns: (source?.columns || []).map((column) => ({ columnId: String(column.id), mondayType: String(column.type) })) })) add("asset", asset.sourceId, asset); for (const update of item.updates || []) { add("update", update.id, update); for (const reply of update.replies || []) add("reply", reply.id, reply); } };
  const visit = (item, kind) => { addItem(item, kind); for (const child of item.subitems || []) visit(child, "subitem"); };
  for (const item of source?.items || []) visit(item, "item");
  const previous = new Map(identities.map((identity) => [`${identity.source_kind || identity.sourceKind}:${identity.source_id || identity.sourceId}`, identity]));
  const currentKeys = new Set(current.map((entry) => `${entry.sourceKind}:${entry.sourceId}`));
  const changes = current.map((entry) => {
    const prior = previous.get(`${entry.sourceKind}:${entry.sourceId}`);
    return { sourceKind: entry.sourceKind, sourceId: entry.sourceId, action: !prior ? "create" : (prior.content_hash || prior.contentHash) === entry.contentHash ? "unchanged" : "update", destinationKind: prior?.destination_kind || prior?.destinationKind || null, destinationId: prior?.destination_id || prior?.destinationId || null, previousHash: prior?.content_hash || prior?.contentHash || null, currentHash: entry.contentHash };
  });
  for (const identity of identities) {
    const key = `${identity.source_kind || identity.sourceKind}:${identity.source_id || identity.sourceId}`;
    if (!currentKeys.has(key) && ["item", "subitem", "asset", "update", "reply", "group", "view", "form"].includes(identity.source_kind || identity.sourceKind)) changes.push({ sourceKind: identity.source_kind || identity.sourceKind, sourceId: String(identity.source_id || identity.sourceId), action: "missing", destinationKind: identity.destination_kind || identity.destinationKind || null, destinationId: identity.destination_id || identity.destinationId || null, previousHash: identity.content_hash || identity.contentHash || null, currentHash: null });
  }
  const summary = changes.reduce((result, change) => ({ ...result, [change.action]: (result[change.action] || 0) + 1 }), { create: 0, update: 0, unchanged: 0, missing: 0 });
  return { summary, changes };
}

export async function analyzeMondayBoardDelta({ context, boardId, archivedItemIds = [], deferDiscovery = false } = {}) {
  await ensureWorkFlowPlatformSchema();
  const source = deferDiscovery ? { id: String(boardId) } : await fetchMondayBoardForWorkFlow({ boardId, archivedItemIds });
  const sourceScope = `board:${source.id}`;
  const identities = await getWorkFlowSql()`SELECT source_kind, source_id, destination_kind, destination_id, content_hash, state, metadata_json FROM work_flow.migration_identity_map WHERE organization_id = ${context.organizationId} AND source_system = 'monday' AND source_scope = ${sourceScope} AND state IN ('active','missing')`;
  if (!identities.some((entry) => entry.source_kind === "board")) throw Object.assign(new Error("Run an initial Monday import before planning a delta sync."), { code: "DELTA_BASELINE_REQUIRED", status: 409 });
  if (deferDiscovery) return { source: { boardId: String(source.id) }, sourceScope, deferred: true, baselineItems: identities.filter((entry) => ["item", "subitem"].includes(entry.source_kind)).length };
  return { source: { boardId: String(source.id), boardName: source.name, fetchedAt: new Date().toISOString() }, sourceScope, ...planMondayDeltaChanges({ source, identities }) };
}
