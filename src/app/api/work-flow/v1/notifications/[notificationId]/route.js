import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { updateWorkFlowNotification } from "@/lib/workflow-platform/notification-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ action: z.enum(["read", "unread", "dismiss", "snooze"]), snoozedUntil: z.string().datetime().optional() }).superRefine((value, context) => { if (value.action === "snooze" && !value.snoozedUntil) context.addIssue({ code: "custom", path: ["snoozedUntil"], message: "A snooze time is required." }); });
async function patchHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const { notificationId } = await params;
    const input = schema.parse(await request.json());
    return workFlowSuccess(await updateWorkFlowNotification({ context, notificationId, action: input.action, snoozedUntil: input.snoozedUntil || null }), { correlationId });
  } catch (error) {
    if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The notification action is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId);
    return workFlowError(error, correlationId);
  }
}

export const PATCH = withPageAcl("/api/work-flow/v1/notifications/:notificationId", "PATCH", patchHandler);
