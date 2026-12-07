import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { customerActor, customerError } from "@/lib/customers-route";
import { listCalendarPrincipals, listCustomerAppointmentConflicts } from "@/lib/customers-store";
import { listActiveStaffUsers } from "@/lib/staff-users";
import { calendarAccessFor, redactCalendarAppointment } from "@/lib/calendar-policy";
import { googleConnectionForUser } from "@/lib/google-calendar-sync";
import { getCustomerForActor } from "@/lib/government-project-access";
import { listWebsiteCalendarAppointments } from "@/lib/website-calendar-appointments";

async function aclOriginalGET(request) {
  const actor = await customerActor();
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const params = request.nextUrl.searchParams;
    const [customerItems, websiteItems, people, principals, googleConnection] = await Promise.all([
      listCustomerAppointmentConflicts({
        assignee: params.get("assignee") || "",
        from: params.get("from"),
        to: params.get("to"),
        excludeEntryId: params.get("excludeEntryId") || null,
      }),
      listWebsiteCalendarAppointments({ from: params.get("from"), to: params.get("to") }),
      listActiveStaffUsers(),
      listCalendarPrincipals(),
      googleConnectionForUser(actor.id),
    ]);
    const rawItems = [...customerItems, ...websiteItems];
    const customerAccess = new Map(await Promise.all(
      [...new Set(rawItems.map((item) => item.customerId).filter(Boolean))]
        .map(async (customerId) => [String(customerId), Boolean(await getCustomerForActor(customerId, actor))]),
    ));
    const viewer = people.find((person) => String(person.id) === String(actor.id)) || actor;
    const items = rawItems
      .filter((appointment) => !appointment.customerId || customerAccess.get(String(appointment.customerId)))
      .map((appointment) => redactCalendarAppointment(appointment, calendarAccessFor({ viewer, appointment, people })))
      .filter(Boolean);
    return NextResponse.json({
      ok: true,
      items,
      people: people.map(({ passwordHash: _passwordHash, ...person }) => person),
      principals,
      viewer,
      googleConnection,
    });
  } catch (error) {
    return customerError(error);
  }
}

export const GET = withPageAcl("/api/dashboard/customers/appointments/availability", "GET", aclOriginalGET);
