import { calendarActor as customerActor } from "@/lib/calendar-actor";
import { googleMeetWarning } from "@/lib/calendar-meet-status";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { customerError } from "@/lib/customers-route";
import { cancelAppointmentAndNotify, cancelAppointmentDeliveries, scheduleAppointmentDeliveries } from "@/lib/customer-appointment-delivery";
import { deleteCalendarAppointment, getCalendarAppointment, getCustomer, listCalendarChangeRequests, listCalendarPrincipals, listCalendarRsvps, updateCalendarAppointment } from "@/lib/customers-store";
import { canDecideCalendarAppointment, calendarAccessFor, redactCalendarAppointment } from "@/lib/calendar-policy";
import { listActiveStaffUsers } from "@/lib/staff-users";
import { syncAppointmentToGoogle } from "@/lib/google-calendar-sync";
import { getCustomerForActor } from "@/lib/government-project-access";

async function context(id) {
  const sessionActor = await customerActor();
  if (!sessionActor) return null;
  const [people, principals, appointment] = await Promise.all([listActiveStaffUsers(), listCalendarPrincipals(), getCalendarAppointment(id)]);
  const actor = people.find((person) => String(person.id) === String(sessionActor.id)) || sessionActor;
  const visibleAppointment = appointment?.customerId && !await getCustomerForActor(appointment.customerId, actor) ? null : appointment;
  return { actor, people, principals, appointment: visibleAppointment };
}

async function aclOriginalGET(_request, { params }) {
  const { id } = await params;
  const ctx = await context(id);
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!ctx.appointment) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const access = calendarAccessFor({ viewer: ctx.actor, appointment: ctx.appointment, people: ctx.people });
  const appointment = redactCalendarAppointment(ctx.appointment, access);
  if (!appointment) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const extras = access === "full" ? await Promise.all([listCalendarRsvps(id), canDecideCalendarAppointment(ctx.actor, ctx.appointment) ? listCalendarChangeRequests(id) : []]) : [[], []];
  return NextResponse.json({ ok: true, appointment, rsvps: extras[0], changeRequests: extras[1], canDecide: canDecideCalendarAppointment(ctx.actor, ctx.appointment) });
}

async function aclOriginalPATCH(request, { params }) {
  const { id } = await params;
  const ctx = await context(id);
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!ctx.appointment) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!canDecideCalendarAppointment(ctx.actor, ctx.appointment)) return NextResponse.json({ error: "Submit a change request for this event." }, { status: 403 });
  try {
    const payload = await request.json();
    const visibility = payload?.metadata?.visibility ?? ctx.appointment.metadata?.visibility;
    if (["department", "company"].includes(visibility) && ctx.actor.role !== "admin") return NextResponse.json({ error: "Only admins can change department or company events." }, { status: 403 });
    let appointment = await updateCalendarAppointment(id, payload, ctx.actor.id);
    await cancelAppointmentDeliveries(ctx.appointment.metadata,ctx.appointment.id);
    const customer = appointment.customerId ? await getCustomer(appointment.customerId) : null;
    const googleSync = await syncAppointmentToGoogle(appointment);
    if (googleSync?.appointment) appointment = googleSync.appointment;
    const warnings = [];
    const meetWarning = googleMeetWarning(appointment, googleSync);
    if (meetWarning) warnings.push(meetWarning);
    const delivery = await scheduleAppointmentDeliveries({ entry: appointment, customer, people: ctx.people, principals: ctx.principals, update: true });
    appointment = await updateCalendarAppointment(id, { metadata: { ...appointment.metadata, ...delivery } }, ctx.actor.id);
    if (delivery.deliverySmsStatus === "failed") warnings.push(delivery.deliverySmsError || "SMS delivery failed.");
    if (delivery.deliveryStatus === "failed") warnings.push("Invitation email delivery failed.");
    return NextResponse.json({ ok: true, appointment, warnings });
  } catch (error) {
    return customerError(error);
  }
}

async function aclOriginalDELETE(_request, { params }) {
  const { id } = await params;
  const ctx = await context(id);
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!ctx.appointment) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!canDecideCalendarAppointment(ctx.actor, ctx.appointment)) return NextResponse.json({ error: "Submit a change request for this event." }, { status: 403 });
  const customer = ctx.appointment.customerId ? await getCustomer(ctx.appointment.customerId) : null;
  await cancelAppointmentAndNotify({ entry: ctx.appointment, customer, people: ctx.people, principals: ctx.principals });
  await syncAppointmentToGoogle(ctx.appointment,{deleted:true});
  await deleteCalendarAppointment(id);
  return NextResponse.json({ ok: true });
}

export const GET = withPageAcl("/api/dashboard/calendar/[id]", "GET", aclOriginalGET);

export const PATCH = withPageAcl("/api/dashboard/calendar/[id]", "PATCH", aclOriginalPATCH);

export const DELETE = withPageAcl("/api/dashboard/calendar/[id]", "DELETE", aclOriginalDELETE);
