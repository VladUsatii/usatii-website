import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant, moveWorkFlowItem } from "@/lib/workflow-platform/store";
import { parseIfMatch, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ parentItemId: z.string().uuid().nullable().optional(), groupId: z.string().uuid().nullable().optional() });
async function postHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { boardId, itemId } = await params; const input = schema.parse(await request.json()); const result = await moveWorkFlowItem({ context, boardId, itemId, parentItemId: input.parentItemId || null, groupId: input.groupId || null, expectedRevision: parseIfMatch(request, { required: true }) }); return workFlowSuccess(result, { correlationId, revision: result.revision }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The move request is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const POST = withPageAcl("/api/work-flow/v1/boards/:boardId/items/:itemId/move", "POST", postHandler);
