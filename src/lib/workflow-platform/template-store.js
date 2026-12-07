import "server-only";
import { createHash } from "node:crypto";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { workFlowId } from "@/lib/workflow-platform/ids";
import { assertWorkFlowBoardPermission, createWorkFlowBoard, createWorkFlowView, getWorkFlowBoard } from "@/lib/workflow-platform/store";
import { createWorkFlowGroup } from "@/lib/workflow-platform/group-store";

function hash(value) { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }
function mapTemplate(row) { return { id: row.id, name: row.name, templateKind: row.template_kind, ownerPrincipalId: row.owner_principal_id, state: row.state, revision: String(row.revision), createdAt: row.created_at, updatedAt: row.updated_at, activeVersion: row.version_id ? { id: row.version_id, versionNumber: Number(row.version_number), status: row.version_status, package: row.package_json, compatibility: row.compatibility_json, definitionHash: row.definition_hash, publishedAt: row.published_at } : null }; }

export async function listWorkFlowTemplates({ context } = {}) {
  await ensureWorkFlowPlatformSchema(); const sql = getWorkFlowSql();
  const rows = await sql`SELECT template.*, version.id AS version_id, version.version_number, version.status AS version_status, version.package_json, version.compatibility_json, version.definition_hash, version.published_at FROM work_flow.templates template LEFT JOIN work_flow.template_versions version ON version.id = template.active_version_id WHERE template.organization_id = ${context.organizationId} AND template.state = 'active' ORDER BY template.updated_at DESC`;
  return rows.map(mapTemplate);
}

export async function createWorkFlowBoardTemplate({ context, boardId, name } = {}) {
  await ensureWorkFlowPlatformSchema(); await assertWorkFlowBoardPermission({ ...context, boardId, permission: "board.configure" });
  const board = await getWorkFlowBoard({ organizationId: context.organizationId, principalId: context.principalId, boardId, includeItems: false });
  if (!board) throw Object.assign(new Error("Board not found."), { code: "NOT_FOUND", status: 404 });
  const sql = getWorkFlowSql();
  const viewRows = await sql`SELECT view_record.name, view_record.view_type, version.query_json, version.presentation_json FROM work_flow.views view_record JOIN work_flow.view_versions version ON version.id = view_record.active_version_id WHERE view_record.organization_id = ${context.organizationId} AND view_record.board_id = ${boardId} AND view_record.scope = 'shared' AND view_record.state = 'active' ORDER BY view_record.rank`;
  const packageJson = {
    packageVersion: 1,
    board: { description: board.board.description, boardKind: board.board.boardKind, visibility: board.board.visibility },
    columns: board.columns.map((column) => ({ stableKey: column.stableKey, label: column.label, description: column.description || "", type: column.type, required: column.required, readOnly: column.readOnly, settings: column.settings, validation: column.validation, defaultValue: column.defaultValue })),
    groups: board.groups.map((group) => ({ title: group.title, description: group.description || "", color: group.color })),
    views: viewRows.map((view) => ({ name: view.name, type: view.view_type, query: view.query_json, presentation: view.presentation_json })),
  };
  const templateId = workFlowId(); const versionId = workFlowId(); const definitionHash = hash(packageJson);
  await sql.transaction([
    sql`INSERT INTO work_flow.templates (id, organization_id, name, template_kind, owner_principal_id) VALUES (${templateId}, ${context.organizationId}, ${name}, 'board', ${context.principalId})`,
    sql`INSERT INTO work_flow.template_versions (id, organization_id, template_id, version_number, status, package_json, compatibility_json, definition_hash, created_by_principal_id, published_at) VALUES (${versionId}, ${context.organizationId}, ${templateId}, 1, 'published', ${JSON.stringify(packageJson)}::jsonb, ${JSON.stringify({ minimumPackageVersion: 1, fieldRegistryVersion: 1 })}::jsonb, ${definitionHash}, ${context.principalId}, NOW())`,
    sql`UPDATE work_flow.templates SET active_version_id = ${versionId} WHERE id = ${templateId}`,
  ]);
  return { template: (await listWorkFlowTemplates({ context })).find((entry) => entry.id === templateId) };
}

export async function instantiateWorkFlowBoardTemplate({ context, templateId, input, idempotencyKey } = {}) {
  await ensureWorkFlowPlatformSchema(); const sql = getWorkFlowSql();
  const rows = await sql`SELECT template.*, version.package_json FROM work_flow.templates template JOIN work_flow.template_versions version ON version.id = template.active_version_id WHERE template.id = ${templateId} AND template.organization_id = ${context.organizationId} AND template.state = 'active' AND version.status = 'published' LIMIT 1`;
  if (!rows[0]) throw Object.assign(new Error("Template not found."), { code: "NOT_FOUND", status: 404 });
  const definition = rows[0].package_json;
  const created = await createWorkFlowBoard({ context, idempotencyKey, input: { name: input.name, description: definition.board?.description || "", boardKind: definition.board?.boardKind || "native", visibility: input.visibility || definition.board?.visibility || "workspace", columns: definition.columns || [], initialGroup: definition.groups?.[0] } });
  if (!created.replayed) {
    for (const group of (definition.groups || []).slice(1)) await createWorkFlowGroup({ context, boardId: created.board.id, input: group });
    for (const view of definition.views || []) await createWorkFlowView({ context, boardId: created.board.id, input: { ...view, scope: "shared" }, idempotencyKey: `${idempotencyKey}:view:${hash(view).slice(0, 16)}` });
  }
  return { board: created.board, templateId, templateVersionId: rows[0].active_version_id, replayed: Boolean(created.replayed) };
}
