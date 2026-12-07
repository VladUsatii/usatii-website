import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { createWorkFlowAutomation, listWorkFlowAutomations } from "@/lib/workflow-platform/definition-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";
import { listWorkFlowSmsInboxes } from "@/lib/workflow-platform/automation-delivery";

const schema = z.object({ name: z.string().trim().min(1).max(300), enabled: z.boolean().optional(), trigger: z.record(z.string(), z.unknown()), condition: z.record(z.string(), z.unknown()).nullable().optional(), steps: z.array(z.record(z.string(), z.unknown())).min(1).max(100), limits: z.record(z.string(), z.unknown()).optional() });
async function ctx() { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); return ensureWorkFlowTenant({ user: session.user }); }
async function getHandler(_request, { params }) { const correlationId = crypto.randomUUID(); try { const context = await ctx(); const { boardId } = await params; const [automations, smsInboxes] = await Promise.all([listWorkFlowAutomations({ context, boardId }), listWorkFlowSmsInboxes()]); return workFlowSuccess({ automations, deliveryOptions: { smsInboxes, emailConfigured: Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL) } }, { correlationId }); } catch (error) { return workFlowError(error, correlationId); } }
async function postHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const context = await ctx(); const { boardId } = await params; return workFlowSuccess(await createWorkFlowAutomation({ context, boardId, input: schema.parse(await request.json()) }), { status: 201, correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The automation definition is invalid."), { code: "VALIDATION_FAILED", status: 400, fieldErrors: error.issues.map((issue) => ({ field: issue.path.join("."), code: issue.code, message: issue.message })) }), correlationId); return workFlowError(error, correlationId); } }
export const GET = withPageAcl("/api/work-flow/v1/boards/:boardId/automations", "GET", getHandler);
export const POST = withPageAcl("/api/work-flow/v1/boards/:boardId/automations", "POST", postHandler);
