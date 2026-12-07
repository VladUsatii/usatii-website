import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { submitWorkFlowForm } from "@/lib/workflow-platform/definition-store";
import { requireIdempotencyKey, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ answers: z.record(z.string(), z.unknown()) });
async function postHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { formId } = await params; const input = schema.parse(await request.json()); const result = await submitWorkFlowForm({ context, formId, answers: input.answers, idempotencyKey: requireIdempotencyKey(request) }); return workFlowSuccess(result, { status: result.replayed ? 200 : 201, correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The form submission is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const POST = withPageAcl("/api/work-flow/v1/forms/:formId/submissions", "POST", postHandler);
