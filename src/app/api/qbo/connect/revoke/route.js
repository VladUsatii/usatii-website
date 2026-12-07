import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { qboErrorMetadata } from "@/lib/qbo/errors";
import { revokeQboToken } from "@/lib/qbo/oauth";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { getLatestQboConnection, getRunningQboSyncRun, markQboConnectionDisconnected } from "@/lib/qbo/store";

async function postHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canManageConnection) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const connection = await getLatestQboConnection({ includeDecryptedTokens: true });
  if (!connection || connection.status !== "connected" || connection.disconnectedAt) {
    return NextResponse.json({ error: "QuickBooks is not connected." }, { status: 409 });
  }

  const payload = await request.json().catch(() => ({}));
  const confirmedRealmId = String(payload?.realmId || "").trim();
  if (payload?.confirmDisconnect !== true || confirmedRealmId !== connection.realmId) {
    return NextResponse.json({
      error: "Disconnect requires explicit confirmation for the active QuickBooks company.",
    }, { status: 400 });
  }

  const runningSync = await getRunningQboSyncRun({ realmId: connection.realmId });
  if (runningSync) {
    return NextResponse.json({
      error: "QuickBooks cannot be disconnected while an import or sync is running.",
      syncRun: runningSync,
    }, { status: 409 });
  }

  let revokeError = null;
  try {
    await revokeQboToken({ token: connection.refreshToken || connection.accessToken });
  } catch (error) {
    revokeError = qboErrorMetadata(error, "Unable to revoke token.");
  }

  const disconnected = await markQboConnectionDisconnected({
    connectionId: connection.id,
    actorUserId: session.user.id,
    reason: revokeError ? "revoke_failed_marked_disconnected" : "manual",
  });
  return NextResponse.json({ ok: !revokeError, connection: disconnected, revokeError });
}

const aclOriginalPOST = withApiMetrics("qbo_connect_revoke_post", postHandler);

export const POST = withPageAcl("/api/qbo/connect/revoke", "POST", aclOriginalPOST);
