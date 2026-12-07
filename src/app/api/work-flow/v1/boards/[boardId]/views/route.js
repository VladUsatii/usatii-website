import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { createWorkFlowView, ensureWorkFlowTenant, listWorkFlowViews } from "@/lib/workflow-platform/store";
import { requireIdempotencyKey, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const viewSchema = z.object({ name: z.string().trim().min(1).max(200), type: z.enum(["table", "kanban", "calendar", "timeline", "gantt", "chart", "workload", "files", "map", "form", "cards"]), scope: z.enum(["shared", "personal"]).optional(), query: z.record(z.string(), z.unknown()).optional(), presentation: z.record(z.string(), z.unknown()).optional() });

async function contextForRequest() {
  const session = await getActiveStaffSession();
  if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
  return ensureWorkFlowTenant({ user: session.user });
}

async function getHandler(_request, { params }) {
  const correlationId = crypto.randomUUID();
  try { const context = await contextForRequest(); const { boardId } = await params; return workFlowSuccess({ views: await listWorkFlowViews({ ...context, boardId }) }, { correlationId }); }
  catch (error) { return workFlowError(error, correlationId); }
}

async function postHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try { const context = await contextForRequest(); const { boardId } = await params; const input = viewSchema.parse(await request.json()); const result = await createWorkFlowView({ context, boardId, input, idempotencyKey: requireIdempotencyKey(request) }); return workFlowSuccess(result, { status: result.replayed ? 200 : 201, correlationId, revision: result.view.revision, schemaVersion: result.view.activeVersion.id }); }
  catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The view definition is invalid."), { code: "VALIDATION_FAILED", status: 400, fieldErrors: error.issues.map((issue) => ({ field: issue.path.join("."), code: issue.code, message: issue.message })) }), correlationId); return workFlowError(error, correlationId); }
}

export const GET = withPageAcl("/api/work-flow/v1/boards/:boardId/views", "GET", getHandler);
export const POST = withPageAcl("/api/work-flow/v1/boards/:boardId/views", "POST", postHandler);
