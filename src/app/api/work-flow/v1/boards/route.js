import { fileDestinations } from "@/lib/files/store";
import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { createWorkFlowBoard, ensureWorkFlowTenant, listWorkFlowBoards } from "@/lib/workflow-platform/store";
import { requireIdempotencyKey, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const columnSchema = z.object({
  label: z.string().trim().min(1).max(120),
  type: z.string().trim().min(1).max(80),
  required: z.boolean().optional(),
  readOnly: z.boolean().optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
  validation: z.record(z.string(), z.unknown()).optional(),
  defaultValue: z.unknown().optional(),
});

const boardSchema = z.object({
  name: z.string().trim().min(1).max(300),
  description: z.string().max(5000).optional(),
  boardKind: z.enum(["native", "domain_backed", "mixed"]).optional(),
  primaryDomainType: z.string().trim().max(100).nullable().optional(),
  visibility: z.enum(["private", "workspace", "organization"]).optional(),
  hierarchyMaxDepth: z.number().int().min(1).max(100).optional(),
  workspaceId: z.string().uuid().optional(),
  folderId: z.string().uuid().nullable().optional(),
  initialGroup: z.object({ title: z.string().trim().min(1).max(200), color: z.string().max(20).optional() }).optional(),
  columns: z.array(columnSchema).min(1).max(200).optional(),
});

async function getHandler(request) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const query=request.nextUrl.searchParams.get("q")?.trim().slice(0,180);
    if(query) {
      const {destinations}=await fileDestinations(session.user,{target:"workflow",query,readOnly:true});
      return workFlowSuccess({items:destinations.slice(0,8)}, {correlationId});
    }
    const result = await listWorkFlowBoards({ ...context, cursor: request.nextUrl.searchParams.get("cursor") || "", limit: request.nextUrl.searchParams.get("limit") || 50 });
    return workFlowSuccess({ boards: result.boards }, { correlationId, pageInfo: result.pageInfo });
  } catch (error) {
    return workFlowError(error, correlationId);
  }
}

async function postHandler(request) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const idempotencyKey = requireIdempotencyKey(request);
    const payload = boardSchema.parse(await request.json());
    const context = await ensureWorkFlowTenant({ user: session.user });
    const result = await createWorkFlowBoard({ context, input: payload, idempotencyKey });
    return workFlowSuccess(result, { status: result.replayed ? 200 : 201, correlationId, revision: result.board.revision, schemaVersion: result.schemaVersion.id });
  } catch (error) {
    if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The board definition is invalid."), { code: "VALIDATION_FAILED", status: 400, fieldErrors: error.issues.map((issue) => ({ field: issue.path.join("."), code: issue.code, message: issue.message })) }), correlationId);
    return workFlowError(error, correlationId);
  }
}

export const GET = withPageAcl("/api/work-flow/v1/boards", "GET", getHandler);
export const POST = withPageAcl("/api/work-flow/v1/boards", "POST", postHandler);
