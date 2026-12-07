import "server-only";
import { z } from "zod";
import { canAccessCommunicationsInbox } from "@/lib/communications/permissions";
import { boundedLimit, dashboardRouteOperation, jsonFields, optionalText, recordId, text } from "./dashboard-route-operation";

const route = (description, config) => dashboardRouteOperation("communications", description, config);
const admin = ({ user }) => user.role === "admin";
const accounts = () => import("@/app/api/dashboard/communications/accounts/route");
const contacts = () => import("@/app/api/dashboard/communications/contacts/route");
const contact = () => import("@/app/api/dashboard/communications/contacts/[contactId]/route");
const contactCustomer = () => import("@/app/api/dashboard/communications/contacts/[contactId]/customer/route");
const inboxes = () => import("@/app/api/dashboard/communications/inboxes/route");
const calls = () => import("@/app/api/dashboard/communications/calls/[callId]/route");
const recordings = () => import("@/app/api/dashboard/communications/calls/[callId]/recording/route");
const reports = () => import("@/app/api/dashboard/communications/analytics/reports/route");
const blocklist = () => import("@/app/api/dashboard/communications/blocklist/route");
const callTags = () => import("@/app/api/dashboard/communications/call-tags/route");
const fields = () => import("@/app/api/dashboard/communications/custom-fields/route");
const greetings = () => import("@/app/api/dashboard/communications/inboxes/[inboxId]/greetings/route");
const callParams = { callId: recordId };
const contactParams = { contactId: recordId };
const inboxParams = { inboxId: recordId };
const threadParams = { threadId: recordId };
const list = { search: optionalText(), limit: boundedLimit, cursor: z.number().int().nonnegative().optional() };
const datetime = z.iso.datetime({ offset: true }).optional();
const analytics = {
  startAt: datetime, endAt: datetime, inboxId: recordId.optional(), userId: recordId.optional(),
  direction: z.enum(["inbound", "outbound"]).optional(), tag: optionalText(), outcome: optionalText(),
  team: optionalText(), contactPropertyKey: optionalText(), contactPropertyValue: optionalText(),
};
const contactFields = {
  name: text(180), company: optionalText(180), role: optionalText(180), phone: optionalText(60), email: optionalText(180),
  address: optionalText(250), accessScope: z.enum(["everyone", "private", "specific_users"]).optional(),
  status: z.enum(["new", "active", "dormant", "blocked", "archived"]).optional(),
  priority: z.enum(["low", "normal", "high", "urgent"]).optional(), tags: z.array(text(40)).max(100).optional(),
  relationshipOwnerUserId: recordId.nullable().optional(), accountId: recordId.nullable().optional(),
  customPropertiesJson: jsonFields.optional(), callerIdentityJson: jsonFields.optional(),
};
const inboxFields = {
  name: text(140), emoji: optionalText(6), phoneNumber: optionalText(60), provider: optionalText(80),
  assignedUserIds: z.array(recordId).max(100).optional(),
};
const tagFields = { name: text(80), description: optionalText(300), detectionPrompt: optionalText(500) };
const fieldFields = {
  key: optionalText(60), label: text(180), fieldType: z.enum(["text", "textarea", "select", "number", "date", "email", "phone"]).optional(),
  optionsJson: z.array(text(80)).max(100).optional(), isRequired: z.boolean().optional(), isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(5000).optional(),
};

function forbidden(message) {
  throw Object.assign(new Error(message), { status: 403 });
}

async function checkInbox({ user }, { inboxId }) {
  const { getInboxById } = await import("@/lib/communications/store");
  if (!canAccessCommunicationsInbox({ user, inbox: await getInboxById(inboxId) })) forbidden("Inbox access required.");
}

