import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { listAuthorizedWorkFlowDomainAdapterContracts } from "@/lib/workflow-platform/domain-adapters";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

async function getHandler() { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const capabilities = await getStaffDashboardCapabilities(session.user); return workFlowSuccess({ adapters: listAuthorizedWorkFlowDomainAdapterContracts(capabilities) }, { correlationId }); } catch (error) { return workFlowError(error, correlationId); } }
export const GET = withPageAcl("/api/work-flow/v1/domain-adapters", "GET", getHandler);
