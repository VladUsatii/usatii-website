import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { getActiveStaffSession } from "@/lib/staff-session";
import { z } from "zod";


import { createLmsCourse, listLmsCourses } from "@/lib/lms-store";
import { canAuthorLmsCourses } from "@/app/api/admin/lms/_auth";

const createCourseSchema = z
  .object({
    title: z.string().trim().min(1).max(250),
    description: z.string().trim().max(3000).optional().default(""),
    imageUrl: z.string().trim().max(1500).optional().default(""),
    imageAlt: z.string().trim().max(300).optional().default(""),
    lessons: z.array(z.any()).min(1),
  })
  .strict();

async function getHandler() {
  const session = await getActiveStaffSession();
  if (!(await canAuthorLmsCourses(session, { readOnly: true }))) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const items = await listLmsCourses({ limit: 500 });
  return NextResponse.json({ ok: true, items });
}

async function postHandler(request) {
  const session = await getActiveStaffSession();
  if (!(await canAuthorLmsCourses(session))) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = createCourseSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid course payload." }, { status: 400 });
  }

  try {
    const course = await createLmsCourse({
      title: parsed.data.title,
      description: parsed.data.description,
      imageUrl: parsed.data.imageUrl,
      imageAlt: parsed.data.imageAlt,
      lessons: parsed.data.lessons,
      actorUserId: session.user.id,
    });

    return NextResponse.json({ ok: true, course });
  } catch (error) {
    const code = String(error?.code || "");
    if (code.startsWith("LMS_COURSE_INVALID") || code.startsWith("LMS_COURSE_INVALID_LESSON") || code.startsWith("LMS_COURSE_INVALID_QUIZ")) {
      return NextResponse.json({ error: String(error?.message || "Invalid course payload.") }, { status: 400 });
    }

    return NextResponse.json({ error: "Unable to create course." }, { status: 500 });
  }
}

const aclOriginalGET = getHandler;
const aclOriginalPOST = postHandler;

export const GET = withPageAcl("/api/admin/lms/courses", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/admin/lms/courses", "POST", aclOriginalPOST);
