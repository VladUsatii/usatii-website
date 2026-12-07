import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { qboErrorMetadata } from "@/lib/qbo/errors";
import { refreshAuthorizedQboConnection } from "@/lib/qbo/client";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { getLatestQboConnection, recordQboAuditEvent } from "@/lib/qbo/store";

async function postHandler() {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canManageConnection) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const connection = await getLatestQboConnection({ includeDecryptedTokens: true });
  if (!connection || connection.status !== "connected") {
    return NextResponse.json({ error: "QuickBooks is not connected." }, { status: 409 });
  }

  try {
    const updated = await refreshAuthorizedQboConnection({
      actorUserId: session.user.id,
      force: true,
    });
    return NextResponse.json({ ok: true, connection: updated });
  } catch (error) {
    await recordQboAuditEvent({
      actorUserId: session.user.id,
      action: "qbo.token_refresh",
      realmId: connection.realmId,
      result: "failed",
      metadata: qboErrorMetadata(error, "QuickBooks token refresh failed."),
    });
    throw error;
  }
}

const aclOriginalPOST = withApiMetrics("qbo_connect_refresh_post", postHandler);

export const POST = withPageAcl("/api/qbo/connect/refresh", "POST", aclOriginalPOST);
