import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { deleteWorkFlowItemDomainRef } from "@/lib/workflow-platform/domain-ref-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

async function deleteHandler(_request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { itemId, refId } = await params; return workFlowSuccess(await deleteWorkFlowItemDomainRef({ context, itemId, refId }), { correlationId }); } catch (error) { return workFlowError(error, correlationId); } }
export const DELETE = withPageAcl("/api/work-flow/v1/items/:itemId/domain-refs/:refId", "DELETE", deleteHandler);
