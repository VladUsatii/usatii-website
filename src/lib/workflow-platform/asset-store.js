import "server-only";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { workFlowId } from "@/lib/workflow-platform/ids";
import { getEffectiveWorkFlowFieldPolicies } from "@/lib/workflow-platform/field-policy";
import { assertWorkFlowBoardPermission } from "@/lib/workflow-platform/store";

function mapAsset(row) {
  return {
    id: row.id,
    columnId: row.column_id || null,
    logicalName: row.logical_name,
    author: row.author_name || "Staff",
    classification: row.classification,
    retentionClass: row.retention_class,
    legalHold: row.legal_hold,
    state: row.state,
    revision: String(row.revision),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version_id ? {
      id: row.version_id,
      versionNumber: Number(row.version_number),
      originalFilename: row.original_filename,
      contentType: row.content_type,
      sizeBytes: Number(row.size_bytes),
      checksumSha256: row.checksum_sha256,
      scanStatus: row.scan_status,
      createdAt: row.version_created_at,
      downloadUrl: `/api/work-flow/v1/assets/${row.id}/download`,
    } : null,
  };
}

async function authorizeTarget(context, targetKind, targetId, permission) {
  if (targetKind !== "item") throw Object.assign(new Error("Only item attachments are available in this surface."), { code: "VALIDATION_FAILED", status: 400 });
  const sql = getWorkFlowSql();
  const rows = await sql`SELECT board_id FROM work_flow.items WHERE id = ${targetId} AND organization_id = ${context.organizationId} AND state <> 'deleted' LIMIT 1`;
  if (!rows[0]) throw Object.assign(new Error("Attachment target not found."), { code: "NOT_FOUND", status: 404 });
  await assertWorkFlowBoardPermission({ ...context, boardId: rows[0].board_id, permission });
  return rows[0].board_id;
}

async function assetFieldPolicies(context, boardId) {
  const sql = getWorkFlowSql();
  const rows = await sql`SELECT owner_principal_id FROM work_flow.boards WHERE id=${boardId} AND organization_id=${context.organizationId} LIMIT 1`;
  return getEffectiveWorkFlowFieldPolicies({...context,boardId,ownerPrincipalId:rows[0]?.owner_principal_id});
}
const readableAsset = (row, policies) => !row.column_id || !["deny","redact"].includes(policies.get(row.column_id)?.readEffect);

export async function authorizeWorkFlowAssetUpload({ context, targetKind, targetId, assetId }) {
  await ensureWorkFlowPlatformSchema();
  if (assetId) {
    const sql = getWorkFlowSql();
    const rows = await sql`SELECT target_kind, target_id FROM work_flow.asset_links WHERE asset_id = ${assetId} AND organization_id = ${context.organizationId} AND state = 'active' LIMIT 1`;
    if (!rows[0]) throw Object.assign(new Error("Attachment not found."), { code: "NOT_FOUND", status: 404 });
    targetKind = rows[0].target_kind; targetId = rows[0].target_id;
  }
  return authorizeTarget(context, targetKind, targetId, "item.update");
}

export async function listWorkFlowAssetsForTarget({ context, targetKind, targetId, columnId = null } = {}) {
  await ensureWorkFlowPlatformSchema();
  const boardId = await authorizeTarget(context, targetKind, targetId, "item.read");
  const policies = await assetFieldPolicies(context, boardId);
  const sql = getWorkFlowSql();
  const rows = await sql`
    SELECT link.column_id, asset.*, uploader.display_name AS author_name, version.id AS version_id, version.version_number, version.original_filename, version.content_type,
      version.size_bytes, version.checksum_sha256, version.scan_status, version.created_at AS version_created_at
    FROM work_flow.asset_links link
    JOIN work_flow.assets asset ON asset.id = link.asset_id AND asset.organization_id = link.organization_id
    LEFT JOIN work_flow.asset_versions version ON version.id = COALESCE(link.asset_version_id, asset.active_version_id)
    LEFT JOIN work_flow.principals uploader ON uploader.id=version.uploaded_by_principal_id AND uploader.organization_id=link.organization_id
    WHERE link.organization_id = ${context.organizationId} AND link.target_kind = ${targetKind} AND link.target_id = ${targetId}
      AND (${columnId}::text IS NULL OR link.column_id::text = ${columnId})
      AND link.state = 'active' AND asset.state = 'active'
    ORDER BY link.rank, link.created_at
  `;
  return { assets: rows.filter(row=>readableAsset(row,policies)).map(mapAsset) };
}