async function checkConversation(context, { body, expectedPhone }) {
  const { user } = context;
  const { getThreadById, getContactById, canUserAccessCommunicationThread } = await import("@/lib/communications/store");
  const thread = await getThreadById(body.threadId);
  if (!thread || String(thread.contactId) !== body.contactId || String(thread.inboxId) !== body.inboxId) {
    forbidden("The contact and inbox must match the selected conversation.");
  }
  await checkInbox(context, body);
  if (!admin(context) && !await canUserAccessCommunicationThread({ threadId: body.threadId, userId: user.id, write: true })) {
    forbidden("Conversation write access required.");
  }
  if (expectedPhone) {
    const recipient = await getContactById(body.contactId);
    if (!recipient || (recipient.phoneE164 || recipient.phone) !== expectedPhone) {
      throw Object.assign(new Error("The recipient number changed. Review the conversation again."), { status: 409 });
    }
  }
}

const conversation = { contactId: recordId, threadId: recordId, inboxId: recordId };
const adminWrite = ({ user, pages }) => user.role === "admin" && pages.communications?.write === true;

export const communicationsOperations = {
  list_communication_inboxes: route("List Communications inboxes available to the signed-in employee.", { path: "/inboxes", load: inboxes }),
  list_communication_accounts: route("List Communications contact accounts.", { path: "/accounts", load: accounts }),
  create_communication_account: route("Create a Communications contact account.", {
    path: "/accounts", load: accounts, method: "POST",
    body: z.strictObject({ name: text(180), domain: optionalText(180), website: optionalText(240), address: optionalText(250), notes: optionalText(4000) }),
  }),
  list_communication_contacts: route("List and paginate Communications contacts.", { path: "/contacts", load: contacts, query: list }),
  read_communication_contact: route("Read a Communications contact, timeline and duplicate candidates. Full timeline is limited to admins.", {
    path: "/contacts/[contactId]", load: contact, params: contactParams, eligible: admin,
  }),
  create_communication_contact: route("Create a Communications contact.", {
    path: "/contacts", load: contacts, method: "POST", body: z.strictObject(contactFields),
  }),
  update_communication_contact: route("Update a Communications contact's identity, relationship owner, status, tags or custom fields.", {
    path: "/contacts/[contactId]", load: contact, params: contactParams, method: "PATCH",
    body: z.object(contactFields).partial().strict(),
  }),
  find_communication_contact_duplicates: route("Find candidate duplicate contacts for review.", {
    path: "/contacts/duplicates", load: () => import("@/app/api/dashboard/communications/contacts/duplicates/route"), query: { search: optionalText(), limit: boundedLimit },
  }),
  propose_communication_contact_merge: route("Merge exact source contacts into a target contact.", {
    path: "/contacts/merge", load: () => import("@/app/api/dashboard/communications/contacts/merge/route"), method: "POST", review: true,
    body: z.strictObject({ targetContactId: recordId, sourceContactIds: z.array(recordId).min(1).max(50) }),
  }),
  propose_communication_contact_import: route("Import contact rows from CSV. Existing contacts may be updated.", {
    path: "/contacts/import", load: () => import("@/app/api/dashboard/communications/contacts/import/route"), method: "POST", review: true,
    body: z.strictObject({ csvText: text(60000) }),
  }),
  export_communication_contacts: route("Export the Communications directory as CSV.", {
    path: "/contacts/export", load: () => import("@/app/api/dashboard/communications/contacts/export/route"), response: "download",
  }),
  find_communication_contact_customer: route("Find Customer records matching a Communications contact.", {
    path: "/contacts/[contactId]/customer", load: contactCustomer, params: contactParams,
    eligible: ({ pages }) => pages.customers?.view === true && pages.communications?.write === true,
  }),
  link_communication_contact_customer: route("Link a contact to a Customer record, or find or create a matching record when no customer ID is supplied.", {
    path: "/contacts/[contactId]/customer", load: contactCustomer, params: contactParams, method: "POST",
    eligible: ({ pages }) => pages.customers?.write === true,
    body: z.strictObject({ customerId: recordId.optional() }),
  }),
  create_communication_thread: route("Open a conversation in an accessible inbox for a contact or phone number.", {
    path: "/threads", load: () => import("@/app/api/dashboard/communications/threads/route"), method: "POST",
    body: z.strictObject({ inboxId: recordId, contactId: recordId.optional(), assignedToUserId: recordId.optional(),
      recipientName: optionalText(180), recipientPhone: text(60).optional() }),
    authorize: (context, { body }) => checkInbox(context, body),
  }),
  update_communication_thread_assignment: route("Assign, unassign, or mark a conversation read.", {
    path: "/threads/[threadId]", load: () => import("@/app/api/dashboard/communications/threads/[threadId]/route"),
    params: threadParams, method: "PATCH",
    body: z.strictObject({ markRead: z.boolean().optional(), assignedToUserId: recordId.nullable().optional(), assignedTeamKey: optionalText(80).nullable().optional() }),
  }),
  propose_communication_thread_members: route("Replace the conversation's member access list.", {
    path: "/threads/[threadId]", load: () => import("@/app/api/dashboard/communications/threads/[threadId]/route"),
    params: threadParams, method: "PATCH", review: true,
    body: z.strictObject({ members: z.array(z.strictObject({ userId: recordId, canRead: z.boolean(), canWrite: z.boolean() })).max(100) }),
  }),
  draft_communication_message: route("Draft a reply using the existing Communications drafting workflow. Nothing is sent.", {
    path: "/threads/[threadId]/draft", load: () => import("@/app/api/dashboard/communications/threads/[threadId]/draft/route"),
    params: threadParams, method: "POST", response: "draft",
    body: z.strictObject({ instruction: optionalText(2000), draft: optionalText(6000), history: z.array(text(2000)).max(8).optional() }),
  }),
  propose_communication_message: route("Send an SMS in the selected conversation. Supply the exact phone number from the contact.", {
    path: "/messages", load: () => import("@/app/api/dashboard/communications/messages/route"), method: "POST", review: true,
    query: { expectedPhone: text(60) }, body: z.strictObject({ ...conversation, body: text(6000) }), authorize: checkConversation,
    requestBody: ({ body, expectedPhone }) => ({ ...body, expectedRecipientPhone: expectedPhone }),
    select: ({ provider, message, thread }) => ({ provider, message, threadId: thread?.id }),
  }),
  propose_communication_outbound_call: route("Request a provider call to the selected contact. Supply the exact phone number from the contact.", {
    path: "/provider/call", load: () => import("@/app/api/dashboard/communications/provider/call/route"), method: "POST", review: true,
    query: { expectedPhone: text(60) }, body: z.strictObject(conversation), authorize: checkConversation,
    requestBody: ({ body, expectedPhone }) => ({ ...body, toNumber: expectedPhone }),
    select: ({ provider, call, thread }) => ({ provider, call, threadId: thread?.id }),
  }),
  log_communication_call: route("Log an already completed call in an existing conversation.", {
    path: "/calls", load: () => import("@/app/api/dashboard/communications/calls/route"), method: "POST", authorize: checkConversation,
    body: z.strictObject({ ...conversation, direction: z.enum(["inbound", "outbound"]).optional(), startedAt: datetime, endedAt: datetime,
      durationSeconds: z.number().min(0).max(172800).optional(), notes: optionalText(20000), transcriptText: optionalText(40000),
      summaryText: optionalText(14000), nextSteps: z.array(text(300)).max(100).optional() }),
  }),
  update_communication_call: route("Update an accessible call's notes, transcript, summary, tags, callback, or assignment, or regenerate its summary.", {
    path: "/calls/[callId]", load: calls, method: "PATCH", params: callParams,
    body: z.strictObject({ notes: optionalText(20000), transcriptText: optionalText(40000), summaryText: optionalText(14000),
      nextSteps: z.array(text(300)).max(100).optional(), tags: z.array(text(80)).max(30).optional(),
      assignedToUserId: recordId.nullable().optional(), assignedTeamKey: optionalText(80),
      callbackStatus: z.enum(["none", "needed", "scheduled", "resolved"]).optional(),
      callbackDueAt: z.iso.datetime().nullable().optional(), regenerateSummary: z.boolean().optional(),
      transcriptSegments: z.array(z.strictObject({ id: optionalText(80), speakerId: text(80), speakerName: text(120),
        startSeconds: z.number().nonnegative(), endSeconds: z.number().nonnegative(), text: text(4000) })).max(4000).optional(),
      intelligence: z.strictObject({ sentiment: optionalText(40), outcome: optionalText(120),
        objections: z.array(text(240)).max(20).optional(), topics: z.array(text(120)).max(30).optional(),
        coachingMarkers: z.array(z.strictObject({ label: text(120), startSeconds: z.number().nonnegative().optional(), note: optionalText(500) })).max(30).optional() }).optional() }),
  }),
  open_communication_call_recording: route("Open the audio for an accessible call recording.", {
    path: "/calls/[callId]/recording", load: recordings, params: callParams, response: "download",
  }),
  propose_communication_recording_removal: route("Permanently remove the saved call audio. The inbox retention settings determine whether the transcript is also removed.", {
    path: "/calls/[callId]/recording", load: recordings, method: "DELETE", params: callParams, review: true, eligible: admin,
  }),
  list_communication_blocklist: route("List blocked numbers.", { path: "/blocklist", load: blocklist }),
  block_communication_number: route("Block an exact phone number or contact from outbound calls and texts.", {
    path: "/blocklist", load: blocklist, method: "POST",
    body: z.strictObject({ contactId: recordId.optional(), phoneNumber: text(60).optional(), reason: optionalText(500) }),
  }),
  unblock_communication_number: route("Unblock a phone number by its blocklist row ID.", {
    path: "/blocklist", load: blocklist, method: "DELETE", body: z.strictObject({ blockId: recordId }),
  }),
  read_communication_presence: route("Read staff Communications presence and your own availability preference.", {
    path: "/presence", load: () => import("@/app/api/dashboard/communications/presence/route"),
  }),
  list_communication_activity: route("Read Communications activity for the signed-in employee, or workspace activity as an admin.", {
    path: "/activity", load: () => import("@/app/api/dashboard/communications/activity/route"),
    query: { scope: z.enum(["my", "all"]).default("my"), range: optionalText(20), filter: optionalText(80), limit: boundedLimit, cursor: list.cursor },
    authorize: (context, { scope }) => { if (scope === "all" && !admin(context)) forbidden("Workspace activity requires admin access."); },
  }),
  read_communication_analytics: route("Read workspace call analytics and filters as a Communications administrator.", {
    path: "/analytics", load: () => import("@/app/api/dashboard/communications/analytics/route"), query: analytics, eligible: admin,
  }),
  export_communication_analytics: route("Get the authenticated workspace call analytics CSV download.", {
    path: "/analytics/export", load: () => import("@/app/api/dashboard/communications/analytics/export/route"), query: analytics, response: "download", eligible: admin,
  }),
  read_communication_provider_finance: route("Read the Communications provider balance and call costs.", {
    path: "/analytics/provider-finance", load: () => import("@/app/api/dashboard/communications/analytics/provider-finance/route"), eligible: admin,
  }),
  list_communication_report_schedules: route("List Communications analytics report schedules.", {
    path: "/analytics/reports", load: reports, eligible: adminWrite,
  }),
  propose_communication_report_schedule: route("Create or delete a recurring analytics report and review its exact recipient list.", {
    path: "/analytics/reports", load: reports, method: "POST", eligible: admin, review: true,
    body: z.discriminatedUnion("action", [
      z.strictObject({ action: z.literal("create"), name: text(140), cadence: z.enum(["daily", "weekly", "monthly"]), recipients: z.array(z.email()).min(1).max(20), filters: jsonFields.optional() }),
      z.strictObject({ action: z.literal("delete"), id: recordId }),
    ]),
  }),
  list_communication_call_tags: route("List Communications call tags.", { path: "/call-tags", load: callTags }),
  create_communication_call_tag: route("Create a call tag with optional detection guidance.", {
    path: "/call-tags", load: callTags, method: "POST", eligible: admin, body: z.strictObject({ ...tagFields, color: optionalText(30) }),
  }),
  update_communication_call_tag: route("Update or deactivate a call tag.", {
    path: "/call-tags", load: callTags, method: "PATCH", eligible: admin,
    body: z.strictObject({ ...tagFields, name: optionalText(80), id: recordId, isActive: z.boolean().optional() }),
  }),
  list_communication_custom_fields: route("List Communications contact custom field definitions.", { path: "/custom-fields", load: fields }),
  create_communication_custom_field: route("Create a Communications contact custom field.", {
    path: "/custom-fields", load: fields, method: "POST", eligible: admin, body: z.strictObject(fieldFields),
  }),
  update_communication_custom_field: route("Update or deactivate a Communications contact custom field.", {
    path: "/custom-fields/[fieldId]", load: () => import("@/app/api/dashboard/communications/custom-fields/[fieldId]/route"),
    method: "PATCH", eligible: admin, params: { fieldId: recordId }, body: z.object(fieldFields).partial().strict(),
  }),
  create_communication_inbox: route("Create a Communications inbox and assign users.", {
    path: "/inboxes", load: inboxes, method: "POST", eligible: admin, body: z.strictObject(inboxFields),
  }),
  propose_communication_inbox_update: route("Change an inbox's routing, assignments, recording, voicemail, or retention settings.", {
    path: "/inboxes", load: inboxes, method: "PATCH", eligible: admin, review: true,
    body: z.strictObject({ ...inboxFields, name: optionalText(140), inboxId: recordId, callSettings: z.strictObject({
      recordingEnabled: z.boolean().optional(), transcriptionEnabled: z.boolean().optional(), voicemailEnabled: z.boolean().optional(),
      recordingRetentionDays: z.number().int().min(1).max(3650).optional(), deleteTranscriptsWithRecording: z.boolean().optional(),
      callbackSlaMinutes: z.number().int().min(1).max(10080).optional(),
    }).optional() }),
  }),
  propose_communication_inbox_deletion: route("Delete a Communications inbox using its exact ID.", {
    path: "/inboxes", load: inboxes, method: "DELETE", eligible: admin, review: true, body: z.strictObject(inboxParams),
  }),
  list_communication_voicemail_greetings: route("List voicemail greetings for an accessible inbox.", {
    path: "/inboxes/[inboxId]/greetings", load: greetings, params: inboxParams, authorize: checkInbox,
  }),
  open_communication_voicemail_greeting: route("Open saved voicemail greeting audio for an accessible inbox.", {
    path: "/inboxes/[inboxId]/greetings/[greetingId]/audio", load: () => import("@/app/api/dashboard/communications/inboxes/[inboxId]/greetings/[greetingId]/audio/route"),
    params: { ...inboxParams, greetingId: recordId }, authorize: checkInbox, response: "download",
  }),
  upload_communication_voicemail_greeting: route("Presign or finalize a voicemail greeting audio upload.", {
    path: "/inboxes/[inboxId]/greetings", load: greetings, method: "POST", params: inboxParams, eligible: admin,
    body: z.discriminatedUnion("action", [
      z.strictObject({ action: z.literal("presign"), fileName: text(240), contentType: z.string().regex(/^audio\//).max(160), sizeBytes: z.number().int().positive().max(25 * 1024 * 1024) }),
      z.strictObject({ action: z.literal("complete"), name: text(140), objectKey: z.string().startsWith("audio/greetings/").max(2000),
        contentType: z.string().regex(/^audio\//).max(160), sizeBytes: z.number().int().positive().max(25 * 1024 * 1024), durationSeconds: z.number().min(0).max(3600).optional() }),
    ]),
  }),
  propose_communication_voicemail_change: route("Activate or delete a saved voicemail greeting.", {
    path: "/inboxes/[inboxId]/greetings", load: greetings, method: "POST", params: inboxParams, eligible: admin, review: true,
    body: z.strictObject({ action: z.enum(["activate", "delete"]), greetingId: recordId }),
  }),
  open_communication_softphone: {
    page: "communications",
    description: "Open Communications to answer calls or use the microphone and live audio controls.",
    args: z.strictObject({}),
    async run() { return { url: "https://usatii.com/dashboard/?tab=communications" }; },
  },
  set_my_communication_availability: {
    page: "communications", write: true,
    description: "Set your own Communications availability or custom status.",
    args: z.strictObject({ status: z.enum(["available", "away", "dnd"]), customStatusText: optionalText(120) }),
    async run({ user }, input) {
      const { setCommunicationAvailabilityPreference } = await import("@/lib/communications/store");
      return { preference: await setCommunicationAvailabilityPreference({ ...input, userId: user.id }) };
    },
  },
};
