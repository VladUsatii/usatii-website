import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { enqueueWorkFlowAutomation, executeQueuedWorkFlowAutomation } from "@/lib/workflow-platform/definition-store";
import { requireIdempotencyKey, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ input: z.record(z.string(), z.unknown()).optional() });
async function postHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { automationId } = await params; const payload = schema.parse(await request.json().catch(() => ({}))); const queued = await enqueueWorkFlowAutomation({ context, automationId, input: payload.input || {}, idempotencyKey: requireIdempotencyKey(request) }); const result = queued.execution.status === "queued" ? await executeQueuedWorkFlowAutomation({ context, executionId: queued.execution.id, capabilities: await getStaffDashboardCapabilities(session.user) }) : queued; return workFlowSuccess(result, { status: result.execution.status === "queued" ? 202 : 200, correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The automation input is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const POST = withPageAcl("/api/work-flow/v1/automations/:automationId/execute", "POST", postHandler);