export async function listWorkFlowAssetsForBoard({ context, boardId } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "item.read" });
  const sql = getWorkFlowSql();
  const rows = await sql`
    SELECT link.target_id AS item_id, link.column_id, asset.*, uploader.display_name AS author_name, version.id AS version_id, version.version_number,
      version.original_filename, version.content_type, version.size_bytes, version.checksum_sha256,
      version.scan_status, version.created_at AS version_created_at
    FROM work_flow.asset_links link
    JOIN work_flow.items item ON item.id = link.target_id AND item.organization_id = link.organization_id
      AND item.board_id = ${boardId} AND item.state <> 'deleted'
    JOIN work_flow.assets asset ON asset.id = link.asset_id AND asset.organization_id = link.organization_id
    LEFT JOIN work_flow.asset_versions version ON version.id = COALESCE(link.asset_version_id, asset.active_version_id)
    LEFT JOIN work_flow.principals uploader ON uploader.id=version.uploaded_by_principal_id AND uploader.organization_id=link.organization_id
    WHERE link.organization_id = ${context.organizationId} AND link.target_kind = 'item'
      AND link.state = 'active' AND asset.state = 'active'
    ORDER BY item.rank, link.rank, link.created_at
  `;
  const policies = await assetFieldPolicies(context, boardId);
  return { attachments: rows.filter(row=>readableAsset(row,policies)).map((row) => ({ itemId: row.item_id, asset: mapAsset(row) })) };
}

export async function createWorkFlowAssetForTarget({ context, targetKind, targetId, columnId = null, upload, checksumSha256, idempotencyKey = null } = {}) {
  await ensureWorkFlowPlatformSchema();
  const boardId = await authorizeTarget(context, targetKind, targetId, "item.update");
  const sql = getWorkFlowSql();
  if (columnId) {
    const columns = await sql`SELECT column_record.id,version.read_only FROM work_flow.columns column_record JOIN work_flow.boards board ON board.id = column_record.board_id JOIN work_flow.column_versions version ON version.column_id = column_record.id AND version.schema_version_id = board.active_schema_version_id WHERE column_record.id = ${columnId} AND column_record.board_id = ${boardId} AND column_record.organization_id = ${context.organizationId} AND version.field_type_key = 'asset_refs' LIMIT 1`;
    const policies = await assetFieldPolicies(context, boardId);
    if(columns[0]?.read_only || policies.get(columnId)?.writeEffect === "deny") throw Object.assign(new Error("You cannot attach files to this column."),{code:"ACCESS_DENIED",status:403});
    if (!columns[0]) throw Object.assign(new Error("Files column not found on this board."), { code: "VALIDATION_FAILED", status: 400 });
  }
  if (idempotencyKey) {
    const existing = await sql`SELECT asset.id, asset.active_version_id, asset.state FROM work_flow.assets asset WHERE asset.organization_id = ${context.organizationId} AND asset.idempotency_key = ${String(idempotencyKey)} LIMIT 1`;
    if (existing[0]) {
      if (String(idempotencyKey).startsWith("shared:") && existing[0].state === "archived") {
        await sql.transaction([
          sql`UPDATE work_flow.assets SET state='active',revision=revision+1,updated_at=NOW() WHERE id=${existing[0].id} AND organization_id=${context.organizationId}`,
          sql`UPDATE work_flow.asset_links SET state='active' WHERE asset_id=${existing[0].id} AND organization_id=${context.organizationId} AND target_kind=${targetKind} AND target_id=${targetId} AND column_id IS NOT DISTINCT FROM ${columnId}::uuid`,
        ]);
      }
      return { assetId: existing[0].id, versionId: existing[0].active_version_id, replayed: true };
    }
  }
  const assetId = workFlowId();
  const versionId = workFlowId();
  const linkId = workFlowId();
  const rank = `${Date.now().toString(36)}-${assetId}`;
  const correlationId = workFlowId();
  await sql.transaction([
    sql`INSERT INTO work_flow.assets (id, organization_id, logical_name, owner_principal_id, active_version_id, classification, retention_class, idempotency_key) VALUES (${assetId}, ${context.organizationId}, ${upload.name}, ${context.principalId}, NULL, 'internal', 'operational', ${idempotencyKey ? String(idempotencyKey) : null})`,
    sql`INSERT INTO work_flow.asset_versions (id, organization_id, asset_id, version_number, storage_provider, storage_key, source_url_encrypted, original_filename, content_type, size_bytes, checksum_sha256, scan_status, scan_details_json, uploaded_by_principal_id) VALUES (${versionId}, ${context.organizationId}, ${assetId}, 1, 'r2_private', ${upload.pathname}, ${upload.url || null}, ${upload.name}, ${upload.contentType}, ${upload.size}, ${checksumSha256}, 'clean', ${JSON.stringify({ method: "mime-and-extension-policy", checkedAt: new Date().toISOString() })}::jsonb, ${context.principalId})`,
    sql`UPDATE work_flow.assets SET active_version_id = ${versionId} WHERE id = ${assetId}`,
    sql`INSERT INTO work_flow.asset_links (id, organization_id, asset_id, asset_version_id, target_kind, target_id, column_id, label, rank, linked_by_principal_id) VALUES (${linkId}, ${context.organizationId}, ${assetId}, ${versionId}, ${targetKind}, ${targetId}, ${columnId}, ${upload.name}, ${rank}, ${context.principalId})`,
    sql`INSERT INTO work_flow.activity_events (id, organization_id, board_id, target_kind, target_id, actor_principal_id, event_type, summary, details_json) VALUES (${workFlowId()}, ${context.organizationId}, ${boardId}, ${targetKind}, ${targetId}, ${context.principalId}, 'asset.attached', ${`Attached ${upload.name}`}, ${JSON.stringify({ assetId, versionId, sizeBytes: upload.size, checksumSha256 })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'asset', ${assetId}, 1, 'workflow.asset.attached', ${JSON.stringify({ boardId, assetId, versionId, targetKind, targetId, columnId, filename: upload.name })}::jsonb, ${correlationId})`,
  ]);
  return { assetId, versionId };
}

