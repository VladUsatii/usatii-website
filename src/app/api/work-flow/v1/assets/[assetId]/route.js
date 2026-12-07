import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { updateWorkFlowAsset } from "@/lib/workflow-platform/asset-store";
import { parseIfMatch, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

const schema = z.object({ logicalName: z.string().trim().min(1).max(300).optional(), state: z.enum(["active", "archived"]).optional() }).refine((value) => Object.keys(value).length > 0);
async function context() { const session = await getActiveStaffSession(); if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 }); return ensureWorkFlowTenant({ user: session.user }); }
async function patchHandler(request, { params }) { const correlationId = crypto.randomUUID(); try { const { assetId } = await params; const result = await updateWorkFlowAsset({ context: await context(), assetId, input: schema.parse(await request.json()), expectedRevision: parseIfMatch(request, { required: true }) }); return workFlowSuccess(result, { correlationId, revision: result.asset.revision }); } catch (error) { if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The attachment update is invalid."), { code: "VALIDATION_FAILED", status: 400 }), correlationId); return workFlowError(error, correlationId); } }
export const PATCH = withPageAcl("/api/work-flow/v1/assets/:assetId", "PATCH", patchHandler);
