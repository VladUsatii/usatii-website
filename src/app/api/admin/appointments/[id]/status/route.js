import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { appointmentStatusPatchSchema } from "@/lib/appointments-schema";
import { updateAppointmentStatus } from "@/lib/appointments-store";

import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";

async function patchHandler(request, { params }) {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  const capabilities = await getStaffDashboardCapabilities(session.user);
  if (!capabilities.canWriteLeads) {
    return NextResponse.json({ error: "This account does not have lead write access." }, { status: 403 });
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = appointmentStatusPatchSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid appointment status payload." },
      { status: 400 },
    );
  }

  const resolvedParams = await params;
  const appointmentId = String(resolvedParams?.id || "").trim();
  if (!appointmentId) {
    return NextResponse.json({ error: "Appointment id is required." }, { status: 400 });
  }

  try {
    const appointment = await updateAppointmentStatus({
      appointmentId,
      status: parsed.data.status,
      declinedReason: parsed.data.declinedReason,
      internalNotes: parsed.data.internalNotes,
      actorUserId: session.user.id,
    });

    return NextResponse.json({
      ok: true,
      appointment,
    });
  } catch (error) {
    const code = String(error?.code || "");
    if (code === "APPOINTMENT_NOT_FOUND") {
      return NextResponse.json({ error: "Appointment not found." }, { status: 404 });
    }
    if (code === "APPOINTMENT_STATUS_INVALID") {
      return NextResponse.json({ error: "Invalid appointment status payload." }, { status: 400 });
    }
    if (code === "APPOINTMENT_SLOT_CONFLICT") {
      return NextResponse.json({ error: "This slot is already confirmed by another appointment." }, { status: 409 });
    }

    return NextResponse.json({ error: "Unable to update appointment status." }, { status: 500 });
  }
}

const aclOriginalPATCH = patchHandler;

export const PATCH = withPageAcl("/api/admin/appointments/[id]/status", "PATCH", aclOriginalPATCH);
