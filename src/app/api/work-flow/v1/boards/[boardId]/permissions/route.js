import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { listWorkFlowBoardAccess, removeWorkFlowBoardGrant, setWorkFlowBoardGrant } from "@/lib/workflow-platform/access-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const setSchema = z.object({ principalId: z.string().uuid(), roleKey: z.enum(["owner", "editor", "viewer"]) });
const removeSchema = z.object({ principalId: z.string().uuid() });
async function requestContext() { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); return ensureWorkFlowTenant({ user: session.user }); }
async function getHandler(_request, { params }) { const correlationId = crypto.randomUUID(); try { const { boardId } = await params; return workFlowSuccess(await listWorkFlowBoardAccess({ context: await requestContext(), boardId }), { correlationId }); } catch (error) { return workFlowError(error, correlationId); } }
async function putHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const { boardId } = await params; return workFlowSuccess(await setWorkFlowBoardGrant({ context: await requestContext(), boardId, ...setSchema.parse(await request.json()) }), { correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The board role is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
async function deleteHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const { boardId } = await params; return workFlowSuccess(await removeWorkFlowBoardGrant({ context: await requestContext(), boardId, ...removeSchema.parse(await request.json()) }), { correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The team member is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const GET = withPageAcl("/api/work-flow/v1/boards/:boardId/permissions", "GET", getHandler);
export const PUT = withPageAcl("/api/work-flow/v1/boards/:boardId/permissions", "PUT", putHandler);
export const DELETE = withPageAcl("/api/work-flow/v1/boards/:boardId/permissions", "DELETE", deleteHandler);
