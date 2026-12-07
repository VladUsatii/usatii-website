import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { archiveWorkFlowDependency, updateWorkFlowDependency } from "@/lib/workflow-platform/relation-store";
import { parseIfMatch, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";
import { z } from "zod";

const patchSchema = z.object({ dependencyType: z.enum(["finish_start", "start_start", "finish_finish", "start_finish"]) });

async function patchHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const { itemId, dependencyId } = await params;
    const input = patchSchema.parse(await request.json());
    const result = await updateWorkFlowDependency({ context, itemId, dependencyId, ...input, expectedRevision: parseIfMatch(request, { required: true }) });
    return workFlowSuccess(result, { correlationId, revision: result.dependency.revision });
  } catch (error) { return workFlowError(error instanceof z.ZodError ? Object.assign(new Error("The dependency rule is invalid."), { code: "VALIDATION_FAILED", status: 400 }) : error, correlationId); }
}

export const PATCH = withPageAcl("/api/work-flow/v1/items/:itemId/dependencies/:dependencyId", "PATCH", patchHandler);

async function deleteHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const { itemId, dependencyId } = await params;
    const result = await archiveWorkFlowDependency({ context, itemId, dependencyId, expectedRevision: parseIfMatch(request, { required: true }) });
    return workFlowSuccess(result, { correlationId, revision: result.dependency.revision });
  } catch (error) { return workFlowError(error, correlationId); }
}

export const DELETE = withPageAcl("/api/work-flow/v1/items/:itemId/dependencies/:dependencyId", "DELETE", deleteHandler);
