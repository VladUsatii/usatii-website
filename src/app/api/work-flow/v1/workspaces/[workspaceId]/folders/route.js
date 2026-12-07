import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { createWorkFlowFolder } from "@/lib/workflow-platform/workspace-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ name: z.string().trim().min(1).max(300), parentFolderId: z.string().uuid().nullable().optional() });
async function handler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const { workspaceId } = await params;
    const folder = await createWorkFlowFolder({ context, workspaceId, input: schema.parse(await request.json()) });
    return workFlowSuccess({ folder }, { status: 201, correlationId });
  } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The request contains invalid values."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); }
}
export const POST = withPageAcl("/api/work-flow/v1/workspaces/:workspaceId/folders", "POST", handler);
