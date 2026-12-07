import { AVAILABILITY_BOARD_ID } from "./availability";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { LEADS_BOARD_ID, WORK_FLOW_TABLE_ID, WORK_OWNED_BOARD_IDS } from "./work-flow-table";
import { prepareAssignmentNotifications } from "./assignment-notifications";
import { itemMonth, ensureMonthlyGroup } from "./monthly-groups";
import { mirrorReadPermissions, mondayImportSource } from "@/lib/workflow-platform/monday-authority";
import { playgroundContext } from "@/lib/playground/context";
import { mergeMondayItemFields, mondayItemConflicts, sameMondayValue } from "@/lib/workflow-platform/monday-conflicts";
import { memoWorkFlowRequest } from "@/lib/workflow-platform/request-memo";
import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { stableWorkFlowKey, workFlowId, workFlowRank } from "@/lib/workflow-platform/ids";
import { normalizeWorkFlowValue, validateWorkFlowColumnDefinition } from "@/lib/workflow-platform/field-registry";
import { validateWorkFlowQuery } from "@/lib/workflow-platform/query";
import { getEffectiveWorkFlowFieldPolicies, redactWorkFlowValue } from "@/lib/workflow-platform/field-policy";
import { validateWorkFlowDomainCellReference } from "@/lib/workflow-platform/domain-cell-reference";

const DEFAULT_ORGANIZATION_SLUG = "usatii";
const WORK_FLOW_TENANT_CACHE_TTL_MS = 60_000;
const workFlowTenantCache = new Map();
const OWNER_BOARD_PERMISSIONS = Object.freeze(["board.read", "board.configure", "board.delete", "item.read", "item.create", "item.update", "item.archive", "item.trash", "view.read", "view.create", "view.update", "automation.manage", "permission.manage"]);

