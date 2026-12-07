import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { QBO_CORE_ENTITY_TYPES } from "@/lib/qbo/constants";
import { importQboEntities } from "@/lib/qbo/client";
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
  const mode = String(payload?.mode || "incremental").trim().toLowerCase();
  const executeNow = Boolean(payload?.executeNow);
  const requestedEntities = Array.isArray(payload?.entityTypes) ? payload.entityTypes.map(String) : [];
  const invalidEntities = requestedEntities.filter((entityType) => !QBO_CORE_ENTITY_TYPES.includes(entityType));
  if (invalidEntities.length) {
    return NextResponse.json({
      error: `Unsupported QuickBooks entity types: ${invalidEntities.join(", ")}.`,
    }, { status: 400 });
  }
  const entityTypes = requestedEntities.length
    ? requestedEntities
    : QBO_CORE_ENTITY_TYPES;
  const run = await createQboSyncRun({
    realmId: connection.realmId,
    jobType: mode === "initial" ? "qbo.initialImport" : "qbo.entityImport",
    status: executeNow ? "running" : "pending",
    entityTypes,
    requestedByUserId: session.user.id,
    source: "manual",
    metadata: {
      mode,
      queuedOnly: !executeNow,
    },
  });

  if (executeNow) {
    const result = await importQboEntities({
      runId: run.id,
      actorUserId: session.user.id,
      entityTypes,
      source: mode === "initial" ? "initial_import" : "manual",
      maxPages: Math.max(1, Math.min(50, Number(payload?.maxPages) || 50)),
    });
    return NextResponse.json({ ok: true, run: result.run, imported: result }, { status: 200 });
  }

  await recordQboAuditEvent({
    actorUserId: session.user.id,
    action: "qbo.manual_sync_queue",
    realmId: connection.realmId,
    metadata: { mode, entityTypes },
  });
  return NextResponse.json({ ok: true, run }, { status: 202 });
}

const aclOriginalPOST = withApiMetrics("qbo_sync_manual_post", postHandler);

export const POST = withPageAcl("/api/qbo/sync/manual", "POST", aclOriginalPOST);
