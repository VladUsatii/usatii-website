import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { QBO_CDC_ENTITY_TYPES } from "@/lib/qbo/constants";
import { runQboCdcSweep } from "@/lib/qbo/client";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { createQboSyncRun, getLatestQboConnection, recordQboAuditEvent } from "@/lib/qbo/store";

async function postHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canRunSync) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const connection = await getLatestQboConnection();
  if (!connection || connection.status !== "connected") {
    return NextResponse.json({ error: "QuickBooks is not connected." }, { status: 409 });
  }

  const payload = await request.json().catch(() => ({}));
  const requestedEntities = Array.isArray(payload?.entityTypes) ? payload.entityTypes.map(String) : [];
  const invalidEntities = requestedEntities.filter((entityType) => !QBO_CDC_ENTITY_TYPES.includes(entityType));
  if (invalidEntities.length) {
    return NextResponse.json({
      error: `QuickBooks CDC does not support entity types: ${invalidEntities.join(", ")}.`,
    }, { status: 400 });
  }
  const entityTypes = requestedEntities.length
    ? requestedEntities
    : QBO_CDC_ENTITY_TYPES;
  const lookbackDays = Math.max(1, Math.min(30, Number(payload?.lookbackDays) || 1));
  const executeNow = Boolean(payload?.executeNow);
  let changedSince = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000).toISOString();
  if (payload?.changedSince) {
    const requestedChangedSince = new Date(payload.changedSince);
    const timestamp = requestedChangedSince.getTime();
    const earliestAllowed = Date.now() - 30 * 24 * 60 * 60 * 1000;
    if (Number.isNaN(timestamp) || timestamp < earliestAllowed || timestamp > Date.now()) {
      return NextResponse.json({
        error: "changedSince must be a valid timestamp within the last 30 days.",
      }, { status: 400 });
    }
    changedSince = requestedChangedSince.toISOString();
  }

  const run = await createQboSyncRun({
    realmId: connection.realmId,
    jobType: "qbo.cdcSweep",
    status: executeNow ? "running" : "pending",
    entityTypes,
    requestedByUserId: session.user.id,
    source: "manual",
    metadata: {
      lookbackDays,
      changedSince,
      queuedOnly: !executeNow,
    },
  });

  if (executeNow) {
    const result = await runQboCdcSweep({
      runId: run.id,
      actorUserId: session.user.id,
      entityTypes,
      changedSince,
    });
    return NextResponse.json({ ok: true, run: result.run, imported: result }, { status: 200 });
  }

  await recordQboAuditEvent({
    actorUserId: session.user.id,
    action: "qbo.cdc_queue",
    realmId: connection.realmId,
    metadata: { entityTypes, changedSince },
  });
  return NextResponse.json({ ok: true, run }, { status: 202 });
}

const aclOriginalPOST = withApiMetrics("qbo_sync_cdc_post", postHandler);

export const POST = withPageAcl("/api/qbo/sync/cdc", "POST", aclOriginalPOST);
