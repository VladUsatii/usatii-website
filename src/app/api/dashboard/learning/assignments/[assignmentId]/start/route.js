import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";

import { getActiveStaffSession } from "@/lib/staff-session";
import { startLmsAssignment } from "@/lib/lms-store";

const startSchema = z
  .object({
    timeZone: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

async function postHandler(request, { params }) {
  const session = await getActiveStaffSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const resolvedParams = await params;
  const assignmentId = String(resolvedParams?.assignmentId || "").trim();
  if (!assignmentId) {
    return NextResponse.json({ error: "Assignment id is required." }, { status: 400 });
  }

  let payload = {};
  try {
    payload = await request.json();
  } catch {
    payload = {};
  }

  const parsed = startSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid start payload." }, { status: 400 });
  }

  try {
    const assignment = await startLmsAssignment({
      assignmentId,
      employeeUserId: session.user.id,
      timeZone: parsed.data.timeZone || null,
    });

    return NextResponse.json({ ok: true, assignment });
  } catch (error) {
    const code = String(error?.code || "");
    if (code === "LMS_ASSIGNMENT_NOT_FOUND") {
      return NextResponse.json({ error: "Assignment not found." }, { status: 404 });
    }

    return NextResponse.json({ error: "Unable to start assignment." }, { status: 500 });
  }
}

const aclOriginalPOST = postHandler;

export const POST = withPageAcl("/api/dashboard/learning/assignments/[assignmentId]/start", "POST", aclOriginalPOST);
