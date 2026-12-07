import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { discoverWorkFlowColumnRelationships, getWorkFlowColumnRelationshipGraph } from "@/lib/workflow-platform/relationship-intelligence-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ itemId: z.string().uuid().nullable().optional(), cursor: z.number().int().min(0).optional() });
async function auth() { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); return { session, context: await ensureWorkFlowTenant({ user: session.user }) }; }
async function getHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const { session, context } = await auth(); const { boardId, columnId } = await params; const suggestionCursor = Math.max(0, Number(request.nextUrl?.searchParams?.get("cursor") || 0) || 0); return workFlowSuccess(await getWorkFlowColumnRelationshipGraph({ context, boardId, columnId, suggestionCursor, capabilities: await getStaffDashboardCapabilities(session.user) }), { correlationId }); } catch (error) { return workFlowError(error, correlationId); } }
async function postHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const { session, context } = await auth(); const { boardId, columnId } = await params; const input = schema.parse(await request.json().catch(() => ({}))); return workFlowSuccess(await discoverWorkFlowColumnRelationships({ context, boardId, columnId, itemId: input.itemId || null, cursor: input.cursor || 0, user: session.user, capabilities: await getStaffDashboardCapabilities(session.user) }), { correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The relationship scan request is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const GET = withPageAcl("/api/work-flow/v1/boards/:boardId/columns/:columnId/relationship-graph", "GET", getHandler);
export const POST = withPageAcl("/api/work-flow/v1/boards/:boardId/columns/:columnId/relationship-graph", "POST", postHandler);
