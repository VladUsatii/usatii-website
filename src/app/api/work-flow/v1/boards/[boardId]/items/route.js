import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { createWorkFlowItem, ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { parseIfMatch, requireIdempotencyKey, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const itemSchema = z.object({
  name: z.string().trim().min(1).max(500),
  groupId: z.string().uuid().optional(),
  parentItemId: z.string().uuid().optional(),
  values: z.record(z.string(), z.unknown()).optional(),
});

async function postHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const idempotencyKey = requireIdempotencyKey(request);
    const expectedBoardRevision = parseIfMatch(request);
    const payload = itemSchema.parse(await request.json());
    const context = await ensureWorkFlowTenant({ user: session.user });
    const { boardId } = await params;
    const result = await createWorkFlowItem({ context, boardId, input: payload, expectedBoardRevision, idempotencyKey, domainActor: { user: session.user, capabilities: await getStaffDashboardCapabilities(session.user) } });
    return workFlowSuccess(result, { status: result.replayed ? 200 : 201, correlationId, revision: result.boardRevision });
  } catch (error) {
    if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The item is invalid."), { code: "VALIDATION_FAILED", status: 400, fieldErrors: error.issues.map((issue) => ({ field: issue.path.join("."), code: issue.code, message: issue.message })) }), correlationId);
    return workFlowError(error, correlationId);
  }
}

export const POST = withPageAcl("/api/work-flow/v1/boards/:boardId/items", "POST", postHandler);
