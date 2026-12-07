import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { listWorkFlowBoardActivity } from "@/lib/workflow-platform/board-lifecycle-store";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

async function handler(request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { boardId } = await params; const searchParams = request.nextUrl?.searchParams || new URL(request.url).searchParams; return workFlowSuccess(await listWorkFlowBoardActivity({ context, boardId, limit: searchParams.get("limit") }), { correlationId }); } catch (error) { return workFlowError(error, correlationId); } }
export const GET = withPageAcl("/api/work-flow/v1/boards/:boardId/activity", "GET", handler);
