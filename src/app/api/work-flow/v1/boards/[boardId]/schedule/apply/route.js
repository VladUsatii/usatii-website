import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { applyWorkFlowBoardSchedule } from "@/lib/workflow-platform/schedule-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({
  timelineColumnId: z.string().uuid(), changedItemId: z.string().uuid(),
  proposedStart: z.iso.date(), proposedEnd: z.iso.date(), fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  policy: z.object({ workingDays: z.array(z.number().int().min(0).max(6)).optional(), holidays: z.array(z.iso.date()).optional() }).optional(),
}).refine((value) => value.proposedEnd >= value.proposedStart, { message: "The end date cannot be before the start date.", path: ["proposedEnd"] });

async function postHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const { boardId } = await params;
    const result = await applyWorkFlowBoardSchedule({ context, boardId, input: schema.parse(await request.json()) });
    return workFlowSuccess(result, { correlationId, revision: result.schedule.revision });
  } catch (error) {
    if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The schedule application is invalid."), { code: "VALIDATION_FAILED", status: 400, fieldErrors: error.issues.map((issue) => ({ field: issue.path.join("."), code: issue.code, message: issue.message })) }), correlationId);
    return workFlowError(error, correlationId);
  }
}

export const POST = withPageAcl("/api/work-flow/v1/boards/:boardId/schedule/apply", "POST", postHandler);