export async function getWorkFlowAssetDownload({ context, assetId } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const rows = await sql`
    SELECT asset.*, version.id AS version_id, version.version_number, version.storage_provider, version.storage_key, version.source_url_encrypted,
      version.original_filename, version.content_type, version.size_bytes, version.checksum_sha256, version.scan_status,
      version.created_at AS version_created_at, link.target_kind, link.target_id, link.column_id
    FROM work_flow.assets asset
    JOIN work_flow.asset_versions version ON version.id = asset.active_version_id
    JOIN work_flow.asset_links link ON link.asset_id = asset.id AND link.state = 'active'
    WHERE asset.id = ${assetId} AND asset.organization_id = ${context.organizationId} AND asset.state = 'active'
    ORDER BY link.created_at LIMIT 1
  `;
  const row = rows[0];
  if (!row) throw Object.assign(new Error("Attachment not found."), { code: "NOT_FOUND", status: 404 });
  const boardId = await authorizeTarget(context, row.target_kind, row.target_id, "item.read");
  if(!readableAsset(row,await assetFieldPolicies(context,boardId))) throw Object.assign(new Error("File is restricted."),{code:"ACCESS_DENIED",status:403});
  if (row.scan_status !== "clean") throw Object.assign(new Error("This attachment is not available because its security scan is incomplete."), { code: "ACCESS_DENIED", status: 403 });
  return { asset: mapAsset(row), storageProvider: row.storage_provider, storageKey: row.storage_key, sourceUrl: row.source_url_encrypted };
}

