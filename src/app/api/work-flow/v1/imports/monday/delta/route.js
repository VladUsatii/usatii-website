import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { analyzeMondayBoardDelta } from "@/lib/workflow-platform/monday-import-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

export const runtime = "nodejs";
export const maxDuration = 300;

const schema = z.object({ deferDiscovery: z.boolean().optional(), boardId: z.union([z.string(), z.number()]).transform(String), archivedItemIds: z.array(z.union([z.string(), z.number()]).transform(String)).max(10000).optional() });
async function postHandler(request) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); return workFlowSuccess(await analyzeMondayBoardDelta({ context, ...schema.parse(await request.json()) }), { correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The Monday delta request is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const POST = withPageAcl("/api/work-flow/v1/imports/monday/delta", "POST", postHandler);
