import { findStaffUserById } from "@/lib/staff-users";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { createStaffAccountChangeLog } from "@/lib/staff-account-security";

async function aclOriginalPOST(request) {
  const session = await getActiveStaffSession();
  if (!session) return Response.json({ error: "Unauthorized." }, { status: 401 });

  const payload = await request.json().catch(() => ({}));
  const targetUserId = String(payload?.targetUserId || "").trim();
  if (!/^\d+$/.test(targetUserId) || targetUserId === String(session.user.id) || !await findStaffUserById(targetUserId)) {
    return Response.json({ error: "Choose another active team member." }, { status: 400 });
  }

  const actorName = String(session.user.name || session.user.email || "A teammate");
  const notification = await createStaffAccountChangeLog({
    targetUserId,
    actorUserId: session.user.id,
    eventType: "collaboration_wave",
    summary: `${actorName} waved at you.`,
    fieldDiff: { source: "dashboard_presence" },
  });
  if (!notification) return Response.json({ error: "Unable to send wave." }, { status: 404 });
  return Response.json({ ok: true });
}


export const POST = withPageAcl("/api/dashboard/collaboration/wave", "POST", aclOriginalPOST);
