import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { updateWorkFlowGroup } from "@/lib/workflow-platform/group-store";
import { parseIfMatch, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ title: z.string().trim().min(1).max(200).optional(), description: z.string().max(2000).optional(), color: z.string().max(20).optional(), state: z.enum(["active", "archived", "trashed"]).optional(), moveBeforeGroupId: z.string().uuid().optional(), moveAfterGroupId: z.string().uuid().optional(), expectedBoardRevision: z.string().regex(/^\d+$/).optional() });
async function patchHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { boardId, groupId } = await params; const result = await updateWorkFlowGroup({ context, boardId, groupId, input: schema.parse(await request.json()), expectedRevision: parseIfMatch(request, { required: true }) }); return workFlowSuccess(result, { correlationId, revision: result.group.revision }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The group update is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const PATCH = withPageAcl("/api/work-flow/v1/boards/:boardId/groups/:groupId", "PATCH", patchHandler);