function hashJson(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function requiredText(value, name, max = 500) {
  const normalized = String(value || "").trim().slice(0, max);
  if (!normalized) throw Object.assign(new Error(`${name} is required.`), { code: "VALIDATION_FAILED", field: name });
  return normalized;
}

export function assertWorkFlowHierarchyDepth({ rootDepth, relativeDepth = 0, maxDepth = 20 } = {}) {
  const requestedLevels = Number(rootDepth) + Number(relativeDepth) + 1;
  if (!Number.isInteger(requestedLevels) || requestedLevels < 1 || requestedLevels > Number(maxDepth)) throw Object.assign(new Error(`Item hierarchy cannot exceed ${maxDepth} level${Number(maxDepth) === 1 ? "" : "s"}.`), { code: "HIERARCHY_DEPTH_LIMIT", status: 400, details: { requestedLevels, maxDepth: Number(maxDepth) } });
  return requestedLevels;
}

function mapBoard(row) {
  if (!row) return null;
  return {
    id: row.id,
    organizationId: row.organization_id,
    workspaceId: row.workspace_id,
    folderId: row.folder_id,
    name: row.name,
    description: row.description,
    boardKind: row.board_kind,
    primaryDomainType: row.primary_domain_type,
    ownerPrincipalId: row.owner_principal_id,
    visibility: row.visibility,
    hierarchyMaxDepth: Number(row.hierarchy_max_depth || 20),
    activeSchemaVersionId: row.active_schema_version_id,
    rank: row.rank,
    state: row.state,
    revision: String(row.revision),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    favorite: Boolean(row.is_favorite),
  };
}

function mapGroup(row) {
  return row ? { id: row.id, boardId: row.board_id, title: row.title, description: row.description, color: row.color, rank: row.rank, state: row.state, revision: String(row.revision), createdAt: row.created_at, updatedAt: row.updated_at } : null;
}

function mapColumn(row) {
  return row ? { id: row.stable_column_id || row.column_id || row.id, boardId: row.board_id, stableKey: row.stable_key, schemaVersionId: row.schema_version_id, label: row.label, description: row.description, type: row.field_type_key, rank: row.rank, width: row.width, required: row.required, readOnly: row.read_only, settings: row.settings_json || {}, validation: row.validation_json || {}, defaultValue: row.default_value_json ?? null } : null;
}

function mapItem(row) {
  return row ? { id: row.id, boardId: row.board_id, groupId: row.group_id, parentItemId: row.parent_item_id, schemaVersionId: row.schema_version_id, name: row.name, rank: row.rank, depth: Number(row.depth), state: row.state, revision: String(row.revision), createdAt: row.created_at, updatedAt: row.updated_at } : null;
}

// Only the availability handler sets this capability after validating the employee and interval.
export const availabilitySubmission = Symbol("availabilitySubmission");
export function assertWorkFlowBoardPermission(input = {}) {
  const { organizationId, principalId, boardId, permission } = input;
  if (boardId === AVAILABILITY_BOARD_ID && !["board.read", "item.read", "view.read"].includes(permission)) {
    if (input[availabilitySubmission] && ["item.create", "item.update", "item.trash"].includes(permission)) {
      return Promise.resolve({ allowed: true, permission, boardId });
    }
    return Promise.reject(Object.assign(new Error("Use Availability to manage your submissions."), { code: "ACCESS_DENIED", status: 403 }));
  }
  return memoWorkFlowRequest(`permission:${organizationId}:${principalId}:${boardId}:${permission}:${Boolean(input.mutation)}:${mondayImportSource(organizationId) || ""}`, () => readWorkFlowBoardPermission(input));
}

const employeeItemWrites = ["item.create", "item.update"];

async function canEditWorkFlowTable(board, organizationId, principalId) {
  const acl = currentDashboardAcl();
  if (![WORK_FLOW_TABLE_ID, LEADS_BOARD_ID].includes(board.id) || board.visibility === "private" || !acl?.pages?.workflow?.write ||
      acl.user?.status !== "active" || !["employee", "admin"].includes(acl.user.role)) return false;
  const sql = getWorkFlowSql();
  const [member] = await sql`SELECT 1 FROM work_flow.principals p
    WHERE p.id = ${principalId} AND p.organization_id = ${organizationId} AND p.active
      AND p.principal_type = 'user' AND p.source_system = 'usatii' AND p.source_id = ${String(acl.user.id)}
      AND NOT EXISTS (SELECT 1 FROM work_flow.grants g WHERE g.organization_id = p.organization_id
        AND g.principal_id = p.id AND g.resource_type = 'board' AND g.resource_id = ${board.id}
        AND (g.expires_at IS NULL OR g.expires_at > NOW()))`;
  return Boolean(member);
}

async function readWorkFlowBoardPermission({ organizationId, principalId, boardId, permission, mutation = false } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const rows = await sql`
    SELECT board.id, board.owner_principal_id, board.visibility,
      (SELECT identity.source_id FROM work_flow.migration_identity_map identity
       WHERE identity.organization_id = board.organization_id AND identity.destination_id = board.id::text
         AND identity.source_system = 'monday' AND identity.source_kind = 'board' AND identity.destination_kind = 'board'
         AND identity.state IN ('active','missing') LIMIT 1) AS monday_board_id,
      COALESCE(BOOL_OR(role_permission.effect = 'allow'), FALSE) AS explicitly_allowed,
      COALESCE(BOOL_OR(role_permission.effect = 'deny'), FALSE) AS explicitly_denied
    FROM work_flow.boards board
    LEFT JOIN work_flow.grants grant_record ON grant_record.organization_id = board.organization_id
      AND grant_record.principal_id = ${principalId} AND grant_record.resource_type = 'board' AND grant_record.resource_id = board.id
      AND (grant_record.expires_at IS NULL OR grant_record.expires_at > NOW())
    LEFT JOIN work_flow.role_permissions role_permission ON role_permission.role_id = grant_record.role_id AND role_permission.permission = ${permission}
    WHERE board.id = ${boardId} AND board.organization_id = ${organizationId}
    GROUP BY board.id, board.owner_principal_id, board.visibility
  `;
  const board = rows[0];
  if (!board) throw Object.assign(new Error("Board not found."), { code: "NOT_FOUND", status: 404 });
  const implicitRead = ["board.read", "item.read", "view.read"].includes(permission) && board.visibility !== "private";
  const allowed = !board.explicitly_denied && (board.owner_principal_id === principalId || board.explicitly_allowed || implicitRead ||
    (employeeItemWrites.includes(permission) && await canEditWorkFlowTable(board, organizationId, principalId)));
  if (!allowed) throw Object.assign(new Error("You do not have permission to perform this action."), { code: "ACCESS_DENIED", status: 403, details: { permission, resourceType: "board", resourceId: boardId } });
  if (!WORK_OWNED_BOARD_IDS.includes(boardId) && board.monday_board_id && board.monday_board_id !== mondayImportSource(organizationId) && (mutation || !mirrorReadPermissions.has(permission))) {
    throw Object.assign(new Error("This board is synced from Monday. Make changes in Monday."), { code: "MONDAY_BOARD_READ_ONLY", status: 403 });
  }
  return { allowed: true, permission, boardId };
}

export async function getEffectiveWorkFlowBoardPermissions({ organizationId, principalId, boardId } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const boards = await sql`SELECT id, owner_principal_id, visibility, (SELECT identity.source_id FROM work_flow.migration_identity_map identity
       WHERE identity.organization_id = board.organization_id AND identity.destination_id = board.id::text
         AND identity.source_system = 'monday' AND identity.source_kind = 'board' AND identity.destination_kind = 'board'
         AND identity.state IN ('active','missing') LIMIT 1) AS monday_board_id FROM work_flow.boards board WHERE id = ${boardId} AND organization_id = ${organizationId} AND state <> 'trashed' LIMIT 1`;
  const board = boards[0];
  if (!board) throw Object.assign(new Error("Board not found."), { code: "NOT_FOUND", status: 404 });
  const readOnly = !WORK_OWNED_BOARD_IDS.includes(boardId) && board.monday_board_id && board.monday_board_id !== mondayImportSource(organizationId);
  if (board.owner_principal_id === principalId) return readOnly ? [...mirrorReadPermissions] : [...OWNER_BOARD_PERMISSIONS];
  const rows = await sql`
    SELECT permission.permission, BOOL_OR(permission.effect = 'allow') AS allowed, BOOL_OR(permission.effect = 'deny') AS denied
    FROM work_flow.grants grant_record
    JOIN work_flow.role_permissions permission ON permission.role_id = grant_record.role_id
    WHERE grant_record.organization_id = ${organizationId} AND grant_record.principal_id = ${principalId}
      AND grant_record.resource_type = 'board' AND grant_record.resource_id = ${boardId}
      AND (grant_record.expires_at IS NULL OR grant_record.expires_at > NOW())
    GROUP BY permission.permission
  `;
  const explicit = rows.filter((row) => row.allowed && !row.denied).map((row) => row.permission);
  if (await canEditWorkFlowTable(board, organizationId, principalId)) explicit.push(...employeeItemWrites);
  const effects = new Map(rows.map((row) => [row.permission, row]));
  if (board.visibility !== "private") for (const permission of ["board.read", "item.read", "view.read"]) if (!effects.get(permission)?.denied) explicit.push(permission);
  return [...new Set(explicit)].filter(permission => !readOnly || mirrorReadPermissions.has(permission));
}

export async function ensureWorkFlowTenant({ user } = {}) {
  await ensureWorkFlowPlatformSchema();
  const userId = requiredText(user?.id, "userId", 200);
  const displayName = String(user?.name || user?.email || "Staff member").trim().slice(0, 300);
  const cached = process.env.NODE_ENV === "test" ? null : workFlowTenantCache.get(`${playgroundContext()?.mode || "company"}:${userId}`);
  if (cached?.displayName === displayName && cached.expiresAt > Date.now()) return cached.context;
  const sql = getWorkFlowSql();
  const existing = await sql`
    SELECT organization.id AS organization_id, principal.id AS principal_id, workspace.id AS workspace_id,
      principal.display_name, principal.active
    FROM work_flow.organizations organization
    JOIN work_flow.principals principal ON principal.organization_id = organization.id
      AND principal.source_system = 'usatii' AND principal.source_id = ${userId} AND principal.principal_type = 'user'
    JOIN work_flow.workspaces workspace ON workspace.organization_id = organization.id AND workspace.name = 'USATII Operations'
    WHERE organization.slug = ${DEFAULT_ORGANIZATION_SLUG}
    LIMIT 1
  `;
  if (existing[0]) {
    if (!existing[0].active || existing[0].display_name !== displayName) await sql`
      UPDATE work_flow.principals SET display_name = ${displayName}, active = TRUE, updated_at = NOW(), revision = revision + 1
      WHERE id = ${existing[0].principal_id} AND organization_id = ${existing[0].organization_id}
    `;
    const context = { organizationId: existing[0].organization_id, principalId: existing[0].principal_id, workspaceId: existing[0].workspace_id, sourceUserId: userId };
    if (process.env.NODE_ENV !== "test") workFlowTenantCache.set(`${playgroundContext()?.mode || "company"}:${userId}`, { context, displayName, expiresAt: Date.now() + WORK_FLOW_TENANT_CACHE_TTL_MS });
    return context;
  }
  const organizationId = workFlowId();
  const principalId = workFlowId();
  const workspaceId = workFlowId();
  const ownerRoleId = workFlowId();
  const editorRoleId = workFlowId();
  const viewerRoleId = workFlowId();
  await sql.transaction((txn) => [
    txn`
      INSERT INTO work_flow.organizations (id, slug, name)
      VALUES (${organizationId}, ${DEFAULT_ORGANIZATION_SLUG}, 'USATII')
      ON CONFLICT (slug) DO NOTHING
    `,
    txn`
      INSERT INTO work_flow.principals (id, organization_id, principal_type, source_system, source_id, display_name)
      SELECT ${principalId}, id, 'user', 'usatii', ${userId}, ${displayName}
      FROM work_flow.organizations WHERE slug = ${DEFAULT_ORGANIZATION_SLUG}
      ON CONFLICT (organization_id, source_system, source_id, principal_type)
      DO UPDATE SET display_name = EXCLUDED.display_name, active = TRUE, updated_at = NOW(), revision = work_flow.principals.revision + 1
    `,
    txn`INSERT INTO work_flow.roles (id, organization_id, stable_key, name, description, system_role) SELECT ${ownerRoleId}, id, 'owner', 'Owner', 'Full control of a Work Flow resource.', TRUE FROM work_flow.organizations WHERE slug = ${DEFAULT_ORGANIZATION_SLUG} ON CONFLICT (organization_id, stable_key) DO NOTHING`,
    txn`INSERT INTO work_flow.roles (id, organization_id, stable_key, name, description, system_role) SELECT ${editorRoleId}, id, 'editor', 'Editor', 'Can read and change operational Work Flow data.', TRUE FROM work_flow.organizations WHERE slug = ${DEFAULT_ORGANIZATION_SLUG} ON CONFLICT (organization_id, stable_key) DO NOTHING`,
    txn`INSERT INTO work_flow.roles (id, organization_id, stable_key, name, description, system_role) SELECT ${viewerRoleId}, id, 'viewer', 'Viewer', 'Can read Work Flow data.', TRUE FROM work_flow.organizations WHERE slug = ${DEFAULT_ORGANIZATION_SLUG} ON CONFLICT (organization_id, stable_key) DO NOTHING`,
    txn`INSERT INTO work_flow.role_permissions (role_id, permission) SELECT role.id, permission FROM work_flow.roles role CROSS JOIN UNNEST(ARRAY['board.read','board.configure','board.delete','item.read','item.create','item.update','item.archive','item.trash','view.read','view.create','view.update','automation.manage','permission.manage']) permission WHERE role.organization_id = (SELECT id FROM work_flow.organizations WHERE slug = ${DEFAULT_ORGANIZATION_SLUG}) AND role.stable_key = 'owner' ON CONFLICT DO NOTHING`,
    txn`INSERT INTO work_flow.role_permissions (role_id, permission) SELECT role.id, permission FROM work_flow.roles role CROSS JOIN UNNEST(ARRAY['board.read','item.read','item.create','item.update','item.archive','view.read','view.create']) permission WHERE role.organization_id = (SELECT id FROM work_flow.organizations WHERE slug = ${DEFAULT_ORGANIZATION_SLUG}) AND role.stable_key = 'editor' ON CONFLICT DO NOTHING`,
    txn`INSERT INTO work_flow.role_permissions (role_id, permission) SELECT role.id, permission FROM work_flow.roles role CROSS JOIN UNNEST(ARRAY['board.read','item.read','view.read']) permission WHERE role.organization_id = (SELECT id FROM work_flow.organizations WHERE slug = ${DEFAULT_ORGANIZATION_SLUG}) AND role.stable_key = 'viewer' ON CONFLICT DO NOTHING`,
    txn`
      INSERT INTO work_flow.workspaces (id, organization_id, name, description, visibility, owner_principal_id, rank)
      SELECT ${workspaceId}, organization.id, 'USATII Operations', 'Company workspaces, boards, workflows, and connected operational data.', 'organization', principal.id, ${workFlowRank(0)}
      FROM work_flow.organizations organization
      JOIN work_flow.principals principal ON principal.organization_id = organization.id
        AND principal.source_system = 'usatii' AND principal.source_id = ${userId} AND principal.principal_type = 'user'
      WHERE organization.slug = ${DEFAULT_ORGANIZATION_SLUG}
        AND NOT EXISTS (SELECT 1 FROM work_flow.workspaces existing WHERE existing.organization_id = organization.id AND existing.name = 'USATII Operations')
    `,
  ]);

  const rows = await sql`
    SELECT organization.id AS organization_id, principal.id AS principal_id, workspace.id AS workspace_id
    FROM work_flow.organizations organization
    JOIN work_flow.principals principal ON principal.organization_id = organization.id
      AND principal.source_system = 'usatii' AND principal.source_id = ${userId} AND principal.principal_type = 'user'
    JOIN work_flow.workspaces workspace ON workspace.organization_id = organization.id AND workspace.name = 'USATII Operations'
    WHERE organization.slug = ${DEFAULT_ORGANIZATION_SLUG}
    LIMIT 1
  `;
  if (!rows[0]) throw new Error("Unable to initialize the Work Flow tenant.");
  const context = { organizationId: rows[0].organization_id, principalId: rows[0].principal_id, workspaceId: rows[0].workspace_id, sourceUserId: userId };
  if (process.env.NODE_ENV !== "test") workFlowTenantCache.set(`${playgroundContext()?.mode || "company"}:${userId}`, { context, displayName, expiresAt: Date.now() + WORK_FLOW_TENANT_CACHE_TTL_MS });
  return context;
}

export async function listWorkFlowBoards({ organizationId, workspaceId, principalId, cursor = "", limit = 50, includeAccessibleWorkspaces = false } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const take = Math.max(1, Math.min(100, Number(limit) || 50));
  const [cursorRank, cursorId] = cursor.split(":");
  const rows = await sql`
    SELECT boards.*, EXISTS (
      SELECT 1 FROM work_flow.board_favorites favorite WHERE favorite.board_id = boards.id AND favorite.principal_id = ${principalId}
    ) AS is_favorite,
    NOT (boards.id = ANY(${WORK_OWNED_BOARD_IDS}::uuid[])) AND EXISTS (
      SELECT 1 FROM work_flow.migration_identity_map identity
      WHERE identity.organization_id = boards.organization_id AND identity.destination_id = boards.id::text
        AND identity.source_system = 'monday' AND identity.source_kind = 'board' AND identity.destination_kind = 'board'
        AND identity.state IN ('active','missing')
    ) AS is_monday_mirror
    FROM work_flow.boards boards
    WHERE boards.organization_id = ${organizationId} AND boards.state = 'active'
      AND (
        (NOT ${includeAccessibleWorkspaces} AND boards.workspace_id = ${workspaceId})
        OR (${includeAccessibleWorkspaces} AND EXISTS (
          SELECT 1 FROM work_flow.workspaces workspace
          WHERE workspace.id = boards.workspace_id AND workspace.organization_id = boards.organization_id
            AND workspace.archived_at IS NULL
            AND (workspace.visibility = 'organization' OR workspace.owner_principal_id = ${principalId})
        ))
      )
      AND (boards.visibility <> 'private' OR boards.owner_principal_id = ${principalId} OR EXISTS (
        SELECT 1 FROM work_flow.grants grant_record
        JOIN work_flow.role_permissions permission ON permission.role_id = grant_record.role_id
          AND permission.permission = 'board.read' AND permission.effect = 'allow'
        WHERE grant_record.resource_type = 'board' AND grant_record.resource_id = boards.id
          AND grant_record.principal_id = ${principalId}
          AND (grant_record.expires_at IS NULL OR grant_record.expires_at > NOW())
      ))
      AND (${!cursor} OR (boards.rank, boards.id) > (${cursorRank || null}, ${cursorId || null}))
    ORDER BY boards.rank, boards.id LIMIT ${take + 1}
  `;
  const hasNextPage = rows.length > take;
  const pageRows = rows.slice(0, take);
  const last = pageRows.at(-1);
  return { boards: pageRows.map(row => ({ ...mapBoard(row), isMondayMirror: Boolean(row.is_monday_mirror) })), pageInfo: { hasNextPage, endCursor: hasNextPage && last ? `${last.rank}:${last.id}` : null } };
}

export async function setWorkFlowBoardFavorite({ context, boardId, favorite } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "board.read" });
  const sql = getWorkFlowSql();
  if (favorite) await sql`INSERT INTO work_flow.board_favorites (organization_id, principal_id, board_id) VALUES (${context.organizationId}, ${context.principalId}, ${boardId}) ON CONFLICT (principal_id, board_id) DO NOTHING`;
  else await sql`DELETE FROM work_flow.board_favorites WHERE organization_id = ${context.organizationId} AND principal_id = ${context.principalId} AND board_id = ${boardId}`;
  return { boardId, favorite: Boolean(favorite) };
}

