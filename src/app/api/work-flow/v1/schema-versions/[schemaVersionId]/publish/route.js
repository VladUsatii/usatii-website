import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { publishWorkFlowSchemaDraft } from "@/lib/workflow-platform/schema-store";
import { parseIfMatch, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

async function postHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { schemaVersionId } = await params; const result = await publishWorkFlowSchemaDraft({ context, schemaVersionId, expectedBoardRevision: parseIfMatch(request, { required: true }) }); return workFlowSuccess(result, { correlationId, revision: result.boardRevision, schemaVersion: result.schemaVersionId }); } catch (error) { return workFlowError(error, correlationId); } }
export const POST = withPageAcl("/api/work-flow/v1/schema-versions/:schemaVersionId/publish", "POST", postHandler);
