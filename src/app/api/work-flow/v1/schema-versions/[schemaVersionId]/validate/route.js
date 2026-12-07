import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { validateWorkFlowSchemaDraft } from "@/lib/workflow-platform/schema-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

async function postHandler(_request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { schemaVersionId } = await params; return workFlowSuccess(await validateWorkFlowSchemaDraft({ context, schemaVersionId }), { correlationId, schemaVersion: schemaVersionId }); } catch (error) { return workFlowError(error, correlationId); } }
export const POST = withPageAcl("/api/work-flow/v1/schema-versions/:schemaVersionId/validate", "POST", postHandler);
