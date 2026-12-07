import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { composeWorkFlowAutomationWithAi } from "@/lib/workflow-platform/automation-ai";
import { listWorkFlowSmsInboxes } from "@/lib/workflow-platform/automation-delivery";
import { validateWorkFlowAutomation } from "@/lib/workflow-platform/automation";
import { ensureWorkFlowTenant, getWorkFlowBoard } from "@/lib/workflow-platform/store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ prompt: z.string().trim().min(3).max(4000) });

async function postHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const { boardId } = await params;
    const input = schema.parse(await request.json());
    const [board, smsInboxes] = await Promise.all([getWorkFlowBoard({ organizationId: context.organizationId, principalId: context.principalId, boardId, includeItems: false }), listWorkFlowSmsInboxes()]);
    const composed = await composeWorkFlowAutomationWithAi({ prompt: input.prompt, board, smsInboxes, userId: session.user.id });
    const validated = validateWorkFlowAutomation(composed.draft, { allowedColumnIds: board.columns.map((column) => column.id), allowedConnectionIds: [] });
    return workFlowSuccess({ ...composed, draft: { name: composed.draft.name, enabled: true, ...validated.definition } }, { correlationId });
  } catch (error) {
    if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("Describe the automation you want to build."), { code: "VALIDATION_FAILED", status: 400 }), correlationId);
    return workFlowError(error, correlationId);
  }
}

export const POST = withPageAcl("/api/work-flow/v1/boards/:boardId/automations/compose", "POST", postHandler);
