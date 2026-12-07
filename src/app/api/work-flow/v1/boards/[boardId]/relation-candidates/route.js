import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { searchWorkFlowRelationCandidates } from "@/lib/workflow-platform/relation-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

async function getHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const { boardId } = await params;
    const candidates = await searchWorkFlowRelationCandidates({ context, boardId, query: request.nextUrl.searchParams.get("q") || "", limit: 50 });
    return workFlowSuccess({ candidates }, { correlationId });
  } catch (error) { return workFlowError(error, correlationId); }
}

export const GET = withPageAcl("/api/work-flow/v1/boards/:boardId/relation-candidates", "GET", getHandler);
