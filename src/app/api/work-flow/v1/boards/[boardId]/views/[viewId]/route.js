import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant, updateWorkFlowView } from "@/lib/workflow-platform/store";
import { parseIfMatch, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  scope: z.enum(["shared", "personal"]).optional(),
  state: z.enum(["active", "archived", "trashed"]).optional(),
  query: z.record(z.string(), z.unknown()).optional(),
  presentation: z.record(z.string(), z.unknown()).optional(),
});

async function patchHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const { boardId, viewId } = await params;
    const result = await updateWorkFlowView({ context, boardId, viewId, input: schema.parse(await request.json()), expectedRevision: parseIfMatch(request, { required: true }) });
    return workFlowSuccess(result, { correlationId, revision: result.view.revision, schemaVersion: result.view.activeVersion.id });
  } catch (error) {
    if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The view update is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId);
    return workFlowError(error, correlationId);
  }
}

export const PATCH = withPageAcl("/api/work-flow/v1/boards/:boardId/views/:viewId", "PATCH", patchHandler);
