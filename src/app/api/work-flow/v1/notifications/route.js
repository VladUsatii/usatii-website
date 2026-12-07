import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { listWorkFlowNotifications } from "@/lib/workflow-platform/notification-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

async function getHandler(request) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const query = request.nextUrl.searchParams;
    return workFlowSuccess(await listWorkFlowNotifications({context, unreadOnly:query.get("unread")==="1",limit:query.get("limit")}), {correlationId});
  } catch (error) { return workFlowError(error, correlationId); }
}

export const GET = withPageAcl("/api/work-flow/v1/notifications", "GET", getHandler);