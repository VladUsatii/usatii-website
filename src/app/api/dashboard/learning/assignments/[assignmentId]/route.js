import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";

import { getActiveStaffSession } from "@/lib/staff-session";
import { findLmsAssignmentForEmployee } from "@/lib/lms-store";

async function getHandler(_request, { params }) {
  const session = await getActiveStaffSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const resolvedParams = await params;
  const assignmentId = String(resolvedParams?.assignmentId || "").trim();
  if (!assignmentId) {
    return NextResponse.json({ error: "Assignment id is required." }, { status: 400 });
  }

  const item = await findLmsAssignmentForEmployee({
    assignmentId,
    employeeUserId: session.user.id,
    includeAttempts: true,
  });

  if (!item) {
    return NextResponse.json({ error: "Assignment not found." }, { status: 404 });
  }

  return NextResponse.json({ ok: true, item });
}

const aclOriginalGET = getHandler;

export const GET = withPageAcl("/api/dashboard/learning/assignments/[assignmentId]", "GET", aclOriginalGET);
