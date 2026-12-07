import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";

import { getActiveStaffSession } from "@/lib/staff-session";
import { updateLmsLessonProgress } from "@/lib/lms-store";

const progressSchema = z
  .object({
    videoWatchedPercent: z.number().min(0).max(100).optional(),
    videoEnded: z.boolean().optional(),
    scrollCompleted: z.boolean().optional(),
    elapsedSeconds: z.number().int().min(0).optional(),
    metadata: z.object({}).passthrough().optional(),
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

  const parsed = progressSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid progress payload." }, { status: 400 });
  }

  try {
    const item = await updateLmsLessonProgress({
      assignmentId,
      lessonKey,
      employeeUserId: session.user.id,
      videoWatchedPercent: parsed.data.videoWatchedPercent,
      videoEnded: parsed.data.videoEnded,
      scrollCompleted: parsed.data.scrollCompleted,
      elapsedSeconds: parsed.data.elapsedSeconds,
      metadata: parsed.data.metadata,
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

    return NextResponse.json({ error: "Unable to update lesson progress." }, { status: 500 });
  }
}

const aclOriginalPOST = postHandler;

export const POST = withPageAcl("/api/dashboard/learning/assignments/[assignmentId]/lessons/[lessonKey]/progress", "POST", aclOriginalPOST);
