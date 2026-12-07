import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { toggleWorkFlowReaction } from "@/lib/workflow-platform/collaboration-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ reaction: z.enum(["like", "celebrate", "support", "question", "eyes"]) });
async function postHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); const context = await ensureWorkFlowTenant({ user: session.user }); const { updateId } = await params; return workFlowSuccess(await toggleWorkFlowReaction({ context, updateId, reaction: schema.parse(await request.json()).reaction }), { correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("Unsupported reaction."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const POST = withPageAcl("/api/work-flow/v1/updates/:updateId/reaction", "POST", postHandler);
