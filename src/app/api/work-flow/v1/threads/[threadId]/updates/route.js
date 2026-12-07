import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { addWorkFlowUpdate } from "@/lib/workflow-platform/collaboration-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const updateSchema = z.object({ bodyText: z.string().trim().min(1).max(50000), body: z.record(z.string(), z.unknown()).optional(), parentUpdateId: z.string().uuid().nullable().optional(), mentionPrincipalIds: z.array(z.string().uuid()).max(100).optional() });
async function postHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { threadId } = await params; const input = updateSchema.parse(await request.json()); const result = await addWorkFlowUpdate({ context, threadId, input }); return workFlowSuccess(result, { status: 201, correlationId, revision: result.threadRevision }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The update is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const POST = withPageAcl("/api/work-flow/v1/threads/:threadId/updates", "POST", postHandler);
