import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { addWorkFlowDraftColumn } from "@/lib/workflow-platform/schema-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ label: z.string().trim().min(1).max(120), stableKey: z.string().max(100).optional(), description: z.string().max(1000).optional(), type: z.string().min(1).max(80), width: z.number().int().min(60).max(1000).nullable().optional(), required: z.boolean().optional(), readOnly: z.boolean().optional(), settings: z.record(z.string(), z.unknown()).optional(), validation: z.record(z.string(), z.unknown()).optional(), defaultValue: z.unknown().nullable().optional() });
async function postHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { boardId, schemaVersionId } = await params; return workFlowSuccess(await addWorkFlowDraftColumn({ context, boardId, schemaVersionId, input: schema.parse(await request.json()) }), { status: 201, correlationId, schemaVersion: schemaVersionId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The column definition is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const POST = withPageAcl("/api/work-flow/v1/boards/:boardId/schema-versions/:schemaVersionId/columns", "POST", postHandler);
