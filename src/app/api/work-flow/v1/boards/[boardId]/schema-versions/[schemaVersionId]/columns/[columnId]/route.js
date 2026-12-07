import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { deleteWorkFlowDraftColumn, duplicateWorkFlowDraftColumn, updateWorkFlowDraftColumn } from "@/lib/workflow-platform/schema-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({
  label: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(1000).optional(),
  width: z.number().int().min(60).max(1000).nullable().optional(),
  required: z.boolean().optional(),
  readOnly: z.boolean().optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
  validation: z.record(z.string(), z.unknown()).optional(),
  defaultValue: z.unknown().nullable().optional(),
}).refine((value) => Object.keys(value).length > 0, { message: "At least one column change is required." });

async function patchHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const { boardId, schemaVersionId, columnId } = await params;
    const result = await updateWorkFlowDraftColumn({ context, boardId, schemaVersionId, columnId, input: schema.parse(await request.json()) });
    return workFlowSuccess(result, { correlationId, schemaVersion: schemaVersionId });
  } catch (error) {
    if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The column change is invalid."), { code: "VALIDATION_FAILED", status: 400, fieldErrors: error.issues.map((issue) => ({ field: issue.path.join("."), code: issue.code, message: issue.message })) }), correlationId);
    return workFlowError(error, correlationId);
  }
}

async function deleteHandler(_request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { boardId, schemaVersionId, columnId } = await params; return workFlowSuccess(await deleteWorkFlowDraftColumn({ context, boardId, schemaVersionId, columnId }), { correlationId, schemaVersion: schemaVersionId }); } catch (error) { return workFlowError(error, correlationId); } }
async function postHandler(_request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { boardId, schemaVersionId, columnId } = await params; return workFlowSuccess(await duplicateWorkFlowDraftColumn({ context, boardId, schemaVersionId, columnId }), { status: 201, correlationId, schemaVersion: schemaVersionId }); } catch (error) { return workFlowError(error, correlationId); } }

export const PATCH = withPageAcl("/api/work-flow/v1/boards/:boardId/schema-versions/:schemaVersionId/columns/:columnId", "PATCH", patchHandler);
export const POST = withPageAcl("/api/work-flow/v1/boards/:boardId/schema-versions/:schemaVersionId/columns/:columnId", "POST", postHandler);
export const DELETE = withPageAcl("/api/work-flow/v1/boards/:boardId/schema-versions/:schemaVersionId/columns/:columnId", "DELETE", deleteHandler);
