import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { analyzeWorkFlowImport } from "@/lib/workflow-platform/import-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";
const schema = z.object({ boardId: z.string().uuid(), csvText: z.string().min(1).max(10_000_000) });
async function postHandler(request) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); return workFlowSuccess(await analyzeWorkFlowImport({ context, ...schema.parse(await request.json()) }), { correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The import analysis request is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const POST = withPageAcl("/api/work-flow/v1/imports/analyze", "POST", postHandler);
