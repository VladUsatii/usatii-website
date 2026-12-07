import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { importQboEntities, refreshQboReports, runQboCdcSweep } from "@/lib/qbo/client";
import { QBO_CDC_ENTITY_TYPES } from "@/lib/qbo/constants";
import { timingSafeStringEqual } from "@/lib/qbo/crypto";
import { qboErrorMetadata } from "@/lib/qbo/errors";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { claimNextQboSyncRun, finishQboSyncRun, getLatestQboConnection, queueScheduledQboCdcRun, recordQboAuditEvent } from "@/lib/qbo/store";

const EXECUTABLE_SYNC_JOBS = [
  "qbo.initialImport",
  "qbo.entityImport",
  "qbo.cdcSweep",
  "qbo.webhookIngest",
  "qbo.reportRefresh",
];

function bearerToken(request) {
  const header = String(request.headers.get("authorization") || "");
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

function hasWorkerSecretAccess(request) {
  const token = bearerToken(request);
  if (!token) return false;
  const configuredSecrets = [process.env.QBO_WORKER_SECRET, process.env.CRON_SECRET]
    .map((value) => String(value || "").trim())
    .filter(Boolean);
  return configuredSecrets.some((configured) => timingSafeStringEqual(configured, token));
}

async function assertWorkerAccess(request) {
  if (hasWorkerSecretAccess(request)) {
    return { actorUserId: null, authorized: true, response: null };
  }

  const { session, permissions } = await getQboRouteContext();
  if (!session) {
    return {
      actorUserId: null,
      authorized: false,
      response: NextResponse.json({ error: "Unauthorized." }, { status: 401 }),
    };
  }
  if (!permissions.canRunSync) {
    return {
      actorUserId: session.user.id,
      authorized: false,
      response: NextResponse.json({ error: "Forbidden." }, { status: 403 }),
    };
  }
  return { actorUserId: session.user.id, authorized: true, response: null };
}

function runMetadata(run) {
  return run?.metadata || run?.metadataJson || {};
}

async function executeClaimedRun(run, actorUserId) {
  const metadata = runMetadata(run);
  if (run.jobType === "qbo.initialImport" || run.jobType === "qbo.entityImport") {
    return importQboEntities({
      expectedRealmId: run.realmId,
      runId: run.id,
      actorUserId: actorUserId || run.requestedByUserId || null,
      entityTypes: run.entityTypes,
      source: run.jobType === "qbo.initialImport" ? "initial_import" : run.source || "worker",
      targets: run.source === "webhook" ? metadata.targets : null,
      maxPages: Math.max(1, Math.min(50, Number(metadata.maxPages) || 50)),
    });
  }

  if (run.jobType === "qbo.cdcSweep" || run.jobType === "qbo.webhookIngest") {
    return runQboCdcSweep({
      expectedRealmId: run.realmId,
      runId: run.id,
      actorUserId: actorUserId || run.requestedByUserId || null,
      entityTypes: run.entityTypes?.length ? run.entityTypes : QBO_CDC_ENTITY_TYPES,
      changedSince: metadata.changedSince || new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    });
  }

  if (run.jobType === "qbo.reportRefresh") {
    return refreshQboReports({
      runId: run.id,
      actorUserId: actorUserId || run.requestedByUserId || null,
      reportTypes: run.entityTypes,
      startDate: metadata.startDate || null,
      endDate: metadata.endDate || null,
      accountingMethod: metadata.accountingMethod || "Accrual",
      source: run.source || "worker",
    });
  }

  await finishQboSyncRun({
    id: run.id,
    status: "blocked",
    errorMessage: `Unsupported QuickBooks sync job type: ${run.jobType}`,
    metadata: { blockedAt: new Date().toISOString() },
  });
  return { run: { ...run, status: "blocked" }, skipped: true };
}

async function postHandler(request) {
  const access = await assertWorkerAccess(request);
  if (!access.authorized) return access.response;

  const payload = await request.json().catch(() => ({}));
  const requestedTypes = Array.isArray(payload?.jobTypes) ? payload.jobTypes.map(String) : EXECUTABLE_SYNC_JOBS;
  const jobTypes = requestedTypes.filter((jobType) => EXECUTABLE_SYNC_JOBS.includes(jobType));
  const run = await claimNextQboSyncRun({ jobTypes: jobTypes.length ? jobTypes : EXECUTABLE_SYNC_JOBS });
  if (!run) {
    return NextResponse.json({ ok: true, idle: true, run: null }, { status: 200 });
  }

  try {
    const result = await executeClaimedRun(run, access.actorUserId);
    await recordQboAuditEvent({
      actorUserId: access.actorUserId,
      action: "qbo.sync_worker_execute",
      realmId: run.realmId,
      result: "success",
      metadata: { runId: run.id, jobType: run.jobType },
    });
    return NextResponse.json({ ok: true, idle: false, run: result.run || run, result }, { status: 200 });
  } catch (error) {
    await recordQboAuditEvent({
      actorUserId: access.actorUserId,
      action: "qbo.sync_worker_execute",
      realmId: run.realmId,
      result: "failed",
      metadata: {
        runId: run.id,
        jobType: run.jobType,
        ...qboErrorMetadata(error, "QuickBooks sync worker failed."),
      },
    });
    return NextResponse.json({
      ok: false,
      run,
      error: String(error?.message || "QuickBooks sync worker failed."),
    }, { status: 500 });
  }
}

export const POST = withApiMetrics("qbo_sync_worker_post", postHandler);

async function getHandler(request) {
  const access = await assertWorkerAccess(request);
  if (!access.authorized) return access.response;

  const connection = await getLatestQboConnection();
  if (!connection || connection.status !== "connected" || connection.disconnectedAt) {
    return NextResponse.json({ ok: true, idle: true, reason: "not_connected" });
  }
  await queueScheduledQboCdcRun({ realmId: connection.realmId });
  return postHandler(request);
}

export const GET = withApiMetrics("qbo_sync_worker_get", getHandler);
