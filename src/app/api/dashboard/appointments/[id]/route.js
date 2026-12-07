import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { NextResponse } from "next/server";

import { getActiveStaffSession } from "@/lib/staff-session";
import { enrichAppointmentForViewer } from "@/lib/appointments-dashboard-insights";
import { getAppointmentSlotLoadCount, getDashboardAppointmentById } from "@/lib/appointments-store";

async function getHandler(_request, { params }) {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  const capabilities = await getStaffDashboardCapabilities(session.user);
  if (!capabilities.canReadMarketing) return NextResponse.json({ error: "Marketing read access is required." }, { status: 403 });


  const resolvedParams = await params;
  const id = String(resolvedParams?.id || "").trim();
  if (!id) {
    return NextResponse.json({ error: "Appointment id is required." }, { status: 400 });
  }

  const appointment = await getDashboardAppointmentById({ appointmentId: id });
  if (!appointment) {
    return NextResponse.json({ error: "Appointment not found." }, { status: 404 });
  }

  const sameSlotLoad = await getAppointmentSlotLoadCount({
    scheduledStartAtUtc: appointment.scheduledStartAtUtc,
  });

  const enriched = enrichAppointmentForViewer({
    appointment,
    viewerRole: session.user.role,
    sameSlotLoad,
    now: new Date(),
  });

  return NextResponse.json({
    ok: true,
    appointment: enriched,
  });
}

const aclOriginalGET = getHandler;


export const GET = withPageAcl("/api/dashboard/appointments/[id]", "GET", aclOriginalGET);
