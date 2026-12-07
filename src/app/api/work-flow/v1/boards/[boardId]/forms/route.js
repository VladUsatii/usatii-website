import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { createWorkFlowForm, listWorkFlowForms } from "@/lib/workflow-platform/definition-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ name: z.string().trim().min(1).max(300), slug: z.string().max(100).optional(), fields: z.array(z.record(z.string(), z.unknown())).min(1).max(250), destination: z.record(z.string(), z.unknown()).optional(), presentation: z.record(z.string(), z.unknown()).optional(), settings: z.record(z.string(), z.unknown()).optional(), opensAt: z.iso.datetime().nullable().optional(), closesAt: z.iso.datetime().nullable().optional(), responseLimit: z.number().int().positive().nullable().optional() });
async function ctx() { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); return ensureWorkFlowTenant({ user: session.user }); }
async function getHandler(_request, { params }) { const correlationId = crypto.randomUUID(); try { const context = await ctx(); const { boardId } = await params; return workFlowSuccess({ forms: await listWorkFlowForms({ context, boardId }) }, { correlationId }); } catch (error) { return workFlowError(error, correlationId); } }
async function postHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const context = await ctx(); const { boardId } = await params; return workFlowSuccess(await createWorkFlowForm({ context, boardId, input: schema.parse(await request.json()) }), { status: 201, correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The form definition is invalid."), { code: "VALIDATION_FAILED", status: 400, fieldErrors: error.issues.map((issue) => ({ field: issue.path.join("."), code: issue.code, message: issue.message })) }), correlationId); return workFlowError(error, correlationId); } }
export const GET = withPageAcl("/api/work-flow/v1/boards/:boardId/forms", "GET", getHandler);
export const POST = withPageAcl("/api/work-flow/v1/boards/:boardId/forms", "POST", postHandler);
