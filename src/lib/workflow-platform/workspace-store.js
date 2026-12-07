import "server-only";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { workFlowId, workFlowRank } from "@/lib/workflow-platform/ids";
import { assertWorkFlowBoardPermission, listWorkFlowBoards } from "@/lib/workflow-platform/store";
import { duplicateWorkFlowBoard } from "@/lib/workflow-platform/board-lifecycle-store";

const folderNames = ["Compliance", "Company Spending", "SALES", "GOV & Commercial", "Projects Tracking", "Website Operations"];
const screenshotFolders = new Map(Object.entries({
  "bl tracking": "Compliance",
  "materials tracking": "Company Spending", "labor tracking": "Company Spending", "subcontractor directory": "Company Spending",
  "leads": "SALES", "installs": "SALES", "installs dashboard": "SALES", "recruiting": "SALES", "reviews": "SALES", "fixi house": "SALES", "home buddy": "SALES", "intel house": "SALES", "mvf global": "SALES", "leads io": "SALES", "px - roofing leads": "SALES", "px - windows leads": "SALES", "px - bathrooms": "SALES", "meta- bathrooms": "SALES", "meta - bathrooms": "SALES", "meta - windows": "SALES", "meta - kitchen": "SALES", "meta - roofing": "SALES", "avir": "SALES", "jf aquisition": "SALES",
  "gov upcoming leads": "GOV & Commercial", "gov & com leads": "GOV & Commercial", "gov & com installs": "GOV & Commercial",
  "rba": "Projects Tracking", "ho projects": "Projects Tracking",
  "websites": "Website Operations", "website operations dashboard": "Website Operations",
}));
const normalizeName = (name) => String(name || "").trim().toLowerCase().replace(/\s*-\s*/g, " - ").replace(/\s+/g, " ");
const requiredName = (value, label) => {
  const name = String(value || "").trim();
  if (!name || name.length > 300) throw Object.assign(new Error(`${label} must be between 1 and 300 characters.`), { code: "VALIDATION_FAILED", status: 400 });
  return name;
};
const mapWorkspace = (row) => ({ id: row.id, name: row.name, description: row.description, visibility: row.visibility, ownerPrincipalId: row.owner_principal_id, rank: row.rank, revision: String(row.revision) });
const mapFolder = (row) => ({ id: row.id, workspaceId: row.workspace_id, parentFolderId: row.parent_folder_id, name: row.name, rank: row.rank, revision: String(row.revision) });

async function accessibleWorkspace(context, workspaceId) {
  const [workspace] = await getWorkFlowSql()`SELECT * FROM work_flow.workspaces WHERE id = ${workspaceId} AND organization_id = ${context.organizationId} AND archived_at IS NULL AND (visibility = 'organization' OR owner_principal_id = ${context.principalId}) LIMIT 1`;
  if (!workspace) throw Object.assign(new Error("Workspace not found or unavailable."), { code: "NOT_FOUND", status: 404 });
  return workspace;
}

export async function listWorkFlowNavigation({ context } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const workspaces = await sql`SELECT * FROM work_flow.workspaces WHERE organization_id = ${context.organizationId} AND archived_at IS NULL AND (visibility = 'organization' OR owner_principal_id = ${context.principalId}) ORDER BY rank, id`;
  const folders = workspaces.length ? await sql`SELECT * FROM work_flow.folders WHERE organization_id = ${context.organizationId} AND workspace_id = ANY(${workspaces.map((workspace) => workspace.id)}::uuid[]) AND archived_at IS NULL ORDER BY rank, id` : [];
  const boards = [];
  for (const workspace of workspaces) {
    let cursor = "";
    do {
      const page = await listWorkFlowBoards({ organizationId: context.organizationId, principalId: context.principalId, workspaceId: workspace.id, cursor, limit: 100 });
      boards.push(...page.boards);
      cursor = page.pageInfo.endCursor || "";
    } while (cursor);
  }
  return { workspaces: workspaces.map(mapWorkspace), folders: folders.map(mapFolder), boards, defaultWorkspaceId: context.workspaceId };
}

