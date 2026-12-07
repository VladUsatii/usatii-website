import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { ensureWorkFlowTenant, updateWorkFlowItem } from "@/lib/workflow-platform/store";
import { parseIfMatch, requireIdempotencyKey, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const updateSchema = z.object({
  name: z.string().trim().min(1).max(500).optional(),
  groupId: z.string().uuid().optional(),
  values: z.record(z.string(), z.unknown()).optional(),
}).refine((value) => value.name !== undefined || value.groupId !== undefined || value.values !== undefined, { message: "At least one change is required." });

async function patchHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const user = currentDashboardAcl()?.user;
    if (!user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const expectedRevision = parseIfMatch(request, { required: true });
    const idempotencyKey = requireIdempotencyKey(request);
    const payload = updateSchema.parse(await request.json());
    const context = await ensureWorkFlowTenant({ user });
    const { boardId, itemId } = await params;
    const result = await updateWorkFlowItem({ context, boardId, itemId, input: payload, expectedRevision, idempotencyKey, domainActor: { user, capabilities: await getStaffDashboardCapabilities(user) } });
    return workFlowSuccess(result, { correlationId, revision: result.item.revision });
  } catch (error) {
    if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The item update is invalid."), { code: "VALIDATION_FAILED", status: 400, fieldErrors: error.issues.map((issue) => ({ field: issue.path.join("."), code: issue.code, message: issue.message })) }), correlationId);
    return workFlowError(error, correlationId);
  }
}

export const PATCH = withPageAcl("/api/work-flow/v1/boards/:boardId/items/:itemId", "PATCH", patchHandler);
