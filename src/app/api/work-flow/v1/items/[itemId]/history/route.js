import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant, getWorkFlowItemHistory } from "@/lib/workflow-platform/store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

async function getHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const { itemId } = await params;
    const boardId = request.nextUrl.searchParams.get("boardId");
    if (!boardId) throw Object.assign(new Error("boardId is required."), { code: "VALIDATION_FAILED", status: 400 });
    const result = await getWorkFlowItemHistory({ organizationId: context.organizationId, principalId: context.principalId, boardId, itemId, limit: request.nextUrl.searchParams.get("limit") });
    if (!result) throw Object.assign(new Error("Item not found."), { code: "NOT_FOUND", status: 404 });
    return workFlowSuccess(result, { correlationId });
  } catch (error) { return workFlowError(error, correlationId); }
}

export const GET = withPageAcl("/api/work-flow/v1/items/:itemId/history", "GET", getHandler);
