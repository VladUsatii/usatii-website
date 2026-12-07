import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { listWorkFlowNavigation } from "@/lib/workflow-platform/workspace-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

async function handler() {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    return workFlowSuccess(await listWorkFlowNavigation({ context }), { correlationId });
  } catch (error) { return workFlowError(error, correlationId); }
}
export const GET = withPageAcl("/api/work-flow/v1/navigation", "GET", handler);
