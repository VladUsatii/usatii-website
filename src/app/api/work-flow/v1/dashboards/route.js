import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { createWorkFlowDashboard, listWorkFlowDashboards } from "@/lib/workflow-platform/dashboard-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ name: z.string().trim().min(1).max(300), visibility: z.enum(["private", "workspace", "organization"]).optional(), layout: z.record(z.string(), z.unknown()).optional(), filters: z.record(z.string(), z.unknown()).optional() });
async function ctx() { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); return ensureWorkFlowTenant({ user: session.user }); }
async function getHandler() { const correlationId = crypto.randomUUID(); try { const context = await ctx(); return workFlowSuccess({ dashboards: await listWorkFlowDashboards({ context }) }, { correlationId }); } catch (error) { return workFlowError(error, correlationId); } }
async function postHandler(request) { const correlationId = crypto.randomUUID(); try { const context = await ctx(); return workFlowSuccess(await createWorkFlowDashboard({ context, input: schema.parse(await request.json()) }), { status: 201, correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The dashboard definition is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const GET = withPageAcl("/api/work-flow/v1/dashboards", "GET", getHandler);
export const POST = withPageAcl("/api/work-flow/v1/dashboards", "POST", postHandler);
