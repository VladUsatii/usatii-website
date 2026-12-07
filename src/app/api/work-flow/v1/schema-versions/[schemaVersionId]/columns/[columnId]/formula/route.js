import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { putWorkFlowFormulaDefinition } from "@/lib/workflow-platform/formula-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ expression: z.string().trim().min(1).max(10000), resultType: z.enum(["text", "number", "boolean", "date", "datetime"]), timezone: z.string().trim().min(1).max(100).optional(), locale: z.string().trim().min(1).max(50).optional(), precision: z.number().int().min(0).max(12).nullable().optional() });
async function putHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { schemaVersionId, columnId } = await params; return workFlowSuccess(await putWorkFlowFormulaDefinition({ context, schemaVersionId, columnId, input: schema.parse(await request.json()) }), { correlationId, schemaVersion: schemaVersionId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The formula definition is invalid."), { code: "VALIDATION_FAILED", status: 400, fieldErrors: error.issues.map((issue) => ({ field: issue.path.join("."), code: issue.code, message: issue.message })) }), correlationId); return workFlowError(error, correlationId); } }
export const PUT = withPageAcl("/api/work-flow/v1/schema-versions/:schemaVersionId/columns/:columnId/formula", "PUT", putHandler);
