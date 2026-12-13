import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { leaveDashboardPresence, touchDashboardPresence } from "@/lib/dashboard-collaboration";

export const dynamic = "force-dynamic";

async function aclOriginalPOST(request) {
  const session = await getActiveStaffSession();
  if (!session) return Response.json({ error: "Unauthorized." }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const connectionId = String(body.connectionId || "").trim();
  if (!connectionId) return Response.json({ error: "A connection ID is required." }, { status: 400 });
  const includePeople = body.heartbeatOnly !== true;
  let people = await touchDashboardPresence({ user: session.user, connectionId, activeTab: body.activeTab, fieldKey: body.fieldKey, includePeople });
  return Response.json({ ok: true, ...(includePeople ? { people } : {}) });
}

async function aclOriginalDELETE(request) {
  const session = await getActiveStaffSession();
  if (!session) return Response.json({ error: "Unauthorized." }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  await leaveDashboardPresence(session.user.id, body.connectionId);
  return Response.json({ ok: true });
}

export const POST = withPageAcl("/api/dashboard/collaboration/presence", "POST", aclOriginalPOST);

export const DELETE = withPageAcl("/api/dashboard/collaboration/presence", "DELETE", aclOriginalDELETE);
