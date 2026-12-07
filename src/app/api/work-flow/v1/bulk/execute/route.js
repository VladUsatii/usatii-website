import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { executeWorkFlowBulkPlan } from "@/lib/workflow-platform/bulk-store";
import { requireIdempotencyKey, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ planId: z.string().uuid(), queryHash: z.string().regex(/^[a-f0-9]{64}$/) });
async function postHandler(request) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const input = schema.parse(await request.json()); const result = await executeWorkFlowBulkPlan({ context, ...input, idempotencyKey: requireIdempotencyKey(request) }); return workFlowSuccess(result, { status: result.replayed ? 200 : 202, correlationId, revision: result.execution.boardRevision }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The bulk execution request is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const POST = withPageAcl("/api/work-flow/v1/bulk/execute", "POST", postHandler);
