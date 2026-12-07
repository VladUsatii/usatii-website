import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { createWorkFlowDependency, listWorkFlowDependencies } from "@/lib/workflow-platform/relation-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ predecessorItemId: z.string().uuid().optional(), successorItemId: z.string().uuid().optional(), dependencyType: z.enum(["finish_start", "start_start", "finish_finish", "start_finish"]).optional(), lagAmount: z.number().int().min(-10000).max(10000).optional(), lagUnit: z.enum(["minute", "hour", "day", "business_day", "week"]).optional(), locked: z.boolean().optional() });
async function postHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { itemId } = await params; const input = schema.parse(await request.json()); return workFlowSuccess(await createWorkFlowDependency({ context, itemId, input }), { status: 201, correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The dependency is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
async function getHandler(_request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { itemId } = await params; return workFlowSuccess({ dependencies: await listWorkFlowDependencies({ context, itemId }) }, { correlationId }); } catch (error) { return workFlowError(error, correlationId); } }
export const GET = withPageAcl("/api/work-flow/v1/items/:itemId/dependencies", "GET", getHandler);
export const POST = withPageAcl("/api/work-flow/v1/items/:itemId/dependencies", "POST", postHandler);
