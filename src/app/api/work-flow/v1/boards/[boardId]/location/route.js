import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { moveWorkFlowBoardToFolder } from "@/lib/workflow-platform/workspace-store";
import { parseIfMatch, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ workspaceId: z.string().uuid(), folderId: z.string().uuid().nullable().optional() });
async function handler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const { boardId } = await params;
    const { workspaceId, folderId } = schema.parse(await request.json());
    const board = await moveWorkFlowBoardToFolder({ context, boardId, workspaceId, folderId, expectedRevision: parseIfMatch(request, { required: true }) });
    return workFlowSuccess({ board }, { correlationId, revision: board.revision });
  } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The request contains invalid values."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); }
}
export const PATCH = withPageAcl("/api/work-flow/v1/boards/:boardId/location", "PATCH", handler);
