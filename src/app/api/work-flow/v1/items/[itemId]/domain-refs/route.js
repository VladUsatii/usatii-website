import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { assertWorkFlowDomainAccess } from "@/lib/workflow-platform/domain-adapters";
import { getWorkFlowDomainObject } from "@/lib/workflow-platform/domain-source";
import { listWorkFlowItemDomainRefs, putWorkFlowItemDomainRef } from "@/lib/workflow-platform/domain-ref-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ domainType: z.string().trim().min(1).max(100), entityId: z.string().trim().min(1).max(300), role: z.string().trim().min(1).max(80).optional() });
async function auth() { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); return { session, context: await ensureWorkFlowTenant({ user: session.user }), capabilities: await getStaffDashboardCapabilities(session.user) }; }
async function getHandler(_request, { params }) { const correlationId = crypto.randomUUID(); try { const { session, context, capabilities } = await auth(); const { itemId } = await params; const refs = await listWorkFlowItemDomainRefs({ context, itemId }); const domainRefs = await Promise.all(refs.map(async (ref) => { try { assertWorkFlowDomainAccess(ref.domainType, capabilities, "view"); const current = await getWorkFlowDomainObject({ domainType: ref.domainType, entityId: ref.entityId, user: session.user, capabilities }); return { ...ref, sourceRevision: current.object.revision, health: "healthy", object: current.object }; } catch (error) { return { id: ref.id, itemId: ref.itemId, domainType: ref.domainType, entityId: null, role: ref.role, sourceRevision: null, health: error?.code === "NOT_FOUND" ? "unavailable" : "redacted", object: null }; } })); return workFlowSuccess({ domainRefs }, { correlationId }); } catch (error) { return workFlowError(error, correlationId); } }
async function postHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const { session, context, capabilities } = await auth(); const { itemId } = await params; const input = schema.parse(await request.json()); assertWorkFlowDomainAccess(input.domainType, capabilities, "view"); const current = await getWorkFlowDomainObject({ domainType: input.domainType, entityId: input.entityId, user: session.user, capabilities }); return workFlowSuccess(await putWorkFlowItemDomainRef({ context, itemId, domainObject: current.object, role: input.role }), { status: 201, correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The domain reference is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const GET = withPageAcl("/api/work-flow/v1/items/:itemId/domain-refs", "GET", getHandler);
export const POST = withPageAcl("/api/work-flow/v1/items/:itemId/domain-refs", "POST", postHandler);
