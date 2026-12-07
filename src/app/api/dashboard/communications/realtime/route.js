import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import {
  listActiveCallSnapshots,
} from "@/lib/communications/store";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function text(value, maxLength = 180) {
  return String(value || "").trim().slice(0, maxLength);
}

function readFilters(request) {
  const params = request.nextUrl.searchParams;
  return {
    workspaceId: text(params.get("workspaceId") || params.get("workspace_id") || "usatii", 120) || "usatii",
    inboxId: text(params.get("inboxId") || params.get("inbox_id") || "", 40),
    phoneNumberId: text(params.get("phoneNumberId") || params.get("phone_number_id") || "", 120),
    threadId: text(params.get("threadId") || params.get("thread_id") || "", 40),
    callSessionId: text(params.get("callSessionId") || params.get("call_session_id") || "", 40),
  };
}

async function buildInitialSnapshot(filters) {
  const activeCalls = await listActiveCallSnapshots({
    workspaceId: filters.workspaceId,
    inboxId: filters.inboxId || null,
    limit: 50,
  });
  return {
    workspaceId: filters.workspaceId,
    inboxId: filters.inboxId || null,
    phoneNumberId: filters.phoneNumberId || null,
    threadId: filters.threadId || null,
    callSessionId: filters.callSessionId || null,
    activeCalls,
    generatedAt: new Date().toISOString(),
  };
}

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

  const filters = readFilters(request);

  // Keep this request bounded. An open SSE response pins a Fluid compute
  // instance and its memory for every dashboard tab, even while no calls are
  // changing. Clients perform visibility-aware polling of this snapshot.
  const snapshot = await buildInitialSnapshot(filters);
  return NextResponse.json({ ok: true, snapshot, events: [] });
}

const aclOriginalGET = withApiMetrics("dashboard_communications_realtime_get", getHandler);

export const GET = withPageAcl("/api/dashboard/communications/realtime", "GET", aclOriginalGET);
