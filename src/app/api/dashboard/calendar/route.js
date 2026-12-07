import { calendarActor as customerActor } from "@/lib/calendar-actor";
import { parseIcsEvents } from "@/lib/ics-calendar";
import { googleMeetWarning } from "@/lib/calendar-meet-status";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { customerError } from "@/lib/customers-route";
import { createEntry, getCustomer, listCalendarAppointments, listCalendarPrincipals } from "@/lib/customers-store";
import { listActiveStaffUsers } from "@/lib/staff-users";
import { calendarAccessFor, redactCalendarAppointment } from "@/lib/calendar-policy";
import { scheduleAppointmentDeliveries } from "@/lib/customer-appointment-delivery";
import { googleConnectionForUser, syncAppointmentToGoogle } from "@/lib/google-calendar-sync";
import { getCustomerForActor } from "@/lib/government-project-access";

async function context() {
  const actor = await customerActor();
  if (!actor) return null;
  const [people, principals] = await Promise.all([listActiveStaffUsers(), listCalendarPrincipals()]);
  return { actor: people.find((person) => String(person.id) === String(actor.id)) || actor, people, principals };
}

async function aclOriginalGET(request) {
  const ctx = await context();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const from = request.nextUrl.searchParams.get("from");
    const to = request.nextUrl.searchParams.get("to");
    const rawItems = await listCalendarAppointments({ from, to });
    const customerAccess = new Map(await Promise.all([...new Set(rawItems.map((item) => item.customerId).filter(Boolean))].map(async (customerId) => [String(customerId), Boolean(await getCustomerForActor(customerId, ctx.actor))])));
    const items = rawItems.filter((appointment) => !appointment.customerId || customerAccess.get(String(appointment.customerId))).map((appointment) => redactCalendarAppointment(appointment, calendarAccessFor({ viewer: ctx.actor, appointment, people: ctx.people }))).filter(Boolean);
    const googleConnection = await googleConnectionForUser(ctx.actor.id).catch(() => ({ connected: false, lastError: "Unable to check Google Calendar connection." }));
    return NextResponse.json({ ok: true, items, googleConnection, people: ctx.people.map(({ passwordHash: _passwordHash, ...person }) => person), principals: ctx.principals, viewer: ctx.actor });
  } catch (error) {
    return customerError(error);
  }
}

async function aclOriginalPOST(request) {
  const ctx = await context();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const payload = await request.json();
    if (typeof payload.previewIcs === "string") {
      if (payload.previewIcs.length > 2_000_000) return NextResponse.json({ error: "Choose an .ics file under 2 MB." }, { status: 413 });
      return NextResponse.json({ events: parseIcsEvents(payload.previewIcs, typeof payload.timezone === "string" ? payload.timezone : "UTC") });
    }
    if (payload.customerId && !await getCustomerForActor(payload.customerId, ctx.actor)) return NextResponse.json({ error: "Customer not found." }, { status: 404 });
    const visibility = payload?.metadata?.visibility || "personal";
    if (["department", "company"].includes(visibility) && ctx.actor.role !== "admin") return NextResponse.json({ error: "Only admins can create department or company events." }, { status: 403 });
    const metadata = { ...payload.metadata, ownerIds: [String(ctx.actor.id)], decisionMakerIds: [], participantIds: [], principalIds: [], ownerPrincipalIds: [], participantPrincipalIds: [] };
    const { customerId, ...entryPayload } = payload;
    let appointment = await createEntry(customerId || null, { ...entryPayload, assignee: ctx.actor.name || "", metadata, type: "appointment" }, ctx.actor.id);
    const customer = appointment.customerId ? await getCustomer(appointment.customerId) : null;
    const googleSync = await syncAppointmentToGoogle(appointment);
    if (googleSync?.appointment) appointment = googleSync.appointment;
    const warnings = [];
    const meetWarning = googleMeetWarning(appointment, googleSync);
    if (meetWarning) warnings.push(meetWarning);
    const delivery = await scheduleAppointmentDeliveries({ entry: appointment, customer, people: ctx.people, principals: ctx.principals });
    appointment = await (await import("@/lib/customers-store")).updateCalendarAppointment(appointment.id, { metadata: { ...appointment.metadata, ...delivery } }, ctx.actor.id);
    if (delivery.deliverySmsStatus === "failed") warnings.push(delivery.deliverySmsError || "SMS delivery failed.");
    if (delivery.deliveryStatus === "failed") warnings.push("Invitation email delivery failed.");
    return NextResponse.json({ ok: true, appointment, warnings }, { status: 201 });
  } catch (error) {
    return customerError(error);
  }
}

export const GET = withPageAcl("/api/dashboard/calendar", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/calendar", "POST", aclOriginalPOST);
