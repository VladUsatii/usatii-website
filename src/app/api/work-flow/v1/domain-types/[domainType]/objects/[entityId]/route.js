import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getWorkFlowDomainObject } from "@/lib/workflow-platform/domain-source";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";
async function getHandler(_request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const { domainType, entityId } = await params; return workFlowSuccess(await getWorkFlowDomainObject({ domainType, entityId, user: session.user, capabilities: await getStaffDashboardCapabilities(session.user) }), { correlationId }); } catch (error) { return workFlowError(error, correlationId); } }
export const GET = withPageAcl("/api/work-flow/v1/domain-types/:domainType/objects/:entityId", "GET", getHandler);
