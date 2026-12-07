import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { normalizeQboEnvironment } from "@/lib/qbo/constants";
import { buildQboAuthorizationUrl, getQboOAuthConfig } from "@/lib/qbo/oauth";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { createQboOAuthState, getLatestQboConnection, recordQboAuditEvent } from "@/lib/qbo/store";

async function getHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canManageConnection) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const existingConnection = await getLatestQboConnection();
  const reconnect = request.nextUrl.searchParams.get("reconnect") === "1";
  if (!reconnect && existingConnection?.status === "connected" && !existingConnection.disconnectedAt) {
    await recordQboAuditEvent({
      actorUserId: session.user.id,
      action: "qbo.connect_start",
      realmId: existingConnection.realmId,
      result: "blocked",
      metadata: { reason: "already_connected" },
    });
    const dashboardUrl = new URL("/dashboard", request.nextUrl.origin);
    dashboardUrl.searchParams.set("tab", "accounting");
    dashboardUrl.searchParams.set("qbo", "already_connected");
    return NextResponse.redirect(dashboardUrl);
  }

  const config = getQboOAuthConfig();
  if (!config.configured) {
    await recordQboAuditEvent({
      actorUserId: session.user.id,
      action: "qbo.connect_start",
      result: "blocked",
      metadata: { reason: "missing_oauth_config" },
    });
    return NextResponse.json({ error: "QuickBooks OAuth is not configured." }, { status: 400 });
  }

  const environment = normalizeQboEnvironment(request.nextUrl.searchParams.get("environment") || config.environment);
  const returnTo = request.nextUrl.searchParams.get("returnTo") || "/dashboard?tab=accounting";
  let state;
  try {
    state = await createQboOAuthState({
      environment,
      requestedByUserId: session.user.id,
      returnTo,
      expectedRealmId: reconnect ? existingConnection?.realmId : null,
    });
  } catch (error) {
    const quotaExceeded = String(error?.message || "").toLowerCase().includes("quota");
    return NextResponse.json({
      error: quotaExceeded
        ? "The accounting database transfer quota is exhausted. QuickBooks cannot connect until database service is restored."
        : "Unable to initialize QuickBooks authentication.",
      code: quotaExceeded ? "DATABASE_QUOTA_EXCEEDED" : "QBO_OAUTH_STATE_FAILED",
    }, { status: 503 });
  }
  const authorizationUrl = buildQboAuthorizationUrl({ state, environment });
  await recordQboAuditEvent({
    actorUserId: session.user.id,
    action: "qbo.connect_start",
    metadata: { environment },
  });
  return NextResponse.redirect(new URL(authorizationUrl,request.nextUrl.origin));
}

const aclOriginalGET = withApiMetrics("qbo_connect_start_get", getHandler);

export const GET = withPageAcl("/api/qbo/connect/start", "GET", aclOriginalGET);
