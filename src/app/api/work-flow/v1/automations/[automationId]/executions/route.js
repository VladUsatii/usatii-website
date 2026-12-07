import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { listWorkFlowAutomationExecutions } from "@/lib/workflow-platform/definition-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";

async function getHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const { automationId } = await params;
    const limit = new URL(request.url).searchParams.get("limit") || "50";
    return workFlowSuccess(await listWorkFlowAutomationExecutions({ context, automationId, limit }), { correlationId });
  } catch (error) { return workFlowError(error, correlationId); }
}

export const GET = withPageAcl("/api/work-flow/v1/automations/:automationId/executions", "GET", getHandler);
