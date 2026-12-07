import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { getActiveStaffSession } from "@/lib/staff-session";


import { listLmsAssignmentsForAdmin } from "@/lib/lms-store";
import { isActiveAdminSession } from "@/app/api/admin/lms/_auth";

async function getHandler() {
  const session = await getActiveStaffSession();
  if (!isActiveAdminSession(session)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const items = await listLmsAssignmentsForAdmin({ limit: 1000 });
  return NextResponse.json({ ok: true, items });
}

const aclOriginalGET = getHandler;

export const GET = withPageAcl("/api/admin/lms/assignments", "GET", aclOriginalGET);
