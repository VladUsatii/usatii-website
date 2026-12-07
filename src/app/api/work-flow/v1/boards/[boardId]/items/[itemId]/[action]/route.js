import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant, transitionWorkFlowItem } from "@/lib/workflow-platform/store";
import { parseIfMatch, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const bodySchema = z.object({ cascade: z.boolean().optional() });

async function postHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const { boardId, itemId, action } = await params;
    const input = bodySchema.parse(await request.json().catch(() => ({})));
    const result = await transitionWorkFlowItem({ context, boardId, itemId, action, expectedRevision: parseIfMatch(request, { required: true }), cascade: input.cascade !== false });
    return workFlowSuccess(result, { correlationId, revision: result.revision });
  } catch (error) {
    if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The lifecycle request is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId);
    return workFlowError(error, correlationId);
  }
}

export const POST = withPageAcl("/api/work-flow/v1/boards/:boardId/items/:itemId/:action", "POST", postHandler);
