import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";

import { getActiveStaffSession } from "@/lib/staff-session";
import { listLmsAssignmentsForEmployee } from "@/lib/lms-store";

async function getHandler(request) {
  const session = await getActiveStaffSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const items = await listLmsAssignmentsForEmployee({ employeeUserId: session.user.id });
  const term=request?.nextUrl?.searchParams.get("q")?.trim().toLowerCase();
  if(term)return NextResponse.json({items:items.filter(row=>row.course.title.toLowerCase().includes(term)).slice(0,8).map(row=>({id:row.id,title:row.course.title}))});
  return NextResponse.json({ ok: true, items });
}

const aclOriginalGET = getHandler;

export const GET = withPageAcl("/api/dashboard/learning/assignments", "GET", aclOriginalGET);
