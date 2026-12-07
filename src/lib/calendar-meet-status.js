export function googleMeetWarning(appointment, sync = {}) {
  if (appointment?.metadata?.meetingType !== "google_meet" || appointment.metadata.googleMeetUrl) return "";
  if (sync?.reason === "not_configured") return "Event saved without a Google Meet link: Google Calendar is not configured for this website. An administrator must finish the Google Calendar setup.";
  if (sync?.reason === "company_not_connected") return "Event saved without a Google Meet link: an administrator must connect the company Google Calendar once, then save the event again.";
  if (sync?.results?.some((result) => result.error)) return "Event saved without a Google Meet link: Google Calendar sync failed. Check the company Google Calendar connection and try again.";
  if (appointment.metadata.googleMeetStatus === "failure") return "Event saved, but Google could not create the Meet link. Check the company account's Google Meet access and try again.";
  return "Event saved, but Google is still preparing the Meet link. Refresh the calendar shortly to check again.";
}
