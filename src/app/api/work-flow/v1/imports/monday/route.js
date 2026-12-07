import { z } from "zod";
import { after } from "next/server";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { requireIdempotencyKey, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { enqueueMondayBoardImport } from "@/lib/workflow-platform/monday-import-store";
import { usesImportWakeQueue, wakeWorkFlowImports } from "@/lib/workflow-platform/import-wake";
import { runWorkFlowImportWorker } from "@/lib/workflow-platform/import-worker";
import { mondayImportRequestSchema } from "@/lib/workflow-platform/monday-import-request";

export const runtime = "nodejs";
export const maxDuration = 300;

async function postHandler(request) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const result = await enqueueMondayBoardImport({ context, ...mondayImportRequestSchema.parse(await request.json()), idempotencyKey: requireIdempotencyKey(request), domainActor: { user: session.user, capabilities: await getStaffDashboardCapabilities(session.user) } });
    if (!result.replayed || ["queued", "retrying"].includes(result.job.status)) {
      if (usesImportWakeQueue()) await wakeWorkFlowImports();
      else after(() => runWorkFlowImportWorker({ limit: 1, importJobId: result.job.id, organizationId: context.organizationId }).catch(() => {}));
    }
    return workFlowSuccess(result, { status: result.replayed ? 200 : 202, correlationId });
  } catch (error) {
    if (error instanceof z.ZodError) return workFlowError(Object.assign(new Error("The Monday import request is invalid."), { code: "VALIDATION_FAILED", status: 400, fieldErrors: error.issues }), correlationId);
    return workFlowError(error, correlationId);
  }
}

export const POST = withPageAcl("/api/work-flow/v1/imports/monday", "POST", postHandler);
