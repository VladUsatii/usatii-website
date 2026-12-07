import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";

import { getActiveStaffSession } from "@/lib/staff-session";
import { startLmsLessonAttempt } from "@/lib/lms-store";

const startAttemptBodySchema = z
  .object({
    forceNewAttempt: z.boolean().optional(),
  })
  .strict();

async function postHandler(request, { params }) {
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

  let forceNewAttempt = false;
  try {
    const payload = await request.json();
    const parsed = startAttemptBodySchema.safeParse(payload);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid request payload." }, { status: 400 });
    }
    forceNewAttempt = Boolean(parsed.data.forceNewAttempt);
  } catch {
    forceNewAttempt = false;
  }

  try {
    const item = await startLmsLessonAttempt({
      assignmentId,
      lessonKey,
      employeeUserId: session.user.id,
      forceNewAttempt,
    });

    return NextResponse.json({ ok: true, item });
  } catch (error) {
    const code = String(error?.code || "");
    if (code === "LMS_ASSIGNMENT_NOT_FOUND" || code === "LMS_LESSON_NOT_FOUND") {
      return NextResponse.json({ error: String(error?.message || "Not found.") }, { status: 404 });
    }
    if (code === "LMS_LESSON_LOCKED") {
      return NextResponse.json({ error: "Lesson is still locked." }, { status: 409 });
    }
    if (code === "LMS_LESSON_ALREADY_COMPLETED") {
      return NextResponse.json({ error: "Lesson is already completed." }, { status: 409 });
    }

    return NextResponse.json({ error: "Unable to start lesson attempt." }, { status: 500 });
  }
}

const aclOriginalPOST = postHandler;

export const POST = withPageAcl("/api/dashboard/learning/assignments/[assignmentId]/lessons/[lessonKey]/start-attempt", "POST", aclOriginalPOST);
