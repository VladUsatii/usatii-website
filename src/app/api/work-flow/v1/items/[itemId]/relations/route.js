import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { createWorkFlowRelation, listWorkFlowRelations } from "@/lib/workflow-platform/relation-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ sourceColumnId: z.string().uuid().nullable().optional(), targetItemId: z.string().uuid().optional(), targetDomainType: z.string().trim().max(100).optional(), targetEntityId: z.string().trim().max(300).optional(), relationType: z.string().trim().min(1).max(100).optional(), reverseRelationType: z.string().trim().max(100).optional(), bidirectional: z.boolean().optional(), metadata: z.record(z.string(), z.unknown()).optional() });
async function context() { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); return ensureWorkFlowTenant({ user: session.user }); }
async function getHandler(_request, { params }) { const correlationId = crypto.randomUUID(); try { const ctx = await context(); const { itemId } = await params; return workFlowSuccess({ relations: await listWorkFlowRelations({ context: ctx, itemId }) }, { correlationId }); } catch (error) { return workFlowError(error, correlationId); } }
async function postHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const ctx = await context(); const { itemId } = await params; const input = schema.parse(await request.json()); return workFlowSuccess(await createWorkFlowRelation({ context: ctx, itemId, input }), { status: 201, correlationId }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The relation is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const GET = withPageAcl("/api/work-flow/v1/items/:itemId/relations", "GET", getHandler);
export const POST = withPageAcl("/api/work-flow/v1/items/:itemId/relations", "POST", postHandler);
