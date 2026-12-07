import "server-only";
import { calendarAccessFor, canDecideCalendarAppointment } from "@/lib/calendar-policy";
import { getCalendarAppointment } from "@/lib/customers-store";
import { getCustomerForActor } from "@/lib/government-project-access";
import { listActiveStaffUsers } from "@/lib/staff-users";

export async function getCalendarChangeAccess(actor, appointmentId) {
  const [appointment, people] = await Promise.all([getCalendarAppointment(appointmentId), listActiveStaffUsers()]);
  if (!appointment || (appointment.customerId && !await getCustomerForActor(appointment.customerId, actor))) {
    return null;
  }
  const viewer = people.find(person => String(person.id) === String(actor.id)) || actor;
  if (calendarAccessFor({ viewer, appointment, people }) !== "full") return null;
  return { appointment, canDecide: canDecideCalendarAppointment(viewer, appointment) };
}
