import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { countUnreadStaffEvents, getStaffAccountChangeLogSnapshotForUser } from "@/lib/staff-account-security";

async function getHandler(request) {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  if (request.nextUrl.searchParams.get("count") === "1") {
    return NextResponse.json({ ok: true, unreadCount: await countUnreadStaffEvents(session.user.id) });
  }
  const snapshot = await getStaffAccountChangeLogSnapshotForUser({
    userId: session.user.id,
    limit: 100,
  });

  return NextResponse.json({
    ok: true,
    unreadCount: snapshot.unreadCount,
    items: snapshot.items,
  });
}

export const GET = withApiMetrics("account_change_log_get", getHandler);
