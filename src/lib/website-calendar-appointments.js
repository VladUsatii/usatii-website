import "server-only";

import { getDashboardAppointmentsByIds, listDashboardAppointmentCandidates } from "@/lib/appointments-store";

export async function listWebsiteCalendarAppointments({ from, to } = {}) {
  const fromDate = from ? new Date(from).toISOString().slice(0, 10) : "";
  const toDate = to ? new Date(to).toISOString().slice(0, 10) : "";
  const { appointments } = await listDashboardAppointmentCandidates({ fromDate, toDate, sort: "scheduled_asc" });
  const active = appointments.filter((item) => !["cancelled", "declined"].includes(String(item.status || "").toLowerCase()));
  const fullRows = await getDashboardAppointmentsByIds(active.map((item) => item.id));
  return fullRows.map((item) => {
    const name = [item.firstName, item.lastName].filter(Boolean).join(" ").trim() || "Website visitor";
    const address = item.locationInput || [item.address1, item.address2, item.city, item.state, item.zipCode].filter(Boolean).join(", ");
    return {
      id: `website-${item.id}`,
      seriesEntryId: `website-${item.id}`,
      type: "appointment",
      title: `${name} — ${item.serviceCategory || "Website appointment"}`,
      body: [item.helpTopic, item.mobilePhone, item.email].filter(Boolean).join(" · "),
      status: item.status || "pending",
      startsAt: item.scheduledStartAtUtc,
      endsAt: new Date(new Date(item.scheduledStartAtUtc).getTime() + 60 * 60 * 1000).toISOString(),
      customerId: null,
      assignee: "Sales",
      metadata: {
        source: "website_scheduling",
        websiteAppointmentId: item.id,
        visibility: "company",
        category: "meeting",
        meetingType: "customer_site",
        location: address || "",
        timezone: item.timezone || "America/Los_Angeles",
      },
    };
  });
}
