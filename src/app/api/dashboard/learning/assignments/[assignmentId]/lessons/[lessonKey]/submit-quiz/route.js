import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";

import { getActiveStaffSession } from "@/lib/staff-session";
import { submitLmsLessonQuiz } from "@/lib/lms-store";

const quizSubmissionSchema = z
  .object({
    answers: z
      .array(
        z.object({
          questionId: z.string().trim().min(1).max(120),
          selectedOptionIds: z.array(z.string().trim().min(1).max(120)).default([]),
        }),
      )
      .default([]),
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

  let payload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = quizSubmissionSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid quiz payload." }, { status: 400 });
  }

  try {
    const item = await submitLmsLessonQuiz({
      assignmentId,
      lessonKey,
      employeeUserId: session.user.id,
      answers: parsed.data.answers,
    });

    return NextResponse.json({ ok: true, item });
  } catch (error) {
    const code = String(error?.code || "");
    if (code === "LMS_ASSIGNMENT_NOT_FOUND" || code === "LMS_LESSON_NOT_FOUND") {
      return NextResponse.json({ error: String(error?.message || "Not found.") }, { status: 404 });
    }
    if (code === "LMS_ATTEMPT_REQUIRED") {
      return NextResponse.json({ error: "Lesson attempt is required." }, { status: 409 });
    }

    return NextResponse.json({ error: "Unable to submit quiz." }, { status: 500 });
  }
}

const aclOriginalPOST = postHandler;

export const POST = withPageAcl("/api/dashboard/learning/assignments/[assignmentId]/lessons/[lessonKey]/submit-quiz", "POST", aclOriginalPOST);
