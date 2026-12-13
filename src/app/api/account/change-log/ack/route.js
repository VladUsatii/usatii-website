import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { acknowledgeStaffAccountChangeLogsForUser } from "@/lib/staff-account-security";

async function postHandler() {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const acknowledged = await acknowledgeStaffAccountChangeLogsForUser({
    userId: session.user.id,
  });

  return NextResponse.json({
    ok: true,
    acknowledged,
  });
}

export const POST = withApiMetrics("account_change_log_ack_post", postHandler);