export async function createWorkFlowWorkspace({ context, input = {} } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const id = workFlowId();
  const name = requiredName(input.name, "Workspace name");
  const description = String(input.description || "").slice(0, 5000);
  const visibility = input.visibility === "private" ? "private" : "organization";
  const rank = workFlowRank(Date.now());
  const [row] = await sql`INSERT INTO work_flow.workspaces (id, organization_id, name, description, visibility, owner_principal_id, rank) VALUES (${id}, ${context.organizationId}, ${name}, ${description}, ${visibility}, ${context.principalId}, ${rank}) RETURNING *`;
  return mapWorkspace(row);
}

export async function createWorkFlowFolder({ context, workspaceId, input = {} } = {}) {
  await ensureWorkFlowPlatformSchema();
  await accessibleWorkspace(context, workspaceId);
  const sql = getWorkFlowSql();
  const parentFolderId = input.parentFolderId || null;
  if (parentFolderId) {
    const [parent] = await sql`SELECT id FROM work_flow.folders WHERE id = ${parentFolderId} AND organization_id = ${context.organizationId} AND workspace_id = ${workspaceId} AND archived_at IS NULL LIMIT 1`;
    if (!parent) throw Object.assign(new Error("Parent folder does not belong to this workspace."), { code: "VALIDATION_FAILED", status: 400 });
  }
  const [row] = await sql`INSERT INTO work_flow.folders (id, organization_id, workspace_id, parent_folder_id, name, rank) VALUES (${workFlowId()}, ${context.organizationId}, ${workspaceId}, ${parentFolderId}, ${requiredName(input.name, "Folder name")}, ${workFlowRank(Date.now())}) RETURNING *`;
  return mapFolder(row);
}

export async function moveWorkFlowBoardToFolder({ context, boardId, workspaceId, folderId = null, expectedRevision } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "board.configure" });
  await accessibleWorkspace(context, workspaceId);
  const sql = getWorkFlowSql();
  if (folderId) {
    const [folder] = await sql`SELECT id FROM work_flow.folders WHERE id = ${folderId} AND organization_id = ${context.organizationId} AND workspace_id = ${workspaceId} AND archived_at IS NULL LIMIT 1`;
    if (!folder) throw Object.assign(new Error("Folder does not belong to this workspace."), { code: "VALIDATION_FAILED", status: 400 });
  }
  const [row] = await sql`UPDATE work_flow.boards SET workspace_id = ${workspaceId}, folder_id = ${folderId}, revision = revision + 1, updated_at = NOW() WHERE id = ${boardId} AND organization_id = ${context.organizationId} AND state = 'active' AND revision = ${expectedRevision} RETURNING id, workspace_id, folder_id, revision`;
  if (!row) throw Object.assign(new Error("The board changed before it could be moved."), { code: "REVISION_CONFLICT", status: 409 });
  return { id: row.id, workspaceId: row.workspace_id, folderId: row.folder_id, revision: String(row.revision) };
}

