import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { executeWorkFlowImport } from "@/lib/workflow-platform/import-store";
import { requireIdempotencyKey, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";
const schema = z.object({ boardId: z.string().uuid(), csvText: z.string().min(1).max(10_000_000), mapping: z.record(z.string(), z.string().nullable()), groupId: z.string().uuid().optional() });
async function postHandler(request) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); return workFlowSuccess(await executeWorkFlowImport({ context, ...schema.parse(await request.json()), idempotencyKey: requireIdempotencyKey(request), domainActor: { user: session.user, capabilities: await getStaffDashboardCapabilities(session.user) } }), { status: 201, correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The import request is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const POST = withPageAcl("/api/work-flow/v1/imports", "POST", postHandler);
