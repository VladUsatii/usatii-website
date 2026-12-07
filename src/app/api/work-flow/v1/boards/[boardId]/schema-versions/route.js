import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { createWorkFlowSchemaDraft } from "@/lib/workflow-platform/schema-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ changeSummary: z.string().max(1000).optional() });
async function postHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { boardId } = await params; const input = schema.parse(await request.json().catch(() => ({}))); const result = await createWorkFlowSchemaDraft({ context, boardId, changeSummary: input.changeSummary }); return workFlowSuccess(result, { status: result.replayed ? 200 : 201, correlationId, schemaVersion: result.schemaVersion.id }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The schema draft request is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const POST = withPageAcl("/api/work-flow/v1/boards/:boardId/schema-versions", "POST", postHandler);
