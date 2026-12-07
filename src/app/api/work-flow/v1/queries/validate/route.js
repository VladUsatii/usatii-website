import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant, getWorkFlowBoard } from "@/lib/workflow-platform/store";
import { validateWorkFlowQuery } from "@/lib/workflow-platform/query";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const payloadSchema = z.object({ boardId: z.string().uuid(), query: z.record(z.string(), z.unknown()) });

async function postHandler(request) {
  const correlationId = crypto.randomUUID();
  try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const input = payloadSchema.parse(await request.json()); const context = await ensureWorkFlowTenant({ user: session.user }); const board = await getWorkFlowBoard({ organizationId: context.organizationId, principalId: context.principalId, boardId: input.boardId, includeItems: false }); if (!board) throw Object.assign(new Error("Board not found."), { code: "NOT_FOUND", status: 404 }); return workFlowSuccess(validateWorkFlowQuery(input.query, { columns: board.columns }), { correlationId, schemaVersion: board.board.activeSchemaVersionId }); }
  catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The query request is invalid."), { code: "VALIDATION_FAILED", status: 400, fieldErrors: error.issues.map((issue) => ({ field: issue.path.join("."), code: issue.code, message: issue.message })) }), correlationId); return workFlowError(error, correlationId); }
}

export const POST = withPageAcl("/api/work-flow/v1/queries/validate", "POST", postHandler);
