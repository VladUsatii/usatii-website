import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { createWorkFlowThread, listWorkFlowThreads } from "@/lib/workflow-platform/collaboration-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const createSchema = z.object({ title: z.string().max(300).optional(), bodyText: z.string().trim().min(1).max(50000), body: z.record(z.string(), z.unknown()).optional(), mentionPrincipalIds: z.array(z.string().uuid()).max(100).optional() });
async function requestContext() { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); return ensureWorkFlowTenant({ user: session.user }); }
async function getHandler(_request, { params }) { const correlationId = crypto.randomUUID(); try { const context = await requestContext(); const { targetKind, targetId } = await params; return workFlowSuccess(await listWorkFlowThreads({ context, targetKind, targetId }), { correlationId }); } catch (error) { return workFlowError(error, correlationId); } }
async function postHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const context = await requestContext(); const { targetKind, targetId } = await params; if (!["board", "item"].includes(targetKind)) throw Object.assign(new Error("Unsupported collaboration target."), { code: "VALIDATION_FAILED", status: 400 }); const input = createSchema.parse(await request.json()); return workFlowSuccess(await createWorkFlowThread({ context, targetKind, targetId, input }), { status: 201, correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The discussion is invalid."), { code: "VALIDATION_FAILED", status: 400, fieldErrors: error.issues.map((issue) => ({ field: issue.path.join("."), code: issue.code, message: issue.message })) }), correlationId); return workFlowError(error, correlationId); } }
export const GET = withPageAcl("/api/work-flow/v1/targets/:targetKind/:targetId/threads", "GET", getHandler);
export const POST = withPageAcl("/api/work-flow/v1/targets/:targetKind/:targetId/threads", "POST", postHandler);
