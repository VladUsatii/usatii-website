import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { setWorkFlowThreadResolved } from "@/lib/workflow-platform/collaboration-store";
import { parseIfMatch, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ resolved: z.boolean() });
async function patchHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { threadId } = await params; const result = await setWorkFlowThreadResolved({ context, threadId, resolved: schema.parse(await request.json()).resolved, expectedRevision: parseIfMatch(request, { required: true }) }); return workFlowSuccess(result, { correlationId, revision: result.thread.revision }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The discussion state is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const PATCH = withPageAcl("/api/work-flow/v1/threads/:threadId", "PATCH", patchHandler);
