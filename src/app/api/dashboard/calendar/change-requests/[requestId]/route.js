import { calendarActor } from "@/lib/calendar-actor";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { customerError } from "@/lib/customers-route";
import {
  getCalendarAppointment, getCalendarChangeRequest, getCustomer, listCalendarPrincipals,
  reviewCalendarChangeRequest, updateCalendarAppointment,
} from "@/lib/customers-store";
import { canDecideCalendarAppointment } from "@/lib/calendar-policy";
import { cancelAppointmentDeliveries, scheduleAppointmentDeliveries } from "@/lib/customer-appointment-delivery";
import { listActiveStaffUsers } from "@/lib/staff-users";
import { syncAppointmentToGoogle } from "@/lib/google-calendar-sync";

const conflict = () => NextResponse.json({ error: "This change request has already been reviewed." }, { status: 409 });

async function aclOriginalPATCH(request, { params }) {
  const actor = await calendarActor();
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const { requestId } = await params;
    const { status } = await request.json().catch(() => ({}));
    if (!["approved", "declined"].includes(status)) return NextResponse.json({ error: "Invalid change request decision." }, { status: 400 });
    const target = await getCalendarChangeRequest(requestId);
    if (!target) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (target.status !== "pending") return conflict();
    const appointment = await getCalendarAppointment(target.appointmentId);
    if (!appointment || !canDecideCalendarAppointment(actor, appointment)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (status === "declined") {
      const changeRequest = await reviewCalendarChangeRequest(requestId, actor.id, status);
      return changeRequest ? NextResponse.json({ ok: true, changeRequest }) : conflict();
    }
    if (["department", "company"].includes(target.requestedPatch?.metadata?.visibility) && actor.role !== "admin") {
      return NextResponse.json({ error: "Only admins can approve department or company visibility." }, { status: 403 });
    }
    let updated = await updateCalendarAppointment(appointment.id, target.requestedPatch, actor.id, { changeRequestId: requestId });
    if (!updated) return conflict();
    const changeRequest = await getCalendarChangeRequest(requestId);

    try {
      await cancelAppointmentDeliveries(appointment.metadata, appointment.id);
      const [people, principals, customer] = await Promise.all([
        listActiveStaffUsers(), listCalendarPrincipals(), updated.customerId ? getCustomer(updated.customerId) : null,
      ]);
      const delivery = await scheduleAppointmentDeliveries({ entry: updated, customer, people, principals, update: true });
      updated = await updateCalendarAppointment(updated.id, { metadata: { ...updated.metadata, ...delivery } }, actor.id);
      await syncAppointmentToGoogle(updated);
    } catch {
      return NextResponse.json({ ok: true, changeRequest, warning: "The event was updated, but notification or calendar sync needs attention." });
    }
    return NextResponse.json({ ok: true, changeRequest });
  } catch (error) {
    return customerError(error);
  }
}

export const PATCH = withPageAcl("/api/dashboard/calendar/change-requests/[requestId]", "PATCH", aclOriginalPATCH);
