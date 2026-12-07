import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant, getEffectiveWorkFlowBoardPermissions, getWorkFlowBoard, updateWorkFlowBoardConfiguration } from "@/lib/workflow-platform/store";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { hydrateWorkFlowBoardDomainProjections } from "@/lib/workflow-platform/domain-projection";
import { hydrateWorkFlowFormulaValues } from "@/lib/workflow-platform/formula-store";
import { hydrateWorkFlowComputedRelations } from "@/lib/workflow-platform/computed-relation-store";
import { listWorkFlowBoardDependencies, listWorkFlowBoardRelations } from "@/lib/workflow-platform/relation-store";
import { parseIfMatch, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";
import { z } from "zod";

const patchSchema = z.object({ name: z.string().trim().min(1).max(300).optional(), description: z.string().max(5000).optional(), visibility: z.enum(["private", "workspace", "organization"]).optional(), hierarchyMaxDepth: z.number().int().min(1).max(100).optional() }).refine((value) => Object.keys(value).length > 0, "At least one setting is required.");

async function getHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  const startedAt = performance.now();
  const timings = [];
  const mark = (name) => { const now = performance.now(); timings.push(`${name};dur=${Math.max(0, Math.round(now - (mark.lastAt || startedAt)))}`); mark.lastAt = now; };
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    mark("tenant");
    const { boardId } = await params;
    const search = request.nextUrl.searchParams.get("search") || "";
    const requestedParentItemId = request.nextUrl.searchParams.get("parentItemId");
    const requestedItemId = request.nextUrl.searchParams.get("itemId");
    const itemId = requestedItemId === null ? undefined : z.string().uuid().parse(requestedItemId);
    const parentItemId = requestedParentItemId === null ? undefined : z.string().uuid().parse(requestedParentItemId);
    const [result, capabilities, permissions] = await Promise.all([
      getWorkFlowBoard({ organizationId: context.organizationId, principalId: context.principalId, boardId, includeItems: true, limit: request.nextUrl.searchParams.get("limit") || 100, offset: request.nextUrl.searchParams.get("offset") || 0, search, topLevelOnly: !search && requestedParentItemId === null && itemId === undefined, ...(parentItemId === undefined ? {} : { parentItemId }), ...(itemId === undefined ? {} : { itemId }) }),
      getStaffDashboardCapabilities(session.user),
      getEffectiveWorkFlowBoardPermissions({ organizationId: context.organizationId, principalId: context.principalId, boardId }),
    ]);
    mark("board");
    mark("capabilities");
    if (!result) throw Object.assign(new Error("Board not found."), { code: "NOT_FOUND", status: 404 });
    const itemIds = (result.items || []).map((item) => item.id);
    const linksPromise = Promise.allSettled([
      listWorkFlowBoardRelations({ context, boardId, sourceItemIds: itemIds }),
      listWorkFlowBoardDependencies({ context, boardId, itemIds }),
    ]);
    const projected = await hydrateWorkFlowBoardDomainProjections({ context, boardData: result, user: session.user, capabilities });
    mark("projection");
    const [relations, dependencies] = await linksPromise;
    if (relations.status === "rejected") throw relations.reason;
    if (dependencies.status === "rejected") throw dependencies.reason;
    const computed = await hydrateWorkFlowComputedRelations({ context, boardData: projected, relations: relations.value });
    mark("computed");
    const hydrated = await hydrateWorkFlowFormulaValues({ context, boardData: computed });
    hydrated.currentPrincipalId = context.principalId;
    hydrated.permissions = permissions;
    hydrated.relations = relations.value;
    hydrated.dependencies = dependencies.value;
    mark("formula");
    mark("links");
    const response = workFlowSuccess(hydrated, { correlationId, revision: hydrated.board.revision, schemaVersion: hydrated.board.activeSchemaVersionId });
    response.headers.set("Server-Timing", timings.join(", "));
    return response;
  } catch (error) {
    return workFlowError(error, correlationId);
  }
}

export const GET = withPageAcl("/api/work-flow/v1/boards/:boardId", "GET", getHandler);

async function patchHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user }); const { boardId } = await params;
    const result = await updateWorkFlowBoardConfiguration({ context, boardId, input: patchSchema.parse(await request.json()), expectedRevision: parseIfMatch(request, { required: true }) });
    return workFlowSuccess(result, { correlationId, revision: result.board.revision, schemaVersion: result.board.activeSchemaVersionId });
  } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The board settings are invalid."), { code: "VALIDATION_FAILED", status: 400, fieldErrors: error.issues.map((issue) => ({ field: issue.path.join("."), code: issue.code, message: issue.message })) }), correlationId); return workFlowError(error, correlationId); }
}

export const PATCH = withPageAcl("/api/work-flow/v1/boards/:boardId", "PATCH", patchHandler);
