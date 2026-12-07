import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { planWorkFlowBulkAction } from "@/lib/workflow-platform/bulk-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ boardId: z.string().uuid(), selection: z.discriminatedUnion("mode", [z.object({ mode: z.literal("explicit"), itemIds: z.array(z.string().uuid()).min(1).max(10000) }), z.object({ mode: z.literal("query"), viewVersionId: z.string().uuid(), queryHash: z.string().regex(/^[a-f0-9]{64}$/), exclusions: z.array(z.string().uuid()).max(10000).optional() })]), action: z.discriminatedUnion("type", [z.object({ type: z.literal("set_cell"), columnId: z.string().uuid(), value: z.unknown().nullable() }), z.object({ type: z.literal("move_group"), groupId: z.string().uuid() }), z.object({ type: z.literal("archive") }), z.object({ type: z.literal("trash") }), z.object({ type: z.literal("restore") })]) });
async function postHandler(request) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const input = schema.parse(await request.json()); return workFlowSuccess(await planWorkFlowBulkAction({ context, user: session.user, capabilities: await getStaffDashboardCapabilities(session.user), ...input }), { status: 201, correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The bulk plan is invalid."), { code: "VALIDATION_FAILED", status: 400, fieldErrors: error.issues.map((issue) => ({ field: issue.path.join("."), code: issue.code, message: issue.message })) }), correlationId); return workFlowError(error, correlationId); } }
export const POST = withPageAcl("/api/work-flow/v1/bulk/plan", "POST", postHandler);
