import "server-only";
import { createHash } from "node:crypto";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { workFlowId } from "@/lib/workflow-platform/ids";

function contentHash(editorState, plainText) {
  return createHash("sha256").update(JSON.stringify(editorState)).update("\0").update(plainText).digest("hex");
}

function mapDocument(row) {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    folderId: row.folder_id,
    title: row.title,
    ownerPrincipalId: row.owner_principal_id,
    visibility: row.visibility,
    state: row.state,
    revision: String(row.revision),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    activeVersion: row.version_id ? { id: row.version_id, versionNumber: Number(row.version_number), editorState: row.editor_state_json, plainText: row.plain_text, contentHash: row.content_hash, authorPrincipalId: row.author_principal_id, createdAt: row.version_created_at } : null,
  };
}

export async function listWorkFlowDocuments({ context, workspaceId } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const rows = await sql`
    SELECT document.*, version.id AS version_id, version.version_number, version.editor_state_json, version.plain_text,
      version.content_hash, version.author_principal_id, version.created_at AS version_created_at
    FROM work_flow.documents document LEFT JOIN work_flow.document_versions version ON version.id = document.active_version_id
    WHERE document.organization_id = ${context.organizationId} AND document.workspace_id = ${workspaceId || context.workspaceId}
      AND document.state = 'active' AND (document.visibility <> 'private' OR document.owner_principal_id = ${context.principalId})
    ORDER BY document.updated_at DESC
  `;
  return rows.map(mapDocument);
}

export async function getWorkFlowDocument({ context, documentId } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const rows = await sql`
    SELECT document.*, version.id AS version_id, version.version_number, version.editor_state_json, version.plain_text,
      version.content_hash, version.author_principal_id, version.created_at AS version_created_at
    FROM work_flow.documents document LEFT JOIN work_flow.document_versions version ON version.id = document.active_version_id
    WHERE document.id = ${documentId} AND document.organization_id = ${context.organizationId} AND document.state = 'active'
      AND (document.visibility <> 'private' OR document.owner_principal_id = ${context.principalId}) LIMIT 1
  `;
  if (!rows[0]) throw Object.assign(new Error("Document not found."), { code: "NOT_FOUND", status: 404 });
  return mapDocument(rows[0]);
}

export async function createWorkFlowDocument({ context, input } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const documentId = workFlowId();
  const versionId = workFlowId();
  const plainText = String(input.plainText || "");
  const editorState = input.editorState && typeof input.editorState === "object" ? input.editorState : { type: "doc", content: plainText ? [{ type: "paragraph", text: plainText }] : [] };
  await sql.transaction([
    sql`INSERT INTO work_flow.documents (id, organization_id, workspace_id, folder_id, title, owner_principal_id, visibility) VALUES (${documentId}, ${context.organizationId}, ${input.workspaceId || context.workspaceId}, ${input.folderId || null}, ${input.title}, ${context.principalId}, ${input.visibility || 'workspace'})`,
    sql`INSERT INTO work_flow.document_versions (id, organization_id, document_id, version_number, editor_state_json, plain_text, content_hash, author_principal_id) VALUES (${versionId}, ${context.organizationId}, ${documentId}, 1, ${JSON.stringify(editorState)}::jsonb, ${plainText}, ${contentHash(editorState, plainText)}, ${context.principalId})`,
    sql`UPDATE work_flow.documents SET active_version_id = ${versionId} WHERE id = ${documentId}`,
  ]);
  return { document: await getWorkFlowDocument({ context, documentId }) };
}

export async function updateWorkFlowDocument({ context, documentId, input, expectedRevision } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const currentRows = await sql`SELECT * FROM work_flow.documents WHERE id = ${documentId} AND organization_id = ${context.organizationId} AND state = 'active' LIMIT 1`;
  const current = currentRows[0];
  if (!current) throw Object.assign(new Error("Document not found."), { code: "NOT_FOUND", status: 404 });
  if (current.owner_principal_id !== context.principalId) throw Object.assign(new Error("Only the document owner can edit this document."), { code: "ACCESS_DENIED", status: 403 });
  if (String(current.revision) !== String(expectedRevision)) throw Object.assign(new Error("The document changed after it was opened."), { code: "REVISION_CONFLICT", status: 409, details: { currentRevision: String(current.revision) } });
  const latest = await sql`SELECT COALESCE(MAX(version_number), 0)::integer AS version_number FROM work_flow.document_versions WHERE document_id = ${documentId}`;
  const plainText = String(input.plainText || "");
  const editorState = input.editorState && typeof input.editorState === "object" ? input.editorState : { type: "doc", content: plainText ? [{ type: "paragraph", text: plainText }] : [] };
  const versionId = workFlowId();
  await sql.transaction([
    sql`INSERT INTO work_flow.document_versions (id, organization_id, document_id, version_number, editor_state_json, plain_text, content_hash, author_principal_id) VALUES (${versionId}, ${context.organizationId}, ${documentId}, ${Number(latest[0]?.version_number || 0) + 1}, ${JSON.stringify(editorState)}::jsonb, ${plainText}, ${contentHash(editorState, plainText)}, ${context.principalId})`,
    sql`UPDATE work_flow.documents SET title = COALESCE(${input.title || null}, title), visibility = COALESCE(${input.visibility || null}, visibility), active_version_id = ${versionId}, revision = revision + 1, updated_at = NOW() WHERE id = ${documentId} AND revision = ${expectedRevision}`,
  ]);
  return { document: await getWorkFlowDocument({ context, documentId }) };
}