export async function createWorkFlowBoard({ context, input, idempotencyKey, fixtureBoardId = null } = {}) {
  if(fixtureBoardId && playgroundContext()?.mode !== "playground")throw new Error("Fixture IDs are limited to Playground.");
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const workspaceId = input?.workspaceId || context.workspaceId;
  const folderId = input?.folderId || null;
  if (workspaceId !== context.workspaceId || folderId) {
    const [workspace] = await sql`SELECT id FROM work_flow.workspaces WHERE id = ${workspaceId} AND organization_id = ${context.organizationId} AND archived_at IS NULL AND (visibility = 'organization' OR owner_principal_id = ${context.principalId}) LIMIT 1`;
    if (!workspace) throw Object.assign(new Error("Workspace not found or unavailable."), { code: "NOT_FOUND", status: 404 });
    if (folderId) {
      const [folder] = await sql`SELECT id FROM work_flow.folders WHERE id = ${folderId} AND workspace_id = ${workspaceId} AND organization_id = ${context.organizationId} AND archived_at IS NULL LIMIT 1`;
      if (!folder) throw Object.assign(new Error("Folder does not belong to the workspace."), { code: "VALIDATION_FAILED", status: 400 });
    }
  }
  const name = requiredText(input?.name, "name", 300);
  const description = String(input?.description || "").trim().slice(0, 5000);
  const boardKind = ["native", "domain_backed", "mixed"].includes(input?.boardKind) ? input.boardKind : "native";
  const visibility = ["private", "workspace", "organization"].includes(input?.visibility) ? input.visibility : "workspace";
  const hierarchyMaxDepth = Math.max(1, Math.min(100, Number(input?.hierarchyMaxDepth) || 20));
  const columnInputs = Array.isArray(input?.columns) && input.columns.length ? input.columns : [{ label: "Item", type: "name", required: true }, { label: "Status", type: "status", settings: { options: [{ id: "not_started", label: "Not started", color: "#64748B" }, { id: "working", label: "Working", color: "#F59E0B" }, { id: "done", label: "Done", color: "#10B981", completion: true }] } }];
  const columns = columnInputs.map((column) => {
    const result = validateWorkFlowColumnDefinition(column);
    if (!result.ok) throw Object.assign(new Error(result.errors[0].message), { code: "VALIDATION_FAILED", fieldErrors: result.errors });
    return result.value;
  });
  const requestHash = hashJson({ ...input, name, description, boardKind, visibility, columns });
  const boardId = fixtureBoardId || workFlowId();
  const schemaVersionId = workFlowId();
  const groupId = workFlowId();
  const correlationId = randomUUID();
  const operation = "board.create";
  const boardRank = workFlowRank(Date.now());

  if (idempotencyKey) {
    const existing = await sql`
      SELECT request_hash, status, response_json FROM work_flow.idempotency_records
      WHERE organization_id = ${context.organizationId} AND principal_id = ${context.principalId} AND operation = ${operation} AND idempotency_key = ${idempotencyKey}
      LIMIT 1
    `;
    if (existing[0]) {
      if (existing[0].request_hash !== requestHash) throw Object.assign(new Error("Idempotency key was already used with a different request."), { code: "IDEMPOTENCY_CONFLICT", status: 409 });
      if (existing[0].status === "completed") return { ...existing[0].response_json, replayed: true };
      throw Object.assign(new Error("The original request is still processing."), { code: "JOB_PENDING", status: 409, retryable: true });
    }
  }

  const stableKeys = new Set();
  const columnRecords = columns.map((column, index) => {
    const base = stableWorkFlowKey(column.label, `field_${index + 1}`);
    let stableKey = base; let suffix = 2;
    while (stableKeys.has(stableKey)) stableKey = `${base}_${suffix++}`;
    stableKeys.add(stableKey);
    return { ...column, id: workFlowId(), versionId: workFlowId(), stableKey, rank: workFlowRank(index) };
  });
  const result = { board: { id: boardId, organizationId: context.organizationId, workspaceId, folderId, name, description, boardKind, primaryDomainType: input?.primaryDomainType || null, ownerPrincipalId: context.principalId, visibility, hierarchyMaxDepth, activeSchemaVersionId: schemaVersionId, rank: boardRank, state: "active", revision: "1" }, schemaVersion: { id: schemaVersionId, versionNumber: 1, status: "published" }, groups: [{ id: groupId, title: input?.initialGroup?.title || "Items", color: input?.initialGroup?.color || "#64748B", rank: workFlowRank(0), state: "active", revision: "1" }], columns: columnRecords.map((column) => ({ id: column.id, stableKey: column.stableKey, schemaVersionId, label: column.label, type: column.type, rank: column.rank, required: column.required, readOnly: column.readOnly, settings: column.settings, validation: column.validation, defaultValue: column.defaultValue })) };
  const queries = [];
  if (idempotencyKey) queries.push(sql`
    INSERT INTO work_flow.idempotency_records (organization_id, principal_id, operation, idempotency_key, request_hash)
    VALUES (${context.organizationId}, ${context.principalId}, ${operation}, ${idempotencyKey}, ${requestHash})
  `);
  queries.push(
    sql`INSERT INTO work_flow.boards (id, organization_id, workspace_id, folder_id, name, description, board_kind, primary_domain_type, owner_principal_id, visibility, hierarchy_max_depth, rank) VALUES (${boardId}, ${context.organizationId}, ${workspaceId}, ${folderId}, ${name}, ${description}, ${boardKind}, ${input?.primaryDomainType || null}, ${context.principalId}, ${visibility}, ${hierarchyMaxDepth}, ${boardRank})`,
    sql`INSERT INTO work_flow.grants (id, organization_id, principal_id, role_id, resource_type, resource_id, granted_by_principal_id) SELECT ${workFlowId()}, ${context.organizationId}, ${context.principalId}, id, 'board', ${boardId}, ${context.principalId} FROM work_flow.roles WHERE organization_id = ${context.organizationId} AND stable_key = 'owner'`,
    sql`INSERT INTO work_flow.board_schema_versions (id, organization_id, board_id, version_number, status, change_summary, definition_hash, published_at, published_by_principal_id) VALUES (${schemaVersionId}, ${context.organizationId}, ${boardId}, 1, 'published', 'Initial board schema', ${hashJson(columns)}, NOW(), ${context.principalId})`,
    sql`UPDATE work_flow.boards SET active_schema_version_id = ${schemaVersionId} WHERE id = ${boardId} AND organization_id = ${context.organizationId}`,
    sql`INSERT INTO work_flow.groups (id, organization_id, board_id, title, description, color, rank) VALUES (${groupId}, ${context.organizationId}, ${boardId}, ${String(input?.initialGroup?.title || "Items").trim().slice(0, 200) || "Items"}, '', ${String(input?.initialGroup?.color || "#64748B").slice(0, 20)}, ${workFlowRank(0)})`,
  );
  for (const column of columnRecords) {
    queries.push(
      sql`INSERT INTO work_flow.columns (id, organization_id, board_id, stable_key, created_in_schema_version) VALUES (${column.id}, ${context.organizationId}, ${boardId}, ${column.stableKey}, ${schemaVersionId})`,
      sql`INSERT INTO work_flow.column_versions (id, organization_id, column_id, schema_version_id, label, field_type_key, rank, required, read_only, settings_json, validation_json, default_value_json) VALUES (${column.versionId}, ${context.organizationId}, ${column.id}, ${schemaVersionId}, ${column.label}, ${column.type}, ${column.rank}, ${column.required}, ${column.readOnly}, ${JSON.stringify(column.settings)}::jsonb, ${JSON.stringify(column.validation)}::jsonb, ${column.defaultValue === null ? null : JSON.stringify(column.defaultValue)}::jsonb)`,
    );
  }
  queries.push(
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, idempotency_key, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'board.created', 'board', ${boardId}, ${correlationId}, ${idempotencyKey || null}, ${JSON.stringify({ name, boardKind, visibility })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'board', ${boardId}, 1, 'workflow.board.created', ${JSON.stringify({ boardId, workspaceId: context.workspaceId, schemaVersionId })}::jsonb, ${correlationId})`,
  );
  if (idempotencyKey) queries.push(sql`UPDATE work_flow.idempotency_records SET status = 'completed', response_json = ${JSON.stringify(result)}::jsonb, updated_at = NOW() WHERE organization_id = ${context.organizationId} AND principal_id = ${context.principalId} AND operation = ${operation} AND idempotency_key = ${idempotencyKey}`);
  await sql.transaction(queries);
  return result;
}

export async function getWorkFlowBoard({ organizationId, principalId, boardId, includeItems = true, limit = 100, offset = 0, search = "", topLevelOnly = false, parentItemId, itemId, orderedItemIds } = {}) {
  await ensureWorkFlowPlatformSchema();
  if (principalId) await assertWorkFlowBoardPermission({ organizationId, principalId, boardId, permission: "board.read" });
  const sql = getWorkFlowSql();
  const boardRows = await sql`SELECT boards.*,
    (SELECT identity.metadata_json->'columnOrder' FROM work_flow.migration_identity_map identity
      WHERE identity.organization_id=boards.organization_id AND identity.destination_id=boards.id::text
        AND identity.source_kind='board' AND identity.destination_kind='board' AND identity.source_system='monday' AND identity.state='active' LIMIT 1) AS column_order,
    EXISTS (SELECT 1 FROM work_flow.board_favorites favorite WHERE favorite.board_id = boards.id AND favorite.principal_id = ${principalId || null}) AS is_favorite,
    (SELECT job.result_json->>'sourceOrderVersion' = '1' FROM work_flow.import_jobs job WHERE job.board_id = boards.id AND job.organization_id = boards.organization_id
      AND job.source_kind = 'monday' AND job.status = 'completed' ORDER BY job.finished_at DESC, job.id DESC LIMIT 1) AS source_ordered
    FROM work_flow.boards boards WHERE boards.id = ${boardId} AND boards.organization_id = ${organizationId} AND boards.state <> 'trashed' LIMIT 1`;
  if (!boardRows[0]) return null;
  const take = Math.max(1, Math.min(500, Number(limit) || 100));
  const skip = Math.max(0, Number.isSafeInteger(Number(offset)) ? Number(offset) : 0);
  const needle = itemId ? "" : String(search || "").trim().slice(0, 200);
  const columnsPromise = sql`SELECT column_record.id AS stable_column_id, column_record.board_id, column_record.stable_key, version.* FROM work_flow.columns column_record JOIN work_flow.column_versions version ON version.column_id = column_record.id AND version.schema_version_id = ${boardRows[0].active_schema_version_id} WHERE column_record.board_id = ${boardId} AND column_record.organization_id = ${organizationId} ORDER BY CASE WHEN version.settings_json->>'sourceLevel' IS DISTINCT FROM 'subitem'
    THEN array_position(${boardRows[0].column_order || []}::text[], version.settings_json->>'sourceColumnId') END NULLS LAST, version.rank, column_record.id`;
  const policiesPromise = principalId ? getEffectiveWorkFlowFieldPolicies({ organizationId, boardId, principalId, ownerPrincipalId: boardRows[0].owner_principal_id }) : Promise.resolve(new Map());
  const unfilteredItemsPromise = !includeItems ? Promise.resolve([]) : orderedItemIds ? sql`
      SELECT item.*, updater.display_name AS updater_name,
        (SELECT COUNT(*)::integer FROM work_flow.items child WHERE child.parent_item_id = item.id AND child.state = 'active') AS child_count
      FROM unnest(${orderedItemIds}::uuid[]) WITH ORDINALITY AS selected(id, ord)
      JOIN work_flow.items item ON item.id=selected.id
      LEFT JOIN work_flow.principals updater ON updater.id=item.updated_by_principal_id AND updater.organization_id=item.organization_id
      WHERE item.board_id=${boardId} AND item.organization_id=${organizationId} AND item.parent_item_id IS NULL AND item.state='active'
      ORDER BY selected.ord LIMIT ${take}
    ` : itemId ? sql`
      SELECT item.*, updater.display_name AS updater_name,
        (SELECT COUNT(*)::integer FROM work_flow.items child WHERE child.parent_item_id = item.id AND child.state <> 'trashed') AS child_count
      FROM work_flow.items item
      LEFT JOIN work_flow.principals updater ON updater.id = item.updated_by_principal_id AND updater.organization_id = item.organization_id
      WHERE item.id = ${itemId} AND item.board_id = ${boardId} AND item.organization_id = ${organizationId} AND item.state <> 'trashed'
      LIMIT 1
    ` : needle ? Promise.resolve(null) : boardRows[0].source_ordered ? sql`
      SELECT item.*, updater.display_name AS updater_name,
        (SELECT COUNT(*)::integer FROM work_flow.items child WHERE child.parent_item_id = item.id AND child.state = 'active') AS child_count
      FROM work_flow.items item LEFT JOIN work_flow.principals updater ON updater.id = item.updated_by_principal_id AND updater.organization_id = item.organization_id
      WHERE item.board_id = ${boardId} AND item.organization_id = ${organizationId} AND item.state = 'active'
        AND (${parentItemId || null}::uuid IS NULL OR item.parent_item_id = ${parentItemId || null})
        AND (${topLevelOnly && !parentItemId} = false OR item.parent_item_id IS NULL)
      ORDER BY CASE WHEN ${boardId === WORK_FLOW_TABLE_ID} THEN item.rank END, item.updated_at DESC, item.id DESC LIMIT ${take + 1} OFFSET ${skip}
    ` : parentItemId !== undefined ? sql`
      SELECT item.*, updater.display_name AS updater_name,
        (SELECT COUNT(*)::integer FROM work_flow.items child WHERE child.parent_item_id = item.id AND child.state <> 'trashed') AS child_count
      FROM work_flow.items item
      LEFT JOIN work_flow.principals updater ON updater.id = item.updated_by_principal_id AND updater.organization_id = item.organization_id
      WHERE item.board_id = ${boardId} AND item.organization_id = ${organizationId} AND item.state <> 'trashed'
        AND item.parent_item_id = ${parentItemId}
      ORDER BY item.updated_at DESC, item.id DESC
      LIMIT ${take + 1} OFFSET ${skip}
    ` : topLevelOnly ? sql`
      SELECT item.*, updater.display_name AS updater_name,
        (SELECT COUNT(*)::integer FROM work_flow.items child WHERE child.parent_item_id = item.id AND child.state <> 'trashed') AS child_count
      FROM work_flow.items item
      LEFT JOIN work_flow.principals updater ON updater.id = item.updated_by_principal_id AND updater.organization_id = item.organization_id
      WHERE item.board_id = ${boardId} AND item.organization_id = ${organizationId} AND item.state <> 'trashed'
        AND item.parent_item_id IS NULL
      ORDER BY item.updated_at DESC, item.id DESC
      LIMIT ${take + 1} OFFSET ${skip}
    ` : sql`
      SELECT item.*, updater.display_name AS updater_name,
        (SELECT COUNT(*)::integer FROM work_flow.items child WHERE child.parent_item_id = item.id AND child.state <> 'trashed') AS child_count
      FROM work_flow.items item
      LEFT JOIN work_flow.principals updater ON updater.id = item.updated_by_principal_id AND updater.organization_id = item.organization_id
      WHERE item.board_id = ${boardId} AND item.organization_id = ${organizationId} AND item.state <> 'trashed'
      ORDER BY item.updated_at DESC, item.id DESC
      LIMIT ${take + 1} OFFSET ${skip}
    `;
  const [groupRows, columnRows, fieldPolicies, unfilteredItems] = await Promise.all([
    boardRows[0].source_ordered ? sql`SELECT * FROM work_flow.groups WHERE board_id = ${boardId} AND organization_id = ${organizationId} AND state = 'active' ORDER BY rank, id` : sql`
      SELECT group_record.*, MAX(item.updated_at) FILTER (WHERE item.state <> 'trashed' AND item.parent_item_id IS NULL) AS latest_item_at
      FROM work_flow.groups group_record
      LEFT JOIN work_flow.items item ON item.group_id = group_record.id AND item.board_id = group_record.board_id AND item.organization_id = group_record.organization_id AND item.parent_item_id IS NULL AND item.state <> 'trashed'
      WHERE group_record.board_id = ${boardId} AND group_record.organization_id = ${organizationId} AND group_record.state <> 'trashed'
      GROUP BY group_record.id
      ORDER BY latest_item_at DESC NULLS LAST, group_record.rank, group_record.id
    `,
    columnsPromise,
    policiesPromise,
    unfilteredItemsPromise,
  ]);
  const readableColumnRows = columnRows.filter((column) => fieldPolicies.get(column.stable_column_id)?.readEffect !== "deny");
  const searchableColumnIds = readableColumnRows.filter((column) => fieldPolicies.get(column.stable_column_id)?.readEffect !== "redact").map((column) => column.stable_column_id);
  const itemRows = !includeItems ? [] : needle ? await sql`
      WITH ordered AS (
        SELECT item.*, ROW_NUMBER() OVER (ORDER BY item.updated_at DESC, item.id DESC) AS board_number,
          (SELECT COUNT(*)::integer FROM work_flow.items child WHERE child.parent_item_id = item.id AND child.state <> 'trashed') AS child_count
        FROM work_flow.items item
        WHERE item.board_id = ${boardId} AND item.organization_id = ${organizationId} AND item.state <> 'trashed'
          AND (${Boolean(boardRows[0].source_ordered)} = false OR item.state = 'active')
      )
      SELECT item.*, updater.display_name AS updater_name FROM ordered item
      LEFT JOIN work_flow.principals updater ON updater.id = item.updated_by_principal_id AND updater.organization_id = item.organization_id
      WHERE POSITION(LOWER(${needle}) IN LOWER(item.name)) > 0
        OR EXISTS (
          SELECT 1 FROM work_flow.cell_values cell
          WHERE cell.item_id = item.id AND cell.organization_id = ${organizationId}
            AND cell.column_id = ANY(${searchableColumnIds}::uuid[])
            AND POSITION(LOWER(${needle}) IN LOWER(cell.structured_value_json::text)) > 0
        )
      ORDER BY (item.parent_item_id IS NOT NULL), item.updated_at DESC, item.id DESC LIMIT ${take + 1} OFFSET ${skip}
    ` : unfilteredItems;
  const hasMoreItems = includeItems && itemRows.length > take;
  const pageRows = itemRows.slice(0, take);
  const valueRowsPromise = pageRows.length ? sql`
    SELECT item_id, column_id, structured_value_json, revision, NULL::jsonb AS monday_source
    FROM work_flow.cell_values
    WHERE organization_id = ${organizationId} AND item_id = ANY(${pageRows.map((row) => row.id)}::uuid[])
    UNION ALL
    SELECT destination_id::uuid, NULL::uuid, NULL::jsonb, NULL::bigint, metadata_json->'mondaySource'
    FROM work_flow.migration_identity_map
    WHERE organization_id = ${organizationId} AND source_system = 'monday' AND destination_kind = 'item'
      AND source_kind IN ('item', 'subitem') AND state IN ('active', 'missing')
      AND destination_id = ANY(${pageRows.map((row) => String(row.id))}::text[]) AND metadata_json ? 'mondaySource'
  ` : Promise.resolve([]);
  const updateCountRowsPromise = pageRows.length ? sql`
    SELECT thread.target_id, COUNT(update_record.id)::integer AS update_count
    FROM work_flow.threads thread
    JOIN work_flow.updates update_record ON update_record.thread_id = thread.id AND update_record.organization_id = thread.organization_id AND update_record.state <> 'deleted'
    WHERE thread.organization_id = ${organizationId} AND thread.board_id = ${boardId} AND thread.target_kind = 'item'
      AND thread.target_id = ANY(${pageRows.map((row) => String(row.id))}::text[]) AND thread.state <> 'archived'
    GROUP BY thread.target_id
  ` : Promise.resolve([]);
  const [valueRows, updateCountRows] = await Promise.all([valueRowsPromise, updateCountRowsPromise]);
  const updateCounts = new Map(updateCountRows.map((row) => [String(row.target_id), Number(row.update_count || 0)]));
  const valuesByItem = new Map();
  const mondaySources = new Map();
  for (const value of valueRows) {
    if (value.monday_source) { mondaySources.set(value.item_id, value.monday_source); continue; }
    const policy = fieldPolicies.get(value.column_id);
    if (policy?.readEffect === "deny") continue;
    if (!valuesByItem.has(value.item_id)) valuesByItem.set(value.item_id, {});
    valuesByItem.get(value.item_id)[value.column_id] = policy?.readEffect === "redact" ? redactWorkFlowValue(value.structured_value_json, policy.maskKind) : value.structured_value_json;
  }
  const orderedItems = pageRows.map((row, index) => {
    const values = { ...(valuesByItem.get(row.id) || {}) };
    for (const column of readableColumnRows) {
      const columnId = column.stable_column_id || column.column_id || column.id;
      if (column.field_type_key === "auto_number") values[columnId] = row.board_number ? Number(row.board_number) : skip + index + 1;
      else if (column.field_type_key === "created_at") values[columnId] = row.created_at;
      else if (column.field_type_key === "updated_at") values[columnId] = row.updated_at;
    }
    const mapped = mapItem(row);
    const source = WORK_OWNED_BOARD_IDS.includes(boardId) ? null : mondaySources.get(row.id);
    const readableSource = source ? { ...source, values: Object.fromEntries(Object.entries(source.values || {}).filter(([id]) => searchableColumnIds.includes(id))) } : null;
    return { ...mapped, childCount: Number(row.child_count || 0), updatedBy: row.updated_by_principal_id ? { id: row.updated_by_principal_id, label: row.updater_name || "Team member" } : null, updateCount: updateCounts.get(String(row.id)) || 0, values, sourceConflicts: mondayItemConflicts({ ...mapped, values }, readableSource) };
  });
  return {
    board: { ...mapBoard(boardRows[0]), sourceOrdered: Boolean(boardRows[0].source_ordered) },
    groups: groupRows.map(mapGroup),
    columns: readableColumnRows.map((column) => ({ ...mapColumn(column), readOnly: Boolean(column.read_only || fieldPolicies.get(column.stable_column_id)?.writeEffect === "deny"), access: fieldPolicies.get(column.stable_column_id) || null })),
    items: orderedItems,
    hasMoreItems,
    nextOffset: hasMoreItems ? skip + pageRows.length : null,
  };
}

export async function updateWorkFlowBoardConfiguration({ context, boardId, input, expectedRevision } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "board.configure" });
  if (expectedRevision === null || expectedRevision === undefined) throw Object.assign(new Error("The current board revision is required."), { code: "REVISION_REQUIRED", status: 428 });
  const sql = getWorkFlowSql();
  const rows = await sql`SELECT * FROM work_flow.boards WHERE id = ${boardId} AND organization_id = ${context.organizationId} AND state <> 'trashed' LIMIT 1`;
  const board = rows[0];
  if (!board) throw Object.assign(new Error("Board not found."), { code: "NOT_FOUND", status: 404 });
  if (String(board.revision) !== String(expectedRevision)) throw Object.assign(new Error("The board changed after it was opened."), { code: "REVISION_CONFLICT", status: 409, details: { expectedRevision: String(expectedRevision), currentRevision: String(board.revision) } });
  const hierarchyMaxDepth = input?.hierarchyMaxDepth === undefined ? Number(board.hierarchy_max_depth || 20) : Number(input.hierarchyMaxDepth);
  const deepest = await sql`SELECT COALESCE(MAX(depth), 0)::integer AS depth FROM work_flow.items WHERE board_id = ${boardId} AND organization_id = ${context.organizationId} AND state <> 'trashed'`;
  const requiredLevels = Number(deepest[0]?.depth || 0) + 1;
  if (hierarchyMaxDepth < requiredLevels) throw Object.assign(new Error(`This board already contains ${requiredLevels} hierarchy levels.`), { code: "HIERARCHY_DEPTH_LIMIT", status: 409, details: { requiredLevels, requestedMaxDepth: hierarchyMaxDepth } });
  const name = input?.name === undefined ? board.name : requiredText(input.name, "name", 300);
  const description = input?.description === undefined ? board.description : String(input.description || "").trim().slice(0, 5000);
  const visibility = input?.visibility === undefined ? board.visibility : input.visibility;
  const correlationId = workFlowId(); const nextRevision = Number(board.revision) + 1;
  await sql.transaction([
    sql`UPDATE work_flow.boards SET name = ${name}, description = ${description}, visibility = ${visibility}, hierarchy_max_depth = ${hierarchyMaxDepth}, revision = revision + 1, updated_at = NOW() WHERE id = ${boardId} AND organization_id = ${context.organizationId} AND revision = ${Number(expectedRevision)}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, before_json, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'board.configured', 'board', ${boardId}, ${correlationId}, ${JSON.stringify({ name: board.name, description: board.description, visibility: board.visibility, hierarchyMaxDepth: Number(board.hierarchy_max_depth || 20) })}::jsonb, ${JSON.stringify({ name, description, visibility, hierarchyMaxDepth })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'board', ${boardId}, ${nextRevision}, 'workflow.board.configured', ${JSON.stringify({ boardId, name, visibility, hierarchyMaxDepth })}::jsonb, ${correlationId})`,
  ]);
  return { board: mapBoard({ ...board, name, description, visibility, hierarchy_max_depth: hierarchyMaxDepth, revision: nextRevision, updated_at: new Date().toISOString() }) };
}

export async function createWorkFlowItem({ context, boardId, input, expectedBoardRevision = null, idempotencyKey, domainActor, mutationContext = null, sourceImport = null } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "item.create" });
  const sql = getWorkFlowSql();
  const name = requiredText(input?.name, "name", 500);
  const operation = `item.create:${boardId}`;
  const requestHash = hashJson({ boardId, input });
  if (idempotencyKey) {
    const existing = await sql`SELECT request_hash, status, response_json FROM work_flow.idempotency_records WHERE organization_id = ${context.organizationId} AND principal_id = ${context.principalId} AND operation = ${operation} AND idempotency_key = ${idempotencyKey} LIMIT 1`;
    if (existing[0]) {
      if (existing[0].request_hash !== requestHash) throw Object.assign(new Error("Idempotency key was already used with a different request."), { code: "IDEMPOTENCY_CONFLICT", status: 409 });
      if (existing[0].status === "completed") return { ...existing[0].response_json, replayed: true };
      throw Object.assign(new Error("The original request is still processing."), { code: "JOB_PENDING", status: 409, retryable: true });
    }
  }
  const boardRows = await sql`SELECT * FROM work_flow.boards WHERE id = ${boardId} AND organization_id = ${context.organizationId} AND state = 'active' LIMIT 1`;
  const board = boardRows[0];
  if (!board) throw Object.assign(new Error("Board not found."), { code: "NOT_FOUND", status: 404 });
  if (expectedBoardRevision !== null && String(board.revision) !== String(expectedBoardRevision)) throw Object.assign(new Error("The board changed after it was opened."), { code: "REVISION_CONFLICT", status: 409, details: { expectedRevision: String(expectedBoardRevision), currentRevision: String(board.revision) } });
  const month = itemMonth(boardId, input);
  const group = month ? await ensureMonthlyGroup(sql, board, month) : (input?.groupId
    ? await sql`SELECT * FROM work_flow.groups WHERE id = ${input.groupId} AND board_id = ${boardId} AND state = 'active' LIMIT 1`
    : await sql`SELECT * FROM work_flow.groups WHERE board_id = ${boardId} AND state = 'active' ORDER BY rank, id LIMIT 1`)[0];
  if (!group) throw Object.assign(new Error("An active group is required."), { code: "VALIDATION_FAILED", status: 400 });
  let parent = null;
  if (input?.parentItemId) {
    const parentRows = await sql`SELECT * FROM work_flow.items WHERE id = ${input.parentItemId} AND board_id = ${boardId} AND organization_id = ${context.organizationId} AND state = 'active' LIMIT 1`;
    parent = parentRows[0];
    if (!parent) throw Object.assign(new Error("Parent item not found on this board."), { code: "VALIDATION_FAILED", status: 400 });
    assertWorkFlowHierarchyDepth({ rootDepth: Number(parent.depth) + 1, maxDepth: Number(board.hierarchy_max_depth || 20) });
  }
  const columnRows = await sql`SELECT column_record.id AS stable_column_id, column_record.stable_key, version.* FROM work_flow.columns column_record JOIN work_flow.column_versions version ON version.column_id = column_record.id AND version.schema_version_id = ${board.active_schema_version_id} WHERE column_record.board_id = ${boardId}`;
  const fieldPolicies = await getEffectiveWorkFlowFieldPolicies({ organizationId: context.organizationId, boardId, principalId: context.principalId, ownerPrincipalId: board.owner_principal_id });
  const inputValues = input?.values && typeof input.values === "object" && !Array.isArray(input.values) ? input.values : {};
  const values = [];
  for (const column of columnRows) {
    if (column.field_type_key === "name") continue;
    const supplied = Object.hasOwn(inputValues, column.stable_column_id) || Object.hasOwn(inputValues, column.id) || Object.hasOwn(inputValues, column.stable_key);
    const raw = Object.hasOwn(inputValues, column.stable_column_id) ? inputValues[column.stable_column_id] : Object.hasOwn(inputValues, column.id) ? inputValues[column.id] : inputValues[column.stable_key];
    if (!supplied && column.required && column.field_type_key !== "name" && column.default_value_json === null) throw Object.assign(new Error(`${column.label} is required.`), { code: "REQUIRED_FIELD_MISSING", status: 400, fieldErrors: [{ fieldId: column.stable_column_id, code: "REQUIRED", message: `${column.label} is required.` }] });
    if (!supplied && column.default_value_json === null) continue;
    if (fieldPolicies.get(column.stable_column_id)?.writeEffect === "deny") {
      if (supplied) throw Object.assign(new Error(`Your board role cannot set ${column.label}.`), { code: "ACCESS_DENIED", status: 403, details: { columnId: column.stable_column_id, policy: "field.write.deny" } });
      continue;
    }
    if (column.read_only) continue;
    const normalized = normalizeWorkFlowValue(column.field_type_key, supplied ? raw : column.default_value_json, column.settings_json || {});
    const domainObjects = await validateWorkFlowDomainCellReference({ column, value: normalized, actor: domainActor });
    if (normalized !== null) values.push({ column: { ...column, id: column.stable_column_id }, value: normalized, domainObjects });
  }
  const itemId = workFlowId();
  const correlationId = mutationContext?.correlationId || workFlowId();
  const itemRank = workFlowRank(Date.now());
  const result = { item: { id: itemId, boardId, groupId: group.id, parentItemId: parent?.id || null, schemaVersionId: board.active_schema_version_id, name, rank: itemRank, depth: parent ? Number(parent.depth) + 1 : 0, state: "active", revision: "1", values: Object.fromEntries(values.map(({ column, value }) => [column.id, value])) }, boardRevision: String(Number(board.revision) + 1) };
  const queries = [];
  if (idempotencyKey) queries.push(sql`INSERT INTO work_flow.idempotency_records (organization_id, principal_id, operation, idempotency_key, request_hash) VALUES (${context.organizationId}, ${context.principalId}, ${operation}, ${idempotencyKey}, ${requestHash})`);
  queries.push(
    sql`INSERT INTO work_flow.items (id, organization_id, board_id, group_id, parent_item_id, schema_version_id, name, rank, depth, created_by_principal_id, updated_by_principal_id) VALUES (${itemId}, ${context.organizationId}, ${boardId}, ${group.id}, ${parent?.id || null}, ${board.active_schema_version_id}, ${name}, ${itemRank}, ${parent ? Number(parent.depth) + 1 : 0}, ${context.principalId}, ${context.principalId})`,
  );
  if (parent) queries.push(sql`INSERT INTO work_flow.item_closure (organization_id, board_id, ancestor_item_id, descendant_item_id, depth) SELECT organization_id, board_id, ancestor_item_id, ${itemId}, depth + 1 FROM work_flow.item_closure WHERE descendant_item_id = ${parent.id}`);
  queries.push(sql`INSERT INTO work_flow.item_closure (organization_id, board_id, ancestor_item_id, descendant_item_id, depth) VALUES (${context.organizationId}, ${boardId}, ${itemId}, ${itemId}, 0)`);
  for (const { column, value } of values) queries.push(sql`INSERT INTO work_flow.cell_values (id, organization_id, item_id, column_id, schema_version_id, value_kind, structured_value_json) VALUES (${workFlowId()}, ${context.organizationId}, ${itemId}, ${column.id}, ${board.active_schema_version_id}, ${column.field_type_key}, ${JSON.stringify(value)}::jsonb)`);
  for (const { column, domainObjects } of values) for (const object of domainObjects) queries.push(sql`INSERT INTO work_flow.item_domain_refs (id, organization_id, item_id, domain_type, entity_id, role, source_revision, source_updated_at, last_projected_at, health) VALUES (${workFlowId()}, ${context.organizationId}, ${itemId}, ${object.domainType}, ${String(object.entityId)}, ${`column:${column.id}`}, ${object.revision || null}, ${object.values?.updatedAt || null}, NOW(), 'healthy') ON CONFLICT (item_id, domain_type, entity_id, role) DO UPDATE SET source_revision = EXCLUDED.source_revision, source_updated_at = EXCLUDED.source_updated_at, last_projected_at = NOW(), health = 'healthy', error_code = NULL, updated_at = NOW()`);
  queries.push(
    sql`UPDATE work_flow.boards SET revision = revision + 1, updated_at = NOW() WHERE id = ${boardId} AND organization_id = ${context.organizationId}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'item.created', 'item', ${itemId}, ${correlationId}, ${JSON.stringify({ boardId, groupId: group.id, parentItemId: parent?.id || null, name })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id, causation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'item', ${itemId}, 1, 'workflow.item.created', ${JSON.stringify({ itemId, boardId, groupId: group.id, parentItemId: parent?.id || null })}::jsonb, ${correlationId}, ${mutationContext?.causationId || null})`,
  );
  if (idempotencyKey) queries.push(sql`UPDATE work_flow.idempotency_records SET status = 'completed', response_json = ${JSON.stringify(result)}::jsonb, updated_at = NOW() WHERE organization_id = ${context.organizationId} AND principal_id = ${context.principalId} AND operation = ${operation} AND idempotency_key = ${idempotencyKey}`);
  const deliver = !sourceImport && await prepareAssignmentNotifications({changes:values.map(({column,value}) => ({type:column.field_type_key,after:value})),queries,sql,context,boardId,itemId,name,correlationId});
  await sql.transaction(queries);
  if (deliver) await deliver();
  return result;
}

export async function updateWorkFlowItem({ context, boardId, itemId, input, expectedRevision, idempotencyKey, domainActor, mutationContext = null, additionalQueries = [], sourceImport = null } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  if (expectedRevision === null || expectedRevision === undefined) throw Object.assign(new Error("The current item revision is required."), { code: "REVISION_REQUIRED", status: 428 });
  const [, itemRows] = await Promise.all([
    assertWorkFlowBoardPermission({ ...context, boardId, permission: "item.update" }),
    sql`
    SELECT item.*, board.active_schema_version_id AS board_active_schema_version_id, board.owner_principal_id AS board_owner_principal_id,
      (SELECT identity.metadata_json->'mondaySource' FROM work_flow.migration_identity_map identity
       WHERE identity.organization_id = item.organization_id AND identity.destination_id = item.id::text
         AND identity.source_system = 'monday' AND identity.destination_kind = 'item' AND identity.source_kind IN ('item', 'subitem')
         AND identity.state IN ('active', 'missing') ORDER BY identity.updated_at DESC LIMIT 1) AS monday_source
    FROM work_flow.items item
    JOIN work_flow.boards board ON board.id = item.board_id AND board.organization_id = item.organization_id
    WHERE item.id = ${itemId} AND item.board_id = ${boardId} AND item.organization_id = ${context.organizationId} AND item.state <> 'trashed'
    LIMIT 1
  `]);
  const item = itemRows[0];
  if (!item) throw Object.assign(new Error("Item not found."), { code: "NOT_FOUND", status: 404 });
  if (String(item.revision) !== String(expectedRevision)) throw Object.assign(new Error("The item changed after it was opened."), { code: "REVISION_CONFLICT", status: 409, details: { expectedRevision: String(expectedRevision), currentRevision: String(item.revision) } });

  const valuesInput = input?.values && typeof input.values === "object" && !Array.isArray(input.values) ? input.values : {};
  const valueKeys = Object.keys(valuesInput);
  const operation = `item.update:${itemId}`;
  const requestHash = hashJson({ boardId, itemId, expectedRevision, input });
  const [columnRows, fieldPolicies, existingIdempotencyRows] = await Promise.all([valueKeys.length ? sql`
    SELECT column_record.id AS stable_column_id, column_record.stable_key, version.*, binding.binding_kind, binding.write_mode AS binding_write_mode, binding.write_command,
      cell.structured_value_json AS previous_value_json
    FROM work_flow.columns column_record
    JOIN work_flow.column_versions version ON version.column_id = column_record.id AND version.schema_version_id = ${item.board_active_schema_version_id}
    LEFT JOIN work_flow.field_bindings binding ON binding.column_id = column_record.id AND binding.organization_id = column_record.organization_id
    LEFT JOIN work_flow.cell_values cell ON cell.item_id = ${itemId} AND cell.column_id = column_record.id AND cell.organization_id = column_record.organization_id
    WHERE column_record.board_id = ${boardId} AND column_record.organization_id = ${context.organizationId}
  ` : Promise.resolve([]), getEffectiveWorkFlowFieldPolicies({ organizationId: context.organizationId, boardId, principalId: context.principalId, ownerPrincipalId: item.board_owner_principal_id }), idempotencyKey ? sql`SELECT request_hash, status, response_json FROM work_flow.idempotency_records WHERE organization_id = ${context.organizationId} AND principal_id = ${context.principalId} AND operation = ${operation} AND idempotency_key = ${idempotencyKey} LIMIT 1` : Promise.resolve([])]);
  const columnsByKey = new Map(columnRows.flatMap((column) => [[column.stable_column_id, column], [column.id, column], [column.stable_key, column]]));
  const previousValues = new Map(columnRows.map((row) => [String(row.stable_column_id), row.previous_value_json]));
  let normalizedValues = [];
  for (const key of valueKeys) {
    const column = columnsByKey.get(key);
    if (!column) throw Object.assign(new Error(`Column ${key} is not part of the active item schema.`), { code: "VALIDATION_FAILED", status: 400, fieldErrors: [{ field: `values.${key}`, code: "UNKNOWN_COLUMN", message: "Unknown column." }] });
    if (column.binding_kind) throw Object.assign(new Error(column.binding_write_mode === "command" ? `${column.label} must be changed through its registered source command.` : `${column.label} is controlled by its source record.`), { code: column.binding_write_mode === "command" ? "DOMAIN_COMMAND_REQUIRED" : "ACCESS_DENIED", status: 403, details: { columnId: column.id, writeMode: column.binding_write_mode, writeCommand: column.write_command || null } });
    if (fieldPolicies.get(column.stable_column_id)?.writeEffect === "deny") throw Object.assign(new Error(`Your board role cannot edit ${column.label}.`), { code: "ACCESS_DENIED", status: 403, details: { columnId: column.stable_column_id, policy: "field.write.deny" } });
    if (column.read_only || ["name", "formula_result", "json_readonly", "audit_actor", "action", "button"].includes(column.field_type_key)) throw Object.assign(new Error(`${column.label} is read-only.`), { code: "ACCESS_DENIED", status: 403 });
    let value;
    try {
      value = normalizeWorkFlowValue(column.field_type_key, valuesInput[key], column.settings_json || {});
    } catch (error) {
      throw Object.assign(new Error(error.message), { code: "VALIDATION_FAILED", status: 400, fieldErrors: [{ field: `values.${key}`, code: "INVALID_VALUE", message: error.message }] });
    }
    const domainObjects = await validateWorkFlowDomainCellReference({ column, value, actor: domainActor });
    normalizedValues.push({ column: { ...column, id: column.stable_column_id }, value, domainObjects });
  }
  const sourceSnapshot = { name: input?.name ?? item.name, groupId: input?.groupId ?? item.group_id, values: Object.fromEntries(normalizedValues.map(({ column, value }) => [column.id, value])) };
  let merged = sourceSnapshot;
  if (sourceImport?.system === "monday" && sourceImport.scope !== `board:${mondayImportSource(context.organizationId)}`) {
    let baseline = item.monday_source || sourceImport.baseline;
    if (baseline && !item.monday_source) baseline = { ...baseline, values: Object.fromEntries(Object.entries(baseline.values || {}).map(([id, value]) => {
      const column = columnsByKey.get(id);
      try { return [id, column ? normalizeWorkFlowValue(column.field_type_key, value, column.settings_json || {}) : value]; } catch { return [id, value]; }
    })) };
    merged = mergeMondayItemFields({ current: { name: item.name, groupId: item.group_id, values: Object.fromEntries(previousValues) }, incoming: sourceSnapshot, baseline });
    normalizedValues = normalizedValues.filter((entry) => sameMondayValue(entry.value, merged.values[entry.column.id]));
  }
  let group = null;
  if (merged.groupId && merged.groupId !== item.group_id) {
    const groups = await sql`SELECT * FROM work_flow.groups WHERE id = ${merged.groupId} AND board_id = ${boardId} AND organization_id = ${context.organizationId} AND state = 'active' LIMIT 1`;
    group = groups[0];
    if (!group) throw Object.assign(new Error("Destination group not found."), { code: "VALIDATION_FAILED", status: 400 });
  }
  const name = input?.name === undefined ? item.name : requiredText(merged.name, "name", 500);
  const nextRevision = String(Number(item.revision) + 1);
  if (idempotencyKey) {
    const existing = existingIdempotencyRows;
    if (existing[0]?.request_hash !== undefined) {
      if (existing[0].request_hash !== requestHash) throw Object.assign(new Error("Idempotency key was already used with a different request."), { code: "IDEMPOTENCY_CONFLICT", status: 409 });
      if (existing[0].status === "completed") return { ...existing[0].response_json, replayed: true };
    }
  }
  const result = { item: { ...mapItem({ ...item, name, group_id: group?.id || item.group_id, revision: nextRevision, updated_at: new Date().toISOString() }), values: sourceImport?.system === "monday" ? merged.values : Object.fromEntries(normalizedValues.map(({ column, value }) => [column.id, value])) } };
  const comparisonSource = sourceImport?.system === "monday" ? sourceSnapshot : item.monday_source;
  if (!WORK_OWNED_BOARD_IDS.includes(boardId) && comparisonSource) {
    const editedSource = sourceImport?.system === "monday" ? comparisonSource : { ...(input?.name === undefined ? {} : { name: comparisonSource.name }), ...(input?.groupId === undefined ? {} : { groupId: comparisonSource.groupId }), values: Object.fromEntries(normalizedValues.filter(({ column }) => Object.hasOwn(comparisonSource.values || {}, column.id) && !["deny", "redact"].includes(fieldPolicies.get(column.id)?.readEffect)).map(({ column }) => [column.id, comparisonSource.values[column.id]])) };
    result.item.sourceConflicts = mondayItemConflicts({ ...result.item, groupId: group?.id || item.group_id }, editedSource);
  }
  if (sourceImport?.system === "monday") result.sourceSnapshot = sourceSnapshot;
  const changes = normalizedValues.map(({ column, value }) => ({ columnId: column.id, type: column.field_type_key, before: previousValues.get(String(column.id)) ?? null, after: value }));
  const correlationId = mutationContext?.correlationId || workFlowId();
  // Lock before checking the revision so a concurrent save cannot write cells after
  // its item UPDATE matched zero rows. Internal extensions share this transaction.
  const queries = [
    sql`SELECT id FROM work_flow.items WHERE id = ${itemId} AND organization_id = ${context.organizationId} FOR UPDATE`,
    sql`SELECT 1 / CASE WHEN EXISTS (SELECT 1 FROM work_flow.items item JOIN work_flow.boards board ON board.id = item.board_id WHERE item.id = ${itemId} AND item.organization_id = ${context.organizationId} AND item.revision = ${Number(expectedRevision)} AND item.state = ${item.state} AND board.active_schema_version_id = ${item.board_active_schema_version_id}) THEN 1 ELSE 0 END AS revision_guard`,
    ...additionalQueries,
  ];
  if (sourceImport?.system === "monday") queries.push(sql`UPDATE work_flow.migration_identity_map SET metadata_json = metadata_json || ${JSON.stringify({ mondaySource: sourceSnapshot })}::jsonb
    WHERE organization_id = ${context.organizationId} AND destination_id = ${itemId} AND source_system = 'monday'
      AND source_scope = ${sourceImport.scope} AND source_id = ${String(sourceImport.sourceId)} AND source_kind IN ('item', 'subitem')`);
  if (idempotencyKey) queries.push(sql`INSERT INTO work_flow.idempotency_records (organization_id, principal_id, operation, idempotency_key, request_hash) VALUES (${context.organizationId}, ${context.principalId}, ${operation}, ${idempotencyKey}, ${requestHash})`);
  queries.push(sql`UPDATE work_flow.items SET name = ${name}, group_id = ${group?.id || item.group_id}, revision = revision + 1, updated_at = NOW(), updated_by_principal_id = ${context.principalId} WHERE id = ${itemId} AND organization_id = ${context.organizationId} AND revision = ${Number(expectedRevision)}`);
  for (const { column, value } of normalizedValues) {
    if (value === null) queries.push(sql`DELETE FROM work_flow.cell_values WHERE item_id = ${itemId} AND column_id = ${column.id} AND organization_id = ${context.organizationId}`);
    else queries.push(sql`INSERT INTO work_flow.cell_values (id, organization_id, item_id, column_id, schema_version_id, value_kind, structured_value_json) VALUES (${workFlowId()}, ${context.organizationId}, ${itemId}, ${column.id}, ${item.board_active_schema_version_id}, ${column.field_type_key}, ${JSON.stringify(value)}::jsonb) ON CONFLICT (item_id, column_id) DO UPDATE SET structured_value_json = EXCLUDED.structured_value_json, schema_version_id = EXCLUDED.schema_version_id, value_kind = EXCLUDED.value_kind, revision = work_flow.cell_values.revision + 1, updated_at = NOW()`);
    queries.push(sql`INSERT INTO work_flow.cell_value_history (id, organization_id, item_id, column_id, item_revision, value_kind, value_json, actor_principal_id, correlation_id) VALUES (${workFlowId()}, ${context.organizationId}, ${itemId}, ${column.id}, ${Number(nextRevision)}, ${column.field_type_key}, ${value === null ? null : JSON.stringify(value)}::jsonb, ${context.principalId}, ${correlationId})`);
  }
  for (const { column, domainObjects } of normalizedValues) if (["domain_ref", "domain_refs"].includes(column.field_type_key)) {
    const role = `column:${column.id}`;
    queries.push(sql`DELETE FROM work_flow.item_domain_refs WHERE organization_id = ${context.organizationId} AND item_id = ${itemId} AND role = ${role}`);
    for (const object of domainObjects) queries.push(sql`INSERT INTO work_flow.item_domain_refs (id, organization_id, item_id, domain_type, entity_id, role, source_revision, source_updated_at, last_projected_at, health) VALUES (${workFlowId()}, ${context.organizationId}, ${itemId}, ${object.domainType}, ${String(object.entityId)}, ${role}, ${object.revision || null}, ${object.values?.updatedAt || null}, NOW(), 'healthy')`);
  }
  queries.push(
    sql`UPDATE work_flow.boards SET revision = revision + 1, updated_at = NOW() WHERE id = ${boardId} AND organization_id = ${context.organizationId}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, before_json, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'item.updated', 'item', ${itemId}, ${correlationId}, ${JSON.stringify({ name: item.name, groupId: item.group_id })}::jsonb, ${JSON.stringify({ name, groupId: group?.id || item.group_id, changedColumns: normalizedValues.map(({ column }) => column.id) })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id, causation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'item', ${itemId}, ${Number(nextRevision)}, 'workflow.item.updated', ${JSON.stringify({ itemId, boardId, changedColumns: normalizedValues.map(({ column }) => column.id), changes })}::jsonb, ${correlationId}, ${mutationContext?.causationId || null})`,
  );
  if (idempotencyKey) queries.push(sql`UPDATE work_flow.idempotency_records SET status = 'completed', response_json = ${JSON.stringify(result)}::jsonb, updated_at = NOW() WHERE organization_id = ${context.organizationId} AND principal_id = ${context.principalId} AND operation = ${operation} AND idempotency_key = ${idempotencyKey}`);
  const deliver = !sourceImport && await prepareAssignmentNotifications({changes:changes,queries,sql,context,boardId,itemId,name,correlationId});
  await sql.transaction(queries);
  if (deliver) await deliver();
  return result;
}

export async function transitionWorkFlowItem({ context, boardId, itemId, action, expectedRevision, cascade = true, mutationContext = null } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: action === "trash" ? "item.trash" : "item.archive" });
  const sql = getWorkFlowSql();
  if (!["archive", "trash", "restore"].includes(action)) throw Object.assign(new Error("Unsupported lifecycle action."), { code: "VALIDATION_FAILED", status: 400 });
  if (expectedRevision === null || expectedRevision === undefined) throw Object.assign(new Error("The current item revision is required."), { code: "REVISION_REQUIRED", status: 428 });
  const rows = await sql`SELECT * FROM work_flow.items WHERE id = ${itemId} AND board_id = ${boardId} AND organization_id = ${context.organizationId} LIMIT 1`;
  const item = rows[0];
  if (!item) throw Object.assign(new Error("Item not found."), { code: "NOT_FOUND", status: 404 });
  if (String(item.revision) !== String(expectedRevision)) throw Object.assign(new Error("The item changed after it was opened."), { code: "REVISION_CONFLICT", status: 409, details: { expectedRevision: String(expectedRevision), currentRevision: String(item.revision) } });
  const state = action === "restore" ? "active" : action === "archive" ? "archived" : "trashed";
  const actionPastTense = { archive: "archived", trash: "trashed", restore: "restored" }[action];
  const targetRows = cascade ? await sql`SELECT descendant_item_id AS id FROM work_flow.item_closure WHERE ancestor_item_id = ${itemId} AND organization_id = ${context.organizationId}` : [{ id: itemId }];
  const targetIds = targetRows.map((row) => row.id);
  const correlationId = mutationContext?.correlationId || workFlowId();
  const archivedAt = state === "archived" ? new Date().toISOString() : null;
  const trashedAt = state === "trashed" ? new Date().toISOString() : null;
  await sql.transaction([
    sql`UPDATE work_flow.items SET state = ${state}, archived_at = ${archivedAt}, trashed_at = ${trashedAt}, revision = revision + 1, updated_at = NOW(), updated_by_principal_id = ${context.principalId} WHERE organization_id = ${context.organizationId} AND id = ANY(${targetIds}::uuid[])`,
    sql`UPDATE work_flow.boards SET revision = revision + 1, updated_at = NOW() WHERE id = ${boardId} AND organization_id = ${context.organizationId}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, before_json, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, ${`item.${actionPastTense}`}, 'item', ${itemId}, ${correlationId}, ${JSON.stringify({ state: item.state })}::jsonb, ${JSON.stringify({ state, cascade, affectedItemIds: targetIds })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id, causation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'item', ${itemId}, ${Number(item.revision) + 1}, ${`workflow.item.${actionPastTense}`}, ${JSON.stringify({ itemId, boardId, state, affectedItemIds: targetIds })}::jsonb, ${correlationId}, ${mutationContext?.causationId || null})`,
  ]);
  return { itemId, state, affectedItemIds: targetIds, revision: String(Number(item.revision) + 1) };
}

export async function moveWorkFlowItem({ context, boardId, itemId, parentItemId = null, groupId = null, expectedRevision, mutationContext = null } = {}) {
  await ensureWorkFlowPlatformSchema(); await assertWorkFlowBoardPermission({ ...context, boardId, permission: "item.update" }); const sql = getWorkFlowSql();
  if (expectedRevision === null || expectedRevision === undefined) throw Object.assign(new Error("The current item revision is required."), { code: "REVISION_REQUIRED", status: 428 });
  const [rows, boardRows] = await Promise.all([sql`SELECT * FROM work_flow.items WHERE id = ${itemId} AND board_id = ${boardId} AND organization_id = ${context.organizationId} AND state <> 'trashed' LIMIT 1`, sql`SELECT hierarchy_max_depth FROM work_flow.boards WHERE id = ${boardId} AND organization_id = ${context.organizationId} LIMIT 1`]); const item = rows[0]; if (!item) throw Object.assign(new Error("Item not found."), { code: "NOT_FOUND", status: 404 });
  if (String(item.revision) !== String(expectedRevision)) throw Object.assign(new Error("The item changed after it was opened."), { code: "REVISION_CONFLICT", status: 409, details: { expectedRevision: String(expectedRevision), currentRevision: String(item.revision) } });
  let parent = null; if (parentItemId) { const parents = await sql`SELECT * FROM work_flow.items WHERE id = ${parentItemId} AND board_id = ${boardId} AND organization_id = ${context.organizationId} AND state = 'active' LIMIT 1`; parent = parents[0]; if (!parent) throw Object.assign(new Error("Destination parent not found."), { code: "VALIDATION_FAILED", status: 400 }); const cycle = await sql`SELECT 1 FROM work_flow.item_closure WHERE ancestor_item_id = ${itemId} AND descendant_item_id = ${parentItemId} LIMIT 1`; if (cycle[0]) throw Object.assign(new Error("An item cannot move beneath its own descendant."), { code: "HIERARCHY_CYCLE", status: 409 }); }
  const destinationGroupId = groupId || parent?.group_id || item.group_id; const groups = await sql`SELECT id FROM work_flow.groups WHERE id = ${destinationGroupId} AND board_id = ${boardId} AND state = 'active' LIMIT 1`; if (!groups[0]) throw Object.assign(new Error("Destination group not found."), { code: "VALIDATION_FAILED", status: 400 });
  const subtree = await sql`SELECT descendant_item_id, depth FROM work_flow.item_closure WHERE ancestor_item_id = ${itemId}`; const maximumRelativeDepth = Math.max(...subtree.map((entry) => Number(entry.depth))); const newRootDepth = parent ? Number(parent.depth) + 1 : 0; assertWorkFlowHierarchyDepth({ rootDepth: newRootDepth, relativeDepth: maximumRelativeDepth, maxDepth: Number(boardRows[0]?.hierarchy_max_depth || 20) });
  const subtreeIds = subtree.map((entry) => entry.descendant_item_id); const delta = newRootDepth - Number(item.depth); const correlationId = mutationContext?.correlationId || workFlowId(); const queries = [
    sql`DELETE FROM work_flow.item_closure WHERE descendant_item_id = ANY(${subtreeIds}::uuid[]) AND NOT (ancestor_item_id = ANY(${subtreeIds}::uuid[]))`,
  ];
  if (parent) queries.push(sql`INSERT INTO work_flow.item_closure (organization_id, board_id, ancestor_item_id, descendant_item_id, depth) SELECT ancestor.organization_id, ancestor.board_id, ancestor.ancestor_item_id, descendant.descendant_item_id, ancestor.depth + descendant.depth + 1 FROM work_flow.item_closure ancestor CROSS JOIN work_flow.item_closure descendant WHERE ancestor.descendant_item_id = ${parent.id} AND descendant.ancestor_item_id = ${itemId}`);
  queries.push(
    sql`UPDATE work_flow.items SET depth = depth + ${delta}, group_id = ${destinationGroupId}, updated_at = NOW(), updated_by_principal_id = ${context.principalId}, revision = revision + 1 WHERE id = ANY(${subtreeIds}::uuid[])`,
    sql`UPDATE work_flow.items SET parent_item_id = ${parent?.id || null} WHERE id = ${itemId}`,
    sql`UPDATE work_flow.boards SET revision = revision + 1, updated_at = NOW() WHERE id = ${boardId}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, before_json, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'item.moved', 'item', ${itemId}, ${correlationId}, ${JSON.stringify({ parentItemId: item.parent_item_id, groupId: item.group_id, depth: item.depth })}::jsonb, ${JSON.stringify({ parentItemId: parent?.id || null, groupId: destinationGroupId, depth: newRootDepth, affectedItemIds: subtreeIds })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id, causation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'item', ${itemId}, ${Number(item.revision) + 1}, 'workflow.item.moved', ${JSON.stringify({ itemId, boardId, parentItemId: parent?.id || null, groupId: destinationGroupId, affectedItemIds: subtreeIds })}::jsonb, ${correlationId}, ${mutationContext?.causationId || null})`,
  );
  await sql.transaction(queries); return { itemId, parentItemId: parent?.id || null, groupId: destinationGroupId, depth: newRootDepth, affectedItemIds: subtreeIds, revision: String(Number(item.revision) + 1) };
}

export async function getWorkFlowItemHistory({ organizationId, principalId, boardId, itemId, limit = 100 } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ organizationId, principalId, boardId, permission: "item.read" });
  const sql = getWorkFlowSql();
  const itemRows = await sql`SELECT id FROM work_flow.items WHERE id = ${itemId} AND board_id = ${boardId} AND organization_id = ${organizationId} LIMIT 1`;
  if (!itemRows[0]) return null;
  const take = Math.max(1, Math.min(500, Number(limit) || 100));
  const [audits, cells] = await Promise.all([
    sql`SELECT id, action, actor_principal_id, before_json, after_json, correlation_id, created_at FROM work_flow.audit_events WHERE organization_id = ${organizationId} AND resource_type = 'item' AND resource_id = ${itemId} ORDER BY created_at DESC LIMIT ${take}`,
    sql`SELECT id, column_id, item_revision, value_kind, value_json, source_kind, actor_principal_id, correlation_id, created_at FROM work_flow.cell_value_history WHERE organization_id = ${organizationId} AND item_id = ${itemId} ORDER BY created_at DESC LIMIT ${take}`,
  ]);
  const participants = await sql`SELECT DISTINCT principal.id, principal.display_name
    FROM work_flow.principals principal
    WHERE principal.organization_id = ${organizationId} AND principal.id IN (
      SELECT actor_principal_id FROM work_flow.audit_events WHERE organization_id = ${organizationId} AND resource_type = 'item' AND resource_id = ${itemId}
      UNION SELECT actor_principal_id FROM work_flow.cell_value_history WHERE organization_id = ${organizationId} AND item_id = ${itemId}
      UNION SELECT update_record.author_principal_id FROM work_flow.updates update_record JOIN work_flow.threads thread ON thread.id = update_record.thread_id WHERE thread.organization_id = ${organizationId} AND thread.target_kind = 'item' AND thread.target_id = ${itemId}
    ) ORDER BY principal.display_name`;
  const names = new Map(participants.map((person) => [person.id, person.display_name]));
  return { participants: participants.map((person) => ({ id: person.id, label: person.display_name })), events: [...audits.map((row) => ({ ...row, actorName: names.get(row.actor_principal_id), kind: "item" })), ...cells.map((row) => ({ ...row, actorName: names.get(row.actor_principal_id), kind: "cell" }))].sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, take) };
}

export async function listWorkFlowViews({ organizationId, boardId, principalId } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ organizationId, principalId, boardId, permission: "view.read" });
  const sql = getWorkFlowSql();
  const rows = await sql`
    SELECT view_record.*, version.version_number, version.status AS version_status, version.query_json, version.presentation_json, version.definition_hash
    FROM work_flow.views view_record
    LEFT JOIN work_flow.view_versions version ON version.id = view_record.active_version_id
    LEFT JOIN LATERAL (SELECT identity.metadata_json->'viewOrder' AS ids FROM work_flow.migration_identity_map identity
      WHERE identity.organization_id=view_record.organization_id AND identity.destination_id=view_record.board_id::text
        AND identity.source_kind='board' AND identity.destination_kind='board' AND identity.source_system='monday' AND identity.state='active' LIMIT 1) layout ON true
    WHERE view_record.organization_id = ${organizationId} AND view_record.board_id = ${boardId} AND view_record.state = 'active'
      AND (layout.ids IS NULL OR layout.ids ? (version.presentation_json->>'sourceViewId'))
      AND (view_record.scope = 'shared' OR view_record.owner_principal_id = ${principalId})
    ORDER BY array_position(ARRAY(SELECT jsonb_array_elements_text(layout.ids)), version.presentation_json->>'sourceViewId') NULLS LAST, view_record.rank, view_record.id
  `;
  return rows.map((row) => ({ id: row.id, boardId: row.board_id, name: row.name, type: row.view_type, scope: row.scope, ownerPrincipalId: row.owner_principal_id, rank: row.rank, revision: String(row.revision), activeVersion: row.active_version_id ? { id: row.active_version_id, versionNumber: row.version_number, status: row.version_status, query: row.query_json, presentation: row.presentation_json, definitionHash: row.definition_hash } : null }));
}

export async function createWorkFlowView({ context, boardId, input, idempotencyKey } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "view.create" });
  const sql = getWorkFlowSql();
  const boardRows = await sql`SELECT id, active_schema_version_id FROM work_flow.boards WHERE id = ${boardId} AND organization_id = ${context.organizationId} AND state = 'active' LIMIT 1`;
  if (!boardRows[0]) throw Object.assign(new Error("Board not found."), { code: "NOT_FOUND", status: 404 });
  const columns = await sql`SELECT column_record.id FROM work_flow.columns column_record JOIN work_flow.column_versions version ON version.column_id = column_record.id AND version.schema_version_id = ${boardRows[0].active_schema_version_id} WHERE column_record.board_id = ${boardId}`;
  const validated = validateWorkFlowQuery(input?.query || { version: 1, where: null, sort: [] }, { columns });
  const name = requiredText(input?.name, "name", 200);
  const type = ["table", "kanban", "calendar", "timeline", "gantt", "chart", "workload", "files", "map", "form", "cards"].includes(input?.type) ? input.type : "table";
  const scope = input?.scope === "personal" ? "personal" : "shared";
  const presentation = input?.presentation && typeof input.presentation === "object" && !Array.isArray(input.presentation) ? input.presentation : {};
  const operation = `view.create:${boardId}`;
  const requestHash = hashJson({ name, type, scope, query: validated.query, presentation });
  if (idempotencyKey) {
    const existing = await sql`SELECT request_hash, status, response_json FROM work_flow.idempotency_records WHERE organization_id = ${context.organizationId} AND principal_id = ${context.principalId} AND operation = ${operation} AND idempotency_key = ${idempotencyKey} LIMIT 1`;
    if (existing[0]) {
      if (existing[0].request_hash !== requestHash) throw Object.assign(new Error("Idempotency key was already used with a different request."), { code: "IDEMPOTENCY_CONFLICT", status: 409 });
      if (existing[0].status === "completed") return { ...existing[0].response_json, replayed: true };
    }
  }
  const viewId = workFlowId();
  const versionId = workFlowId();
  const rank = workFlowRank(Date.now());
  const correlationId = workFlowId();
  const view = { id: viewId, boardId, name, type, scope, ownerPrincipalId: context.principalId, rank, revision: "1", activeVersion: { id: versionId, versionNumber: 1, status: "published", query: validated.query, presentation, definitionHash: validated.hash } };
  const queries = [];
  if (idempotencyKey) queries.push(sql`INSERT INTO work_flow.idempotency_records (organization_id, principal_id, operation, idempotency_key, request_hash) VALUES (${context.organizationId}, ${context.principalId}, ${operation}, ${idempotencyKey}, ${requestHash})`);
  queries.push(
    sql`INSERT INTO work_flow.views (id, organization_id, board_id, name, view_type, scope, owner_principal_id, rank) VALUES (${viewId}, ${context.organizationId}, ${boardId}, ${name}, ${type}, ${scope}, ${context.principalId}, ${rank})`,
    sql`INSERT INTO work_flow.view_versions (id, organization_id, view_id, version_number, status, query_json, presentation_json, definition_hash, created_by_principal_id, published_at) VALUES (${versionId}, ${context.organizationId}, ${viewId}, 1, 'published', ${JSON.stringify(validated.query)}::jsonb, ${JSON.stringify(presentation)}::jsonb, ${validated.hash}, ${context.principalId}, NOW())`,
    sql`UPDATE work_flow.views SET active_version_id = ${versionId} WHERE id = ${viewId}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'view.created', 'view', ${viewId}, ${correlationId}, ${JSON.stringify({ boardId, name, type, scope, definitionHash: validated.hash })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'view', ${viewId}, 1, 'workflow.view.created', ${JSON.stringify({ viewId, boardId, versionId })}::jsonb, ${correlationId})`,
  );
  const result = { view };
  if (idempotencyKey) queries.push(sql`UPDATE work_flow.idempotency_records SET status = 'completed', response_json = ${JSON.stringify(result)}::jsonb, updated_at = NOW() WHERE organization_id = ${context.organizationId} AND principal_id = ${context.principalId} AND operation = ${operation} AND idempotency_key = ${idempotencyKey}`);
  await sql.transaction(queries);
  return result;
}

export async function updateWorkFlowView({ context, boardId, viewId, input, expectedRevision } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "view.read" });
  const sql = getWorkFlowSql();
  const rows = await sql`
    SELECT view_record.*, version.query_json, version.presentation_json
    FROM work_flow.views view_record
    LEFT JOIN work_flow.view_versions version ON version.id = view_record.active_version_id
    WHERE view_record.id = ${viewId} AND view_record.board_id = ${boardId} AND view_record.organization_id = ${context.organizationId}
    LIMIT 1
  `;
  const current = rows[0];
  if (!current) throw Object.assign(new Error("View not found."), { code: "NOT_FOUND", status: 404 });
  if (current.scope === "personal" && current.owner_principal_id !== context.principalId) throw Object.assign(new Error("View not found."), { code: "NOT_FOUND", status: 404 });
  try { await assertWorkFlowBoardPermission({ ...context, boardId, permission: "view.update" }); }
  catch (error) {
    if (error.code !== "ACCESS_DENIED" || current.owner_principal_id !== context.principalId) throw error;
    // Editors can maintain views they created without receiving control over others' views.
    await assertWorkFlowBoardPermission({ ...context, boardId, permission: "view.create" });
    const denied = await sql`SELECT 1 FROM work_flow.grants grant_record JOIN work_flow.role_permissions permission ON permission.role_id = grant_record.role_id WHERE grant_record.organization_id = ${context.organizationId} AND grant_record.principal_id = ${context.principalId} AND grant_record.resource_type = 'board' AND grant_record.resource_id = ${boardId} AND permission.permission = 'view.update' AND permission.effect = 'deny' AND (grant_record.expires_at IS NULL OR grant_record.expires_at > NOW()) LIMIT 1`;
    if (denied.length) throw error;
  }
  if (String(current.revision) !== String(expectedRevision)) throw Object.assign(new Error("The view changed after it was opened."), { code: "REVISION_CONFLICT", status: 409, details: { expectedRevision: String(expectedRevision), currentRevision: String(current.revision) } });
  const name = input?.name === undefined ? current.name : requiredText(input.name, "name", 200);
  const scope = input?.scope === undefined ? current.scope : input.scope;
  const state = input?.state === undefined ? current.state : input.state;
  const presentation = input?.presentation === undefined ? (current.presentation_json || {}) : input.presentation;
  const query = input?.query === undefined ? (current.query_json || { version: 1, where: null, sort: [] }) : input.query;
  const columns = await sql`SELECT column_record.id FROM work_flow.columns column_record JOIN work_flow.column_versions version ON version.column_id = column_record.id AND version.schema_version_id = (SELECT active_schema_version_id FROM work_flow.boards WHERE id = ${boardId}) WHERE column_record.board_id = ${boardId}`;
  const validated = validateWorkFlowQuery(query, { columns });
  const versionNumber = Number((await sql`SELECT COALESCE(MAX(version_number), 0)::integer AS maximum FROM work_flow.view_versions WHERE view_id = ${viewId}`)[0]?.maximum || 0) + 1;
  const versionId = workFlowId();
  const nextRevision = Number(current.revision) + 1;
  const correlationId = workFlowId();
  await sql.transaction([
    sql`UPDATE work_flow.view_versions SET status = 'retired' WHERE view_id = ${viewId} AND status = 'published'`,
    sql`INSERT INTO work_flow.view_versions (id, organization_id, view_id, version_number, status, query_json, presentation_json, definition_hash, created_by_principal_id, published_at) VALUES (${versionId}, ${context.organizationId}, ${viewId}, ${versionNumber}, 'published', ${JSON.stringify(validated.query)}::jsonb, ${JSON.stringify(presentation)}::jsonb, ${validated.hash}, ${context.principalId}, NOW())`,
    sql`UPDATE work_flow.views SET name = ${name}, scope = ${scope}, state = ${state}, active_version_id = ${versionId}, revision = revision + 1, updated_at = NOW() WHERE id = ${viewId}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, before_json, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'view.updated', 'view', ${viewId}, ${correlationId}, ${JSON.stringify({ name: current.name, scope: current.scope, state: current.state })}::jsonb, ${JSON.stringify({ name, scope, state, versionId })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'view', ${viewId}, ${nextRevision}, 'workflow.view.updated', ${JSON.stringify({ viewId, boardId, versionId, state })}::jsonb, ${correlationId})`,
  ]);
  return { view: { id: viewId, boardId, name, type: current.view_type, scope, ownerPrincipalId: current.owner_principal_id, rank: current.rank, state, revision: String(nextRevision), activeVersion: { id: versionId, versionNumber, status: "published", query: validated.query, presentation, definitionHash: validated.hash } } };
}
