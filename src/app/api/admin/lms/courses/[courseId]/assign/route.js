import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { getActiveStaffSession } from "@/lib/staff-session";
import { z } from "zod";


import { assignLmsCourseToEmployees } from "@/lib/lms-store";
import { isActiveAdminSession } from "@/app/api/admin/lms/_auth";

const assignSchema = z
  .object({
    employeeUserIds: z.array(z.string().trim().min(1)).min(1),
    dueDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  })
  .strict();

async function postHandler(request, { params }) {
  const session = await getActiveStaffSession();
  if (!isActiveAdminSession(session)) {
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

  const parsed = assignSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid assignment payload." }, { status: 400 });
  }

  try {
    const assignments = await assignLmsCourseToEmployees({
      courseId,
      employeeUserIds: parsed.data.employeeUserIds,
      dueDate: parsed.data.dueDate ?? null,
      actorUserId: session.user.id,
    });

    return NextResponse.json({ ok: true, assignments });
  } catch (error) {
    const code = String(error?.code || "");
    if (code === "LMS_COURSE_NOT_FOUND") {
      return NextResponse.json({ error: "Course not found." }, { status: 404 });
    }
    if (code === "LMS_COURSE_NOT_PUBLISHED") {
      return NextResponse.json({ error: String(error?.message || "Course must be published before assignment.") }, { status: 409 });
    }
    if (code.startsWith("LMS_ASSIGN_INVALID")) {
      return NextResponse.json({ error: String(error?.message || "Invalid assignment payload.") }, { status: 400 });
    }

    return NextResponse.json({ error: "Unable to assign course." }, { status: 500 });
  }
}

const aclOriginalPOST = postHandler;

export const POST = withPageAcl("/api/admin/lms/courses/[courseId]/assign", "POST", aclOriginalPOST);
