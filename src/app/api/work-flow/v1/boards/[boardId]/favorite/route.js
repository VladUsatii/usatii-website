import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant, setWorkFlowBoardFavorite } from "@/lib/workflow-platform/store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ favorite: z.boolean() });

async function patchHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const { boardId } = await params;
    const input = schema.parse(await request.json());
    const context = await ensureWorkFlowTenant({ user: session.user });
    return workFlowSuccess(await setWorkFlowBoardFavorite({ context, boardId, favorite: input.favorite }), { correlationId });
  } catch (error) {
    if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("Favorite state must be true or false."), { code: "VALIDATION_FAILED", status: 400 }), correlationId);
    return workFlowError(error, correlationId);
  }
}

export const PATCH = withPageAcl("/api/work-flow/v1/boards/[boardId]/favorite", "PATCH", patchHandler);
