import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { duplicateWorkFlowWorkspace } from "@/lib/workflow-platform/workspace-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ name: z.string().trim().min(1).max(300).optional(), includeItems: z.boolean().optional(), includeViews: z.boolean().optional(), includeForms: z.boolean().optional(), includeAutomations: z.boolean().optional() });
async function handler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const { workspaceId } = await params;
    const result = await duplicateWorkFlowWorkspace({ context, workspaceId, input: schema.parse(await request.json()), domainActor: { user: session.user, capabilities: await getStaffDashboardCapabilities(session.user) } });
    return workFlowSuccess(result, { status: 201, correlationId });
  } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The request contains invalid values."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); }
}
export const POST = withPageAcl("/api/work-flow/v1/workspaces/:workspaceId/duplicate", "POST", handler);
