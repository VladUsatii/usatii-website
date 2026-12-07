import "server-only";

import { normalizePhoneToE164 } from "@/lib/communications/normalizePhone";
import { isCommunicationNumberBlocked, listInboxes } from "@/lib/communications/store";
import { sendVoipMsSms } from "@/lib/communications/voipms";
import { sendEmailViaResend } from "@/lib/resend-email";

function text(value, max = 6000) { return String(value ?? "").trim().slice(0, max); }

export function isEligibleWorkFlowSmsInbox(inbox, voiceNumber = process.env.COMMUNICATIONS_DEFAULT_PHONE_NUMBER || "") {
  const number = normalizePhoneToE164(inbox?.phoneNumberE164 || inbox?.phoneNumber || "");
  const protectedVoiceNumber = normalizePhoneToE164(voiceNumber);
  return Boolean(inbox?.id && inbox?.provider === "voipms" && number && (!protectedVoiceNumber || number !== protectedVoiceNumber));
}

export async function listWorkFlowSmsInboxes() {
  return (await listInboxes()).filter((inbox) => isEligibleWorkFlowSmsInbox(inbox)).map((inbox) => ({
    id: inbox.id,
    name: inbox.name,
    phoneNumber: inbox.phoneNumberE164 || inbox.phoneNumber,
    provider: inbox.provider,
  }));
}

export function resolveWorkFlowAutomationValue({ definition = {}, item = null, columns = [], kind } = {}) {
  const literal = text(definition.to || definition.recipient, 500);
  if (literal) return literal;
  const columnId = definition.recipientColumnId;
  if (!columnId || !item) return "";
  const column = columns.find((entry) => String(entry.id) === String(columnId));
  const raw = column?.type === "name" ? item.name : item.values?.[columnId];
  if (Array.isArray(raw)) return raw.map((entry) => text(entry?.[kind] || entry?.value || entry?.label || entry, 500)).find(Boolean) || "";
  if (raw && typeof raw === "object") return text(raw[kind] || raw.value || raw.label || "", 500);
  return text(raw, 500);
}

export function renderWorkFlowAutomationTemplate(template, { item = null, columns = [], input = {} } = {}) {
  const values = new Map(columns.flatMap((column) => {
    const value = column.type === "name" ? item?.name : item?.values?.[column.id];
    const rendered = Array.isArray(value) ? value.map((entry) => entry?.label || entry?.value || entry).join(", ") : value && typeof value === "object" ? value.label || value.value || value.id || "" : value ?? "";
    return [[String(column.id), rendered], [String(column.stableKey || ""), rendered], [String(column.label || "").toLowerCase(), rendered]];
  }));
  return String(template || "").replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, token) => {
    const key = String(token).trim();
    if (key === "item.name") return String(item?.name || input.name || "");
    if (key.startsWith("input.")) return String(key.slice(6).split(".").reduce((value, part) => value && typeof value === "object" ? value[part] : undefined, input) ?? "");
    if (key.startsWith("column.")) return String(values.get(key.slice(7)) ?? values.get(key.slice(7).toLowerCase()) ?? "");
    return "";
  });
}

export async function sendWorkFlowAutomationSms({ definition, item, columns, input } = {}) {
  const inbox = (await listInboxes()).find((entry) => String(entry.id) === String(definition.inboxId));
  if (!isEligibleWorkFlowSmsInbox(inbox)) throw Object.assign(new Error("Choose a VoIP.ms text inbox. The primary phone-call number cannot send Work Flow automation texts."), { code: "AUTOMATION_SMS_INBOX_REQUIRED" });
  const toNumber = normalizePhoneToE164(resolveWorkFlowAutomationValue({ definition, item, columns, kind: "phone" }));
  if (!toNumber) throw Object.assign(new Error("The SMS recipient did not resolve to a valid phone number."), { code: "AUTOMATION_SMS_RECIPIENT_INVALID" });
  if (await isCommunicationNumberBlocked(toNumber)) throw Object.assign(new Error("This number is blocked and cannot receive automation texts."), { code: "AUTOMATION_SMS_RECIPIENT_BLOCKED" });
  const body = renderWorkFlowAutomationTemplate(definition.message || definition.body, { item, columns, input }).trim();
  if (!body) throw Object.assign(new Error("The SMS message is empty after resolving board values."), { code: "AUTOMATION_SMS_BODY_EMPTY" });
  const delivery = await sendVoipMsSms({ fromNumber: inbox.phoneNumberE164 || inbox.phoneNumber, toNumber, body });
  return { channel: "sms", provider: "voipms", inboxId: inbox.id, fromNumber: inbox.phoneNumberE164 || inbox.phoneNumber, toNumber, externalMessageId: delivery.externalMessageId || null, providerStatus: delivery.providerStatus || delivery.status || "sent" };
}

export async function sendWorkFlowAutomationEmail({ definition, item, columns, input } = {}) {
  const to = resolveWorkFlowAutomationValue({ definition, item, columns, kind: "email" });
  if (!/^\S+@\S+\.\S+$/.test(to)) throw Object.assign(new Error("The email recipient did not resolve to a valid address."), { code: "AUTOMATION_EMAIL_RECIPIENT_INVALID" });
  const subject = renderWorkFlowAutomationTemplate(definition.subject, { item, columns, input }).trim();
  const message = renderWorkFlowAutomationTemplate(definition.message || definition.body, { item, columns, input }).trim();
  if (!subject || !message) throw Object.assign(new Error("Email subject and message are required after resolving board values."), { code: "AUTOMATION_EMAIL_CONTENT_EMPTY" });
  const delivery = await sendEmailViaResend({ to, subject, text: message, html: `<div style="font-family:Arial,Helvetica,sans-serif;line-height:1.55;color:#323338;white-space:pre-wrap">${message.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</div>` });
  if (!delivery.ok) throw Object.assign(new Error(delivery.error || "Email delivery failed."), { code: "AUTOMATION_EMAIL_FAILED" });
  return { channel: "email", provider: "resend", to, externalMessageId: delivery.id || null, providerStatus: "sent" };
}
