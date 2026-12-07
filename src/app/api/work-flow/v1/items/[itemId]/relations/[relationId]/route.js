import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { archiveWorkFlowRelation } from "@/lib/workflow-platform/relation-store";
import { parseIfMatch, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

async function deleteHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const { itemId, relationId } = await params;
    const result = await archiveWorkFlowRelation({ context, itemId, relationId, expectedRevision: parseIfMatch(request, { required: true }) });
    return workFlowSuccess(result, { correlationId, revision: result.relation.revision });
  } catch (error) { return workFlowError(error, correlationId); }
}

export const DELETE = withPageAcl("/api/work-flow/v1/items/:itemId/relations/:relationId", "DELETE", deleteHandler);
