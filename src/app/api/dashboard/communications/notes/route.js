import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { createNote } from "@/lib/communications/store";

const createNoteSchema = z.object({
  contactId: z.string().trim().min(1),
  threadId: z.string().trim().min(1).optional(),
  body: z.string().trim().min(1).max(8000),
  attachments: z.array(z.unknown()).optional().default([]),
});

async function postHandler(request) {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const capabilities = await getStaffDashboardCapabilities(session.user);
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities });
  if (!permissions.canWrite) {
    return NextResponse.json({ error: "Write access required." }, { status: 403 });
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = createNoteSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid note payload." }, { status: 400 });
  }

  try {
    const note = await createNote({
      contactId: parsed.data.contactId,
      threadId: parsed.data.threadId || null,
      body: parsed.data.body,
      attachments: parsed.data.attachments,
      authorUserId: session.user.id,
    });

    return NextResponse.json({
      ok: true,
      note,
    });
  } catch (error) {
    if (String(error?.code || "") === "NOTE_INVALID_PAYLOAD") {
      return NextResponse.json({ error: "Invalid note payload." }, { status: 400 });
    }
    return NextResponse.json({ error: "Unable to create note." }, { status: 500 });
  }
}

const aclOriginalPOST = withApiMetrics("dashboard_communications_notes_post", postHandler);

export const POST = withPageAcl("/api/dashboard/communications/notes", "POST", aclOriginalPOST);
