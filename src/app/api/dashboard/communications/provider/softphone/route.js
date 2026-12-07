import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { canAccessCommunicationsInbox, getCommunicationsPermissions } from "@/lib/communications/permissions";
import { resolveCommunicationsProvider } from "@/lib/communications/provider";
import { getDefaultInbox, getInboxById } from "@/lib/communications/store";

async function getHandler(request) {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const capabilities = await getStaffDashboardCapabilities(session.user);
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities });
  if (!permissions.canRead) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const inboxId = String(request.nextUrl.searchParams.get("inboxId") || "").trim();
  const inbox = inboxId ? await getInboxById(inboxId) : (await getDefaultInbox());
  if (!canAccessCommunicationsInbox({ user: session.user, inbox })) return NextResponse.json({ error: "Inbox access required." }, { status: 403 });
  const providerState = resolveCommunicationsProvider({
    providerName: inbox?.provider || "",
    user: session.user,
  });

  return NextResponse.json({
    ok: true,
    inbox,
    provider: {
      name: providerState.providerName,
      supportsVoiceDial: Boolean(providerState.supportsVoiceDial),
      supportsSmsSend: Boolean(providerState.supportsSmsSend),
      supportsWebhook: Boolean(providerState.supportsWebhook),
      supportsBrowserSoftphone: Boolean(providerState.supportsBrowserSoftphone),
      softphone: providerState.softphone || { enabled: false },
      availableProviders: providerState.availableProviders || ["asterisk", "manual", "mock"],
      defaultPhoneNumber: providerState.defaultPhoneNumber || "",
      callCenterConfig: providerState.callCenterConfig || {},
      callEventWebhook: providerState.callEventWebhook || null,
      upstreamSources: providerState.upstreamSources || {},
    },
  });
}

const aclOriginalGET = withApiMetrics("dashboard_communications_provider_softphone_get", getHandler);

export const GET = withPageAcl("/api/dashboard/communications/provider/softphone", "GET", aclOriginalGET);
