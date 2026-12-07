// Stable preference keys are shared by iOS, MCP, and the delivery paths.
const sections = [
  ["communications", "Calls and Messages", [
    ["incoming_calls", "Incoming calls"], ["messages", "Text messages"], ["voicemail", "Voicemails"],
    ["call_mentions", "Call mentions"], ["follow_ups", "Follow-up assignments"],
    ["conversation_assignments", "Conversation assignments"], ["communications_updates", "Other communications updates"],
  ]],
  ["permits", "Permits", [["permit_correspondence", "City correspondence"]]],
  ["workflow", "Work Flow", [["workflow_mentions", "Mentions"], ["workflow_updates", "Other workflow updates"]]],
  ["dispatch", "Installer Scheduling", [
    ["dispatch_changes", "Schedule changes and announcements"], ["dispatch_reminders", "Upcoming dispatch reminders"],
    ["dispatch_replies", "Dispatch replies"], ["dispatch_mentions", "Dispatch mentions"],
    ["dispatch_acknowledgments", "Crew acknowledgments"], ["dispatch_progress", "Crew progress updates"],
    ["dispatch_missing_ack", "Missing crew acknowledgments"], ["dispatch_job_updates", "Job updates"],
  ]],
  ["time", "Timecard", [["employee_clock", "Employee clock activity"], ["installer_clock", "Installer clock activity"], ["timecard_payments", "Timecard payment updates"]]],
  ["customers", "Customers", [["customer_assignments", "Customer assignments"]]],
  ["appointments", "Appointments", [["appointment_updates", "Appointments and booking requests"]]],
  ["leads", "Leads", [["lead_updates", "New leads and inquiries"]]],
  ["liveChat", "Live Chat", [["live_chat_updates", "Website chat messages"]]],
  ["inventory", "Inventory", [["inventory_updates", "Inventory updates"]]],
  ["measure", "Measure", [
    ["measure_review", "Review requests"], ["measure_recapture", "Recapture requests"],
    ["measure_ready", "Completed measurements"], ["measure_updates", "Other measurement updates"],
  ]],
  ["learning", "Academy", [["academy_due", "Assignment reminders"], ["learning_updates", "Other Academy updates"]]],
  ["library", "Library", [["library_updates", "New files and Library updates"], ["library_signatures", "Signature requests completed"]]],
  ["ai", "REBUILDIT AI", [["ai_updates", "Assistant replies"]]],
  ["collaboration", "Collaboration", [["collaboration_waves", "Waves from teammates"]]],
  ["admin", "Administration", [
    ["admin_reentry", "Account reentry approvals"], ["admin_permissions", "Permission changes"], ["admin_updates", "Other admin updates"],
  ]],
  ["account", "Account", [
    ["account_security", "Security alerts"], ["account_updates", "Other account updates"], ["test_push", "Test notifications"],
  ]],
].map(([id, label, types]) => ({ id, label, types: types.map(([id, label]) => ({ id, label })) }));

const installerTypes = new Set(["dispatch_changes", "dispatch_reminders", "dispatch_replies", "dispatch_mentions"]);

export function pushPreferenceSections(kind) {
  const dispatch = sections.find(({ id }) => id === "dispatch");
  if (kind === "installer") {
    return [{ ...dispatch, types: dispatch.types.filter(({ id }) => installerTypes.has(id)) }];
  }
  return sections.map(section => section === dispatch
    ? { ...dispatch, types: dispatch.types.filter(({ id }) => id !== "dispatch_reminders") }
    : section);
}

export function isPushPreferenceKey(kind, key) {
  return key === "all" || pushPreferenceSections(kind).some(({ id, types }) =>
    key === id || types.some(type => type.id === key));
}

const eventTypes = new Map(Object.entries({
  auth: ["account", "account_security"],
  mobile_notification_test: ["account", "test_push"],
  admin_reentry_approved: ["admin", "admin_reentry"],
  admin_permissions_updated: ["admin", "admin_permissions"],
  communication_message_received: ["communications", "messages"],
  communication_voicemail_received: ["communications", "voicemail"],
  communication_call_mention: ["communications", "call_mentions"],
  communication_follow_up_assigned: ["communications", "follow_ups"],
  communication_conversation_assigned: ["communications", "conversation_assignments"],
  library_file_signed: ["library", "library_signatures"],
  permit_correspondence: ["permits", "permit_correspondence"],
  workflow_assignment: ["workflow", "workflow_mentions"],
  workflow_mention: ["workflow", "workflow_mentions"],
  installer_dispatch: ["dispatch", "dispatch_changes"],
  installer_job_update: ["dispatch", "dispatch_job_updates"],
  installer_clock_in: ["time", "installer_clock"],
  installer_clock_out: ["time", "installer_clock"],
  employee_clock_in: ["time", "employee_clock"],
  employee_clock_out: ["time", "employee_clock"],
  timecard_paypal_due: ["time", "timecard_payments"],
  timecard_paypal_paid: ["time", "timecard_payments"],
  customer_assigned: ["customers", "customer_assignments"],
  measure_review_needed: ["measure", "measure_review"],
  measure_recapture_requested: ["measure", "measure_recapture"],
  measure_ready: ["measure", "measure_ready"],
  measure_retry_completed: ["measure", "measure_ready"],
  academy_assignment_due: ["learning", "academy_due"],
  collaboration_wave: ["collaboration", "collaboration_waves"],
}));

const fallbackTypes = new Map(sections.map(({ id, types }) => [
  id, types.find(type => type.id === `${id}_updates`)?.id ?? types[0].id,
]));
fallbackTypes.set("liveChat", "live_chat_updates");
fallbackTypes.set("auth", "account_security");

export function mobileAlertPreference({ sourceType, category }) {
  return eventTypes.get(sourceType) ??
    [category === "auth" || !fallbackTypes.has(category) ? "account" : category, fallbackTypes.get(category) ?? "account_updates"];
}

export function dispatchAlertPreference({ event_key: key = "", title, dispatch_id: id }) {
  let type = "dispatch_changes";
  if (key.startsWith("reminder:")) type = "dispatch_reminders";
  else if (key.startsWith("missing-ack:")) type = "dispatch_missing_ack";
  else if (key.startsWith("reply:")) type = title === "You were mentioned" ? "dispatch_mentions" : "dispatch_replies";
  else if (key.includes(":acknowledge:")) type = "dispatch_acknowledgments";
  else if (key.includes(":progress:")) type = "dispatch_progress";
  else if (!id) type = "dispatch_job_updates";
  return ["dispatch", type];
}

export const incomingCallPreference = ["communications", "incoming_calls"];

export function pushMuteKeys([section, type]) {
  return ["all", section, type];
}
