import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { listWorkFlowRecovery } from "@/lib/workflow-platform/board-lifecycle-store";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

async function handler(request) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const searchParams = request.nextUrl?.searchParams || new URL(request.url).searchParams; return workFlowSuccess(await listWorkFlowRecovery({ context, boardId: searchParams.get("boardId") || null, limit: searchParams.get("limit") }), { correlationId }); } catch (error) { return workFlowError(error, correlationId); } }
export const GET = withPageAcl("/api/work-flow/v1/recovery", "GET", handler);
