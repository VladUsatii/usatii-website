import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { listWorkFlowFieldPolicies, setWorkFlowFieldPolicy } from "@/lib/workflow-platform/access-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ roleKey: z.enum(["editor", "viewer"]), readEffect: z.enum(["allow", "deny", "redact"]), writeEffect: z.enum(["allow", "deny"]), maskKind: z.enum(["full", "last_four", "email"]).nullable().optional() });
async function requestContext() { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); return ensureWorkFlowTenant({ user: session.user }); }
async function getHandler(_request, { params }) { const correlationId = crypto.randomUUID(); try { const { boardId, columnId } = await params; return workFlowSuccess(await listWorkFlowFieldPolicies({ context: await requestContext(), boardId, columnId }), { correlationId }); } catch (error) { return workFlowError(error, correlationId); } }
async function putHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const { boardId, columnId } = await params; return workFlowSuccess(await setWorkFlowFieldPolicy({ context: await requestContext(), boardId, columnId, ...schema.parse(await request.json()) }), { correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The column permission is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const GET = withPageAcl("/api/work-flow/v1/boards/:boardId/columns/:columnId/permissions", "GET", getHandler);
export const PUT = withPageAcl("/api/work-flow/v1/boards/:boardId/columns/:columnId/permissions", "PUT", putHandler);