export async function duplicateWorkFlowWorkspace({ context, workspaceId, input = {}, domainActor } = {}) {
  await ensureWorkFlowPlatformSchema();
  const source = await accessibleWorkspace(context, workspaceId);
  const navigation = await listWorkFlowNavigation({ context });
  const sourceFolders = navigation.folders.filter((folder) => folder.workspaceId === workspaceId);
  const sourceBoards = navigation.boards.filter((board) => board.workspaceId === workspaceId);
  const workspace = await createWorkFlowWorkspace({ context, input: { name: input.name || `${source.name} copy`, description: source.description, visibility: source.visibility } });
  const folderMap = new Map();
  const pending = [...sourceFolders];
  while (pending.length) {
    const ready = pending.filter((folder) => !folder.parentFolderId || folderMap.has(folder.parentFolderId));
    if (!ready.length) throw new Error("The source workspace contains an invalid folder hierarchy.");
    for (const folder of ready) {
      const copy = await createWorkFlowFolder({ context, workspaceId: workspace.id, input: { name: folder.name, parentFolderId: folder.parentFolderId ? folderMap.get(folder.parentFolderId) : null } });
      folderMap.set(folder.id, copy.id);
      pending.splice(pending.indexOf(folder), 1);
    }
  }
  const copiedBoards = [];
  for (const board of sourceBoards) {
    await assertWorkFlowBoardPermission({ ...context, boardId: board.id, permission: "board.read" });
    const copy = await duplicateWorkFlowBoard({ context, boardId: board.id, input: { name: board.name, workspaceId: workspace.id, folderId: board.folderId ? folderMap.get(board.folderId) : null, includeItems: input.includeItems === true, includeViews: input.includeViews !== false, includeUpdates: input.includeItems === true, includeFiles: input.includeItems === true, includeForms: input.includeForms !== false, includeAutomations: input.includeAutomations !== false, includeSubscribers: false }, idempotencyKey: `workspace:${workspace.id}:board:${board.id}`, domainActor });
    copiedBoards.push(copy.board);
  }
  return { workspace, copiedFolders: folderMap.size, copiedBoards };
}

export async function organizeImported2026Workspace({ context } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  // The screenshot explicitly identifies these existing tables. Legacy imports
  // do not necessarily have migration identity records.
  const allBoards = await sql`SELECT id, name, workspace_id, folder_id, revision FROM work_flow.boards WHERE organization_id = ${context.organizationId} AND state = 'active'`;
  const rootNames = new Set(["work flow", "mcp getting started", "pm operations", "pm tasks"]);
  const identifiedBoards = allBoards.filter((board) => screenshotFolders.has(normalizeName(board.name)) || rootNames.has(normalizeName(board.name)) || normalizeName(board.name).startsWith("517 channel st - proposal") || normalizeName(board.name).startsWith("website operations dashb"));
  if (!identifiedBoards.some((board) => screenshotFolders.has(normalizeName(board.name)))) return { organized: false, reason: "No screenshot tables found." };
  const [existing] = await sql`SELECT * FROM work_flow.workspaces WHERE organization_id = ${context.organizationId} AND name = '2026 Workspace' AND archived_at IS NULL ORDER BY created_at LIMIT 1`;
  const workspace = existing ? mapWorkspace(existing) : await createWorkFlowWorkspace({ context, input: { name: "2026 Workspace" } });
  const existingFolders = await sql`SELECT * FROM work_flow.folders WHERE workspace_id = ${workspace.id} AND organization_id = ${context.organizationId} AND archived_at IS NULL`;
  const folders = new Map(existingFolders.map((folder) => [folder.name, mapFolder(folder)]));
  for (const name of folderNames) if (!folders.has(name)) folders.set(name, await createWorkFlowFolder({ context, workspaceId: workspace.id, input: { name } }));
  let moved = 0;
  for (const board of identifiedBoards) {
    if (board.workspace_id !== context.workspaceId && board.workspace_id !== workspace.id) continue;
    const folderName = screenshotFolders.get(normalizeName(board.name)) || (normalizeName(board.name).startsWith("website operations dashb") ? "Website Operations" : null);
    const folderId = folderName ? folders.get(folderName).id : null;
    if (board.workspace_id === workspace.id && board.folder_id === folderId) continue;
    await sql`UPDATE work_flow.boards SET workspace_id = ${workspace.id}, folder_id = ${folderId}, revision = revision + 1, updated_at = NOW() WHERE id = ${board.id} AND organization_id = ${context.organizationId} AND workspace_id = ${board.workspace_id} AND state = 'active'`;
    moved += 1;
  }
  return { organized: true, workspace, matchedBoards: identifiedBoards.length, movedBoards: moved, folders: [...folders.values()] };
}
