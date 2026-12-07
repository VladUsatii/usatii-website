import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { createWorkFlowGroup } from "@/lib/workflow-platform/group-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ title: z.string().trim().min(1).max(200), description: z.string().max(2000).optional(), color: z.string().max(20).optional() });
async function postHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { boardId } = await params; return workFlowSuccess(await createWorkFlowGroup({ context, boardId, input: schema.parse(await request.json()) }), { status: 201, correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The group is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const POST = withPageAcl("/api/work-flow/v1/boards/:boardId/groups", "POST", postHandler);
