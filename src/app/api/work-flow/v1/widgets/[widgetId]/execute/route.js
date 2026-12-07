import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { executeWorkFlowWidget } from "@/lib/workflow-platform/dashboard-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

async function postHandler(_request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { widgetId } = await params; return workFlowSuccess(await executeWorkFlowWidget({ context, widgetId, user: session.user, capabilities: await getStaffDashboardCapabilities(session.user) }), { correlationId }); } catch (error) { return workFlowError(error, correlationId); } }
export const POST = withPageAcl("/api/work-flow/v1/widgets/:widgetId/execute", "POST", postHandler);
