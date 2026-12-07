import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { getActiveStaffSession } from "@/lib/staff-session";


import { publishLmsCourse } from "@/lib/lms-store";
import { canAuthorLmsCourses } from "@/app/api/admin/lms/_auth";

async function postHandler(_request, { params }) {
  const session = await getActiveStaffSession();
  if (!(await canAuthorLmsCourses(session))) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const resolvedParams = await params;
  const courseId = String(resolvedParams?.courseId || "").trim();
  if (!courseId) {
    return NextResponse.json({ error: "Course id is required." }, { status: 400 });
  }

  try {
    const version = await publishLmsCourse({
      courseId,
      actorUserId: session.user.id,
    });

    return NextResponse.json({ ok: true, version });
  } catch (error) {
    const code = String(error?.code || "");
    if (code === "LMS_COURSE_NOT_FOUND") {
      return NextResponse.json({ error: "Course not found." }, { status: 404 });
    }
    if (code.startsWith("LMS_COURSE_INVALID")) {
      return NextResponse.json({ error: String(error?.message || "Invalid course draft.") }, { status: 400 });
    }

    return NextResponse.json({ error: "Unable to publish course." }, { status: 500 });
  }
}

const aclOriginalPOST = postHandler;

export const POST = withPageAcl("/api/admin/lms/courses/[courseId]/publish", "POST", aclOriginalPOST);
