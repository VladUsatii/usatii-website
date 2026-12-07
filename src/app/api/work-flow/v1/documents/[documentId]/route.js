import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { getWorkFlowDocument, updateWorkFlowDocument } from "@/lib/workflow-platform/document-store";
import { parseIfMatch, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ title: z.string().trim().min(1).max(300).optional(), visibility: z.enum(["private", "workspace", "organization"]).optional(), plainText: z.string().max(500000), editorState: z.record(z.string(), z.unknown()).optional() });
async function ctx() { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); return ensureWorkFlowTenant({ user: session.user }); }
async function getHandler(_request, { params }) { const correlationId = crypto.randomUUID(); try { const context = await ctx(); const { documentId } = await params; return workFlowSuccess({ document: await getWorkFlowDocument({ context, documentId }) }, { correlationId }); } catch (error) { return workFlowError(error, correlationId); } }
async function patchHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const context = await ctx(); const { documentId } = await params; const expectedRevision = parseIfMatch(request, { required: true }); const result = await updateWorkFlowDocument({ context, documentId, input: schema.parse(await request.json()), expectedRevision }); return workFlowSuccess(result, { correlationId, revision: result.document.revision }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The document update is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const GET = withPageAcl("/api/work-flow/v1/documents/:documentId", "GET", getHandler);
export const PATCH = withPageAcl("/api/work-flow/v1/documents/:documentId", "PATCH", patchHandler);
