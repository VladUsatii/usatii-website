import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { assertWorkFlowDomainAccess } from "@/lib/workflow-platform/domain-adapters";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";
async function getHandler(_request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const { domainType } = await params; const access = assertWorkFlowDomainAccess(domainType, await getStaffDashboardCapabilities(session.user)); return workFlowSuccess({ domainType, fields: Object.entries(access.definition.fields).map(([id, type]) => ({ id, type, sensitive: access.definition.sensitiveFields.includes(id), writable: false })) }, { correlationId }); } catch (error) { return workFlowError(error, correlationId); } }
export const GET = withPageAcl("/api/work-flow/v1/domain-types/:domainType/fields", "GET", getHandler);
