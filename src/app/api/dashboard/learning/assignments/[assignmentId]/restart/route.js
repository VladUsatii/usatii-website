import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";

import { restartLmsAssignment } from "@/lib/lms-store";
import { getActiveStaffSession } from "@/lib/staff-session";

async function postHandler(_request, { params }) {
  const session = await getActiveStaffSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const resolvedParams = await params;
  const assignmentId = String(resolvedParams?.assignmentId || "").trim();
  if (!assignmentId) {
    return NextResponse.json({ error: "Assignment id is required." }, { status: 400 });
  }

  try {
    const assignment = await restartLmsAssignment({
      assignmentId,
      employeeUserId: session.user.id,
    });

    return NextResponse.json({ ok: true, assignment });
  } catch (error) {
    if (String(error?.code || "") === "LMS_ASSIGNMENT_NOT_FOUND") {
      return NextResponse.json({ error: "Assignment not found." }, { status: 404 });
    }

    return NextResponse.json({ error: "Unable to restart assignment." }, { status: 500 });
  }
}

const aclOriginalPOST = postHandler;

export const POST = withPageAcl("/api/dashboard/learning/assignments/[assignmentId]/restart", "POST", aclOriginalPOST);
