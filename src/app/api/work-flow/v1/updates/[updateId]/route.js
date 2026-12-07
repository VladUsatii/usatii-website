import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { deleteWorkFlowUpdate, editWorkFlowUpdate } from "@/lib/workflow-platform/collaboration-store";
import { parseIfMatch, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ bodyText: z.string().trim().min(1).max(50000), body: z.record(z.string(), z.unknown()).optional() });
async function context() { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); return ensureWorkFlowTenant({ user: session.user }); }
async function patchHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const { updateId } = await params; const result = await editWorkFlowUpdate({ context: await context(), updateId, input: schema.parse(await request.json()), expectedRevision: parseIfMatch(request, { required: true }) }); return workFlowSuccess(result, { correlationId, revision: result.update.revision }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The update is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
async function deleteHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const { updateId } = await params; const result = await deleteWorkFlowUpdate({ context: await context(), updateId, expectedRevision: parseIfMatch(request, { required: true }) }); return workFlowSuccess(result, { correlationId, revision: result.update.revision }); } catch (error) { return workFlowError(error, correlationId); } }
export const PATCH = withPageAcl("/api/work-flow/v1/updates/:updateId", "PATCH", patchHandler);
export const DELETE = withPageAcl("/api/work-flow/v1/updates/:updateId", "DELETE", deleteHandler);
