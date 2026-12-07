import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { addWorkFlowWidget, listWorkFlowWidgets } from "@/lib/workflow-platform/dashboard-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ title: z.string().trim().min(1).max(300), stableKey: z.string().max(100).optional(), type: z.enum(["number", "table", "chart", "timeline", "workload", "progress", "text"]), query: z.object({ boardId: z.string().uuid(), viewVersionId: z.string().uuid().optional(), query: z.record(z.string(), z.unknown()).optional(), aggregate: z.enum(["count", "sum", "average", "min", "max"]).optional(), columnId: z.string().uuid().optional() }), visualization: z.record(z.string(), z.unknown()).optional() });
async function requestContext() { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); return ensureWorkFlowTenant({ user: session.user }); }
async function getHandler(_request, { params }) { const correlationId = crypto.randomUUID(); try { const context = await requestContext(); const { dashboardId } = await params; return workFlowSuccess({ widgets: await listWorkFlowWidgets({ context, dashboardId }) }, { correlationId }); } catch (error) { return workFlowError(error, correlationId); } }
async function postHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { dashboardId } = await params; return workFlowSuccess(await addWorkFlowWidget({ context, dashboardId, input: schema.parse(await request.json()) }), { status: 201, correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The widget definition is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const GET = withPageAcl("/api/work-flow/v1/dashboards/:dashboardId/widgets", "GET", getHandler);
export const POST = withPageAcl("/api/work-flow/v1/dashboards/:dashboardId/widgets", "POST", postHandler);
