import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { duplicateWorkFlowBoard } from "@/lib/workflow-platform/board-lifecycle-store";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";
import { z } from "zod";

const schema = z.object({ name: z.string().trim().min(1).max(300).optional(), workspaceId: z.string().uuid().optional(), folderId: z.string().uuid().nullable().optional(), includeItems: z.boolean().optional(), includeViews: z.boolean().optional(), includeUpdates: z.boolean().optional(), includeFiles: z.boolean().optional(), includeForms: z.boolean().optional(), includeAutomations: z.boolean().optional(), includeSubscribers: z.boolean().optional(), visibility: z.enum(["private", "workspace", "organization"]).optional() });
async function handler(request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { boardId } = await params; const result = await duplicateWorkFlowBoard({ context, boardId, input: schema.parse(await request.json()), idempotencyKey: request.headers.get("idempotency-key") || crypto.randomUUID(), domainActor: { user: session.user, capabilities: await getStaffDashboardCapabilities(session.user) } }); return workFlowSuccess(result, { status: 201, correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The duplicate options are invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const POST = withPageAcl("/api/work-flow/v1/boards/:boardId/duplicate", "POST", handler);
