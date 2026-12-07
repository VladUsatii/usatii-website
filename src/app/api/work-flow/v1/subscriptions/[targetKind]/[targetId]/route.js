import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { getWorkFlowSubscription, putWorkFlowSubscription } from "@/lib/workflow-platform/subscription-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ level: z.enum(["none", "mentions", "participating", "all"]), channels: z.object({ inApp: z.boolean().optional(), email: z.boolean().optional(), push: z.boolean().optional() }).optional() });
async function ctx() { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); return ensureWorkFlowTenant({ user: session.user }); }
async function getHandler(_request, { params }) { const correlationId = crypto.randomUUID(); try { const context = await ctx(); const { targetKind, targetId } = await params; return workFlowSuccess(await getWorkFlowSubscription({ context, targetKind, targetId }), { correlationId }); } catch (error) { return workFlowError(error, correlationId); } }
async function putHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const context = await ctx(); const { targetKind, targetId } = await params; const input = schema.parse(await request.json()); return workFlowSuccess(await putWorkFlowSubscription({ context, targetKind, targetId, ...input }), { correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The subscription is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const GET = withPageAcl("/api/work-flow/v1/subscriptions/:targetKind/:targetId", "GET", getHandler);
export const PUT = withPageAcl("/api/work-flow/v1/subscriptions/:targetKind/:targetId", "PUT", putHandler);