export async function updateWorkFlowAsset({ context, assetId, input, expectedRevision } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const rows = await sql`SELECT asset.*, link.target_kind, link.target_id FROM work_flow.assets asset JOIN work_flow.asset_links link ON link.asset_id = asset.id AND link.state = 'active' WHERE asset.id = ${assetId} AND asset.organization_id = ${context.organizationId} AND asset.state = 'active' ORDER BY link.created_at LIMIT 1`;
  const asset = rows[0];
  if (!asset) throw Object.assign(new Error("Attachment not found."), { code: "NOT_FOUND", status: 404 });
  await authorizeTarget(context, asset.target_kind, asset.target_id, "item.update");
  if (String(asset.revision) !== String(expectedRevision)) throw Object.assign(new Error("The attachment changed after it was opened."), { code: "REVISION_CONFLICT", status: 409 });
  const logicalName = input?.logicalName === undefined ? asset.logical_name : String(input.logicalName || "").trim().slice(0, 300);
  if (!logicalName) throw Object.assign(new Error("Attachment name is required."), { code: "VALIDATION_FAILED", status: 400 });
  const nextState = input?.state || asset.state;
  await sql.transaction([
    sql`UPDATE work_flow.assets SET logical_name = ${logicalName}, state = ${nextState}, revision = revision + 1, updated_at = NOW() WHERE id = ${assetId} AND revision = ${Number(expectedRevision)}`,
    ...(nextState !== "active" ? [sql`UPDATE work_flow.asset_links SET state = 'archived' WHERE asset_id = ${assetId} AND state = 'active'`] : []),
  ]);
  return { asset: { id: assetId, logicalName, state: nextState, revision: String(Number(asset.revision) + 1) } };
}

export async function createWorkFlowAssetVersion({ context, assetId, upload, checksumSha256, expectedRevision } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const rows = await sql`SELECT asset.*, link.target_kind, link.target_id FROM work_flow.assets asset JOIN work_flow.asset_links link ON link.asset_id = asset.id AND link.state = 'active' WHERE asset.id = ${assetId} AND asset.organization_id = ${context.organizationId} AND asset.state = 'active' ORDER BY link.created_at LIMIT 1`;
  const asset = rows[0];
  if (!asset) throw Object.assign(new Error("Attachment not found."), { code: "NOT_FOUND", status: 404 });
  const boardId = await authorizeTarget(context, asset.target_kind, asset.target_id, "item.update");
  if (String(asset.revision) !== String(expectedRevision)) throw Object.assign(new Error("The attachment changed after it was opened."), { code: "REVISION_CONFLICT", status: 409 });
  const versionRows = await sql`SELECT COALESCE(MAX(version_number), 0) + 1 AS next_version FROM work_flow.asset_versions WHERE organization_id = ${context.organizationId} AND asset_id = ${assetId}`;
  const versionNumber = Number(versionRows[0]?.next_version || 1);
  const versionId = workFlowId();
  await sql.transaction([
    sql`INSERT INTO work_flow.asset_versions (id, organization_id, asset_id, version_number, storage_provider, storage_key, source_url_encrypted, original_filename, content_type, size_bytes, checksum_sha256, scan_status, scan_details_json, uploaded_by_principal_id) VALUES (${versionId}, ${context.organizationId}, ${assetId}, ${versionNumber}, 'r2_private', ${upload.pathname}, ${upload.url || null}, ${upload.name}, ${upload.contentType}, ${upload.size}, ${checksumSha256}, 'clean', ${JSON.stringify({ method: "mime-and-extension-policy", checkedAt: new Date().toISOString() })}::jsonb, ${context.principalId})`,
    sql`UPDATE work_flow.assets SET active_version_id = ${versionId}, revision = revision + 1, updated_at = NOW() WHERE id = ${assetId} AND revision = ${Number(expectedRevision)}`,
    sql`UPDATE work_flow.asset_links SET asset_version_id = ${versionId} WHERE asset_id = ${assetId} AND state = 'active'`,
    sql`INSERT INTO work_flow.activity_events (id, organization_id, board_id, target_kind, target_id, actor_principal_id, event_type, summary, details_json) VALUES (${workFlowId()}, ${context.organizationId}, ${boardId}, ${asset.target_kind}, ${asset.target_id}, ${context.principalId}, 'asset.version_created', ${`Uploaded version ${versionNumber} of ${asset.logical_name}`}, ${JSON.stringify({ assetId, versionId, versionNumber, sizeBytes: upload.size, checksumSha256 })}::jsonb)`,
  ]);
  return { assetId, versionId, versionNumber, revision: String(Number(asset.revision) + 1) };
}
