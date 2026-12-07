import "server-only";
import { z } from "zod";
import { dashboardRouteOperation } from "./dashboard-route-operation";
import { getCalendarChangeAccess } from "@/lib/calendar-change-access";

const appointmentId = z.string().regex(/^\d+$/);
const dateTime = z.iso.datetime({ offset: true });
const reviewUrl = "https://usatii.com/dashboard/?tab=appointments-calendar";

async function requireCalendarDecision(user, id) {
  const access = await getCalendarChangeAccess(user, id);
  const { getCustomerForActor } = await import("@/lib/government-project-access");
  if (!access?.canDecide || access.appointment.customerId &&
      !await getCustomerForActor(access.appointment.customerId, user, { write: true })) {
    throw Object.assign(new Error("You do not have permission to change this event."), { status: 403, preExecution: true });
  }
  return access.appointment;
}

export const calendarOperations = {
  propose_calendar_event_deletion: dashboardRouteOperation("appointments-calendar", "Review permanently removing a Calendar event and sending cancellation updates. For crew dispatches use the Installer tools.", {
    routePath: "/api/dashboard/calendar/[id]", load: () => import("@/app/api/dashboard/calendar/[id]/route"),
    method: "DELETE", review: true, params: { id: appointmentId }, query: { expectedUpdatedAt: dateTime },
    async authorize({ user }, { id, expectedUpdatedAt }) {
      const appointment = await requireCalendarDecision(user, id);
      if (appointment.metadata?.dispatchId || +new Date(appointment.updatedAt) !== +new Date(expectedUpdatedAt)) {
        throw Object.assign(new Error("Read the current event again, or manage its linked dispatch in Installers."), { status: 409, preExecution: true });
      }
    },
  }),
  review_calendar_change_request: dashboardRouteOperation("appointments-calendar", "Review an existing Calendar change request. Approval applies the saved change and updates notifications.", {
    routePath: "/api/dashboard/calendar/change-requests/[requestId]",
    load: () => import("@/app/api/dashboard/calendar/change-requests/[requestId]/route"),
    method: "PATCH", review: true, params: { requestId: appointmentId },
    body: z.strictObject({ status: z.enum(["approved", "declined"]) }),
    async authorize({ user }, { requestId }) {
      const { getCalendarChangeRequest } = await import("@/lib/customers-store");
      const target = await getCalendarChangeRequest(requestId);
      if (target?.status !== "pending") {
        throw Object.assign(new Error("Choose a pending change request you can review."), { status: 403, preExecution: true });
      }
      await requireCalendarDecision(user, target.appointmentId);
    },
  }),
  read_company_calendar_connection: dashboardRouteOperation("appointments-calendar", "Read the shared Google Calendar connection and sync status.", {
    routePath: "/api/google-calendar/connect", load: () => import("@/app/api/google-calendar/connect/route"),
  }),
  open_company_calendar_connection: {
    page: "appointments-calendar", write: true,
    description: "Open Calendar for the authorized employee to connect the shared Google account in the browser.",
    args: z.strictObject({}),
    async run() { return { url: reviewUrl }; },
  },
  list_calendar_change_requests: {
    page: "appointments-calendar",
    description: "Read change requests for an event you have permission to decide on.",
    args: z.strictObject({ appointmentId }),
    async run({ user }, args) {
      const access = await getCalendarChangeAccess(user, args.appointmentId);
      if (!access?.canDecide) throw Object.assign(new Error("Calendar change requests are unavailable for this event."), { code: "AI_TOOL_FORBIDDEN" });
      const { listCalendarChangeRequests } = await import("@/lib/customers-store");
      return { changeRequests: await listCalendarChangeRequests(args.appointmentId), reviewUrl };
    },
  },
  request_calendar_time_change: {
    page: "appointments-calendar",
    write: true,
    description: "Request a new start or end time for a calendar event you can view in full. Its decision-maker must review the request before the event changes.",
    args: z.strictObject({
      appointmentId, startsAt: dateTime.optional(), endsAt: dateTime.optional(),
      explanation: z.string().trim().max(2000).default(""),
    }),
    async run({ user }, { appointmentId: id, startsAt, endsAt, explanation }) {
      const access = await getCalendarChangeAccess(user, id);
      if (!access) throw Object.assign(new Error("Calendar event not found."), { code: "NOT_FOUND" });
      if (access.canDecide) throw new Error("Use the calendar update proposal for an event you can edit directly.");
      const start = Date.parse(startsAt ?? access.appointment.startsAt);
      const end = Date.parse(endsAt ?? access.appointment.endsAt);
      if ((!startsAt && !endsAt) || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
        throw new Error("Supply a time change with an end time after the start time.");
      }
      const patch = { ...(startsAt && { startsAt }), ...(endsAt && { endsAt }) };
      const { createCalendarChangeRequest } = await import("@/lib/customers-store");
      return { changeRequest: await createCalendarChangeRequest(id, user.id, { patch, explanation }), reviewUrl };
    },
  },
};
