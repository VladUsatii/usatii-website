import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { listWorkFlowSubscribers, manageWorkFlowSubscriber } from "@/lib/workflow-platform/subscription-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const inputSchema = z.object({ principalId: z.string().uuid(), level: z.enum(["none", "mentions", "participating", "all"]) });
async function context() {
  const session = await getActiveStaffSession();
  if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
  return ensureWorkFlowTenant({ user: session.user });
}
async function getHandler(_request, { params }) {
  const correlationId = crypto.randomUUID();
  try { const ctx = await context(); const { itemId } = await params; return workFlowSuccess(await listWorkFlowSubscribers({ context: ctx, itemId }), { correlationId }); }
  catch (error) { return workFlowError(error, correlationId); }
}
async function putHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try { const ctx = await context(); const { itemId } = await params; const input = inputSchema.parse(await request.json()); return workFlowSuccess(await manageWorkFlowSubscriber({ context: ctx, itemId, ...input }), { correlationId }); }
  catch (error) { return workFlowError(error instanceof z.ZodError ? Object.assign(new Error("Choose a team member and notification level."), { status: 400, code: "VALIDATION_FAILED" }) : error, correlationId); }
}
export const GET = withPageAcl("/api/work-flow/v1/items/:itemId/subscribers", "GET", getHandler);
export const PUT = withPageAcl("/api/work-flow/v1/items/:itemId/subscribers", "PUT", putHandler);
