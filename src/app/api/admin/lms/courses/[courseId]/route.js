import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { getActiveStaffSession } from "@/lib/staff-session";
import { z } from "zod";

import { deleteLmsCourse, findLmsCourseById, updateLmsCourse } from "@/lib/lms-store";
import { canAuthorLmsCourses } from "@/app/api/admin/lms/_auth";

const updateCourseSchema = z
  .object({
    title: z.string().trim().min(1).max(250).optional(),
    description: z.string().trim().max(3000).optional(),
    imageUrl: z.string().trim().max(1500).optional(),
    imageAlt: z.string().trim().max(300).optional(),
    lessons: z.array(z.any()).min(1).optional(),
  })
  .strict();

async function getHandler(_request, { params }) {
  const session = await getActiveStaffSession();
  if (!(await canAuthorLmsCourses(session, { readOnly: true }))) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const resolvedParams = await params;
  const courseId = String(resolvedParams?.courseId || "").trim();
  if (!courseId) {
    return NextResponse.json({ error: "Course id is required." }, { status: 400 });
  }

  const course = await findLmsCourseById(courseId);
  if (!course) {
    return NextResponse.json({ error: "Course not found." }, { status: 404 });
  }

  return NextResponse.json({ ok: true, course });
}

async function patchHandler(request, { params }) {
  const session = await getActiveStaffSession();
  if (!(await canAuthorLmsCourses(session))) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const resolvedParams = await params;
  const courseId = String(resolvedParams?.courseId || "").trim();
  if (!courseId) {
    return NextResponse.json({ error: "Course id is required." }, { status: 400 });
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = updateCourseSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid course payload." }, { status: 400 });
  }

  try {
    const course = await updateLmsCourse({
      courseId,
      patch: parsed.data,
      actorUserId: session.user.id,
    });

    return NextResponse.json({ ok: true, course });
  } catch (error) {
    const code = String(error?.code || "");
    if (code === "LMS_COURSE_NOT_FOUND") {
      return NextResponse.json({ error: "Course not found." }, { status: 404 });
    }
    if (code.startsWith("LMS_COURSE_INVALID")) {
      return NextResponse.json({ error: String(error?.message || "Invalid course payload.") }, { status: 400 });
    }

    return NextResponse.json({ error: "Unable to update course." }, { status: 500 });
  }
}

async function deleteHandler(_request, { params }) {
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
    const deletedCourse = await deleteLmsCourse({
      courseId,
      actorUserId: session.user.id,
    });
    return NextResponse.json({ ok: true, deletedCourse });
  } catch (error) {
    const code = String(error?.code || "");
    if (code === "LMS_COURSE_NOT_FOUND") {
      return NextResponse.json({ error: "Course not found." }, { status: 404 });
    }
    if (code === "LMS_COURSE_DELETE_HAS_ASSIGNMENTS") {
      return NextResponse.json(
        { error: String(error?.message || "Course cannot be deleted while assignments exist.") },
        { status: 409 },
      );
    }

    return NextResponse.json({ error: "Unable to delete course." }, { status: 500 });
  }
}

const aclOriginalGET = getHandler;
const aclOriginalPATCH = patchHandler;
const aclOriginalDELETE = deleteHandler;

export const GET = withPageAcl("/api/admin/lms/courses/[courseId]", "GET", aclOriginalGET);

export const PATCH = withPageAcl("/api/admin/lms/courses/[courseId]", "PATCH", aclOriginalPATCH);

export const DELETE = withPageAcl("/api/admin/lms/courses/[courseId]", "DELETE", aclOriginalDELETE);
