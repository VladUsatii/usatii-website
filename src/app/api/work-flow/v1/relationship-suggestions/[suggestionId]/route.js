import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { reviewWorkFlowRelationshipSuggestion } from "@/lib/workflow-platform/relationship-intelligence-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ action: z.enum(["confirm", "reject"]) });
async function postHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { suggestionId } = await params; const input = schema.parse(await request.json()); return workFlowSuccess(await reviewWorkFlowRelationshipSuggestion({ context, suggestionId, action: input.action, user: session.user, capabilities: await getStaffDashboardCapabilities(session.user) }), { correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The relationship decision is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const POST = withPageAcl("/api/work-flow/v1/relationship-suggestions/:suggestionId", "POST", postHandler);
