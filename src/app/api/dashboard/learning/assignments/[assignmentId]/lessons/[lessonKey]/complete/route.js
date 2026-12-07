import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";

import { getActiveStaffSession } from "@/lib/staff-session";
import { completeLmsLesson } from "@/lib/lms-store";

async function postHandler(_request, { params }) {
  const session = await getActiveStaffSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const resolvedParams = await params;
  const assignmentId = String(resolvedParams?.assignmentId || "").trim();
  const lessonKey = String(resolvedParams?.lessonKey || "").trim();

  if (!assignmentId || !lessonKey) {
    return NextResponse.json({ error: "Assignment id and lesson key are required." }, { status: 400 });
  }

  try {
    const item = await completeLmsLesson({
      assignmentId,
      lessonKey,
      employeeUserId: session.user.id,
    });

    return NextResponse.json({ ok: true, item });
  } catch (error) {
    const code = String(error?.code || "");
    if (code === "LMS_ASSIGNMENT_NOT_FOUND" || code === "LMS_LESSON_NOT_FOUND") {
      return NextResponse.json({ error: String(error?.message || "Not found.") }, { status: 404 });
    }
    if (code === "LMS_LESSON_GATE_INCOMPLETE") {
      return NextResponse.json({ error: String(error?.message || "Lesson completion requirements not met.") }, { status: 409 });
    }

    return NextResponse.json({ error: "Unable to complete lesson." }, { status: 500 });
  }
}

const aclOriginalPOST = postHandler;

export const POST = withPageAcl("/api/dashboard/learning/assignments/[assignmentId]/lessons/[lessonKey]/complete", "POST", aclOriginalPOST);
