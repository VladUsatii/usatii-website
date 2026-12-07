import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";
import { listWorkFlowMyWork } from "@/lib/workflow-platform/my-work-store";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";

async function getHandler(request) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const requestedState = request.nextUrl.searchParams.get("state") || "open";
    const state = ["open", "completed", "all"].includes(requestedState) ? requestedState : "open";
    return workFlowSuccess(await listWorkFlowMyWork({ context, state, limit: request.nextUrl.searchParams.get("limit") }), { correlationId });
  } catch (error) { return workFlowError(error, correlationId); }
}

export const GET = withPageAcl("/api/work-flow/v1/my-work", "GET", getHandler);
