import {isRuntimeSchemaCurrent,markRuntimeSchemaCurrent} from '@/lib/runtime-schema-version';
import "server-only";
import { neon } from "@/lib/database";
import { cancelScheduledEmailViaResend, sendEmailViaResend } from "@/lib/resend-email";
import { listActiveStaffUsers } from "@/lib/staff-users";
import { getCalendarAppointment, getCustomer, listCalendarPrincipals } from "@/lib/customers-store";

import { expandCustomerAppointmentOccurrences } from "@/lib/customer-appointment-occurrences";
import {createMessage,ensureThreadForContact,findOrCreateContactByPhone,listInboxes} from "@/lib/communications/store";
import {resolveProviderByName} from "@/lib/communications/provider";

let reminderSql;
const smsSql=()=>reminderSql||(reminderSql=neon(process.env.DATABASE_URL));


const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function recipients(entry, customer, people = [], principals = []) { const participantIds=new Set([...(entry.metadata?.ownerIds||[]),...(entry.metadata?.participantIds||[])].map(String)),principalIds=new Set([...(entry.metadata?.ownerPrincipalIds||[]),...(entry.metadata?.participantPrincipalIds||[])].map(String));return [...new Set([...(entry.metadata?.guests || []), customer?.email,...people.filter((person)=>participantIds.has(String(person.id))).map((person)=>person.email),...principals.filter((person)=>principalIds.has(String(person.id))).map((person)=>person.email)].map((x) => String(x || "").trim().toLowerCase()).filter((x) => EMAIL_RE.test(x)))]; }
function formatWhen(entry) { return new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeStyle: "short", timeZone: entry.metadata?.timezone || "America/New_York" }).format(new Date(entry.startsAt)); }
function escapeHtml(value) { return String(value || "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]); }
function details(entry, customer) {
  const type = entry.metadata?.meetingType;
  const where = type === "google_meet" ? entry.metadata?.googleMeetUrl || "Google Meet link pending" : type === "phone_call" ? `Phone call: ${entry.metadata?.phoneNumber || customer?.phone || "number not provided"}` : type === "in_office" ? `In office: ${entry.metadata?.location || "location not provided"}` : type === "customer_site" ? `Customer site: ${entry.metadata?.location || "location not provided"}` : entry.metadata?.location || "";
  return { when: formatWhen(entry), where };
}
function emailBody(entry, customer, heading) {
  const { when, where } = details(entry, customer);
  const canceled = heading.toLowerCase().includes("canceled");
  const reminder = heading.toLowerCase().includes("reminder");
  const accent = canceled ? "#B42318" : reminder ? "#2563EB" : "#D1B064";
  const badgeBackground = canceled ? "#FEE4E2" : reminder ? "#EFF6FF" : "#FFF8E5";
  const recurrence = entry.metadata?.recurrence && entry.metadata.recurrence !== "none" ? `${entry.metadata.recurrence}${entry.metadata.recurrenceEnd ? ` through ${entry.metadata.recurrenceEnd}` : ""}` : "Does not repeat";
  const organizer = entry.assignee || "USATII";
  const customerName = customer?.name || "there";
  const siteUrl = String(process.env.BASE_URL || process.env.OPENROUTER_SITE_URL || "https://usatii.com").replace(/\/+$/, "");
  const logoUrl = `${siteUrl}/favicon.ico`;
  const intro = canceled ? `Hi ${customerName}, this appointment has been canceled. The original details are included below for reference.` : reminder ? `Hi ${customerName}, this is a friendly reminder about your upcoming USATII appointment.` : `Hi ${customerName}, here are the confirmed details for your USATII appointment.`;
  const lines = [`${heading}: ${entry.title}`, "", `Hi ${customerName},`, `When: ${when}`, where ? `Where: ${where}` : "", `Organizer: ${organizer}`, `Recurrence: ${recurrence}`, "", entry.body || "", "", "USATII", siteUrl].filter(Boolean);
  const detailRow = (label, value) => value ? `<tr><td style="padding:9px 0;width:110px;color:#667085;font-size:13px;vertical-align:top">${escapeHtml(label)}</td><td style="padding:9px 0;color:#172033;font-size:14px;font-weight:600">${escapeHtml(value)}</td></tr>` : "";
  return {
    text: lines.join("\n"),
    html: `<!doctype html><html><body style="margin:0;background:#F5F6F8;font-family:Arial,Helvetica,sans-serif;color:#172033"><div style="display:none;max-height:0;overflow:hidden">${escapeHtml(heading)} — ${escapeHtml(entry.title)}</div><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#F5F6F8"><tr><td align="center" style="padding:32px 12px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;background:#FFFFFF;border:1px solid #E4E7EC;border-radius:20px;overflow:hidden;box-shadow:0 16px 48px rgba(16,24,40,.08)"><tr><td style="background:#101828;padding:24px 30px"><table role="presentation" width="100%"><tr><td><img src="${escapeHtml(logoUrl)}" alt="USATII" width="154" style="display:block;max-width:154px;height:auto"></td><td align="right" style="color:#D1B064;font-size:11px;font-weight:700;letter-spacing:1.5px">CUSTOMER APPOINTMENTS</td></tr></table></td></tr><tr><td style="height:4px;background:${accent}"></td></tr><tr><td style="padding:34px 34px 12px"><span style="display:inline-block;padding:6px 10px;border-radius:999px;background:${badgeBackground};color:${accent};font-size:11px;font-weight:800;letter-spacing:.7px;text-transform:uppercase">${escapeHtml(heading)}</span><h1 style="margin:18px 0 8px;font-size:27px;line-height:1.2;color:#101828">${escapeHtml(entry.title)}</h1><p style="margin:0;color:#667085;font-size:15px;line-height:1.6">${escapeHtml(intro)}</p></td></tr><tr><td style="padding:18px 34px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#FAFAF9;border:1px solid #EAECF0;border-left:4px solid ${accent};border-radius:12px;padding:12px 18px">${detailRow("When", when)}${detailRow("Where", where)}${detailRow("Organizer", organizer)}${detailRow("Repeats", recurrence)}${detailRow("Time zone", entry.metadata?.timezone || "")}</table></td></tr>${entry.body ? `<tr><td style="padding:4px 34px 24px"><div style="padding:18px;border-radius:12px;background:#FFFDF7;border:1px solid #F2E5BF"><p style="margin:0 0 7px;color:#765513;font-size:11px;font-weight:800;letter-spacing:.8px;text-transform:uppercase">Appointment notes</p><p style="margin:0;color:#344054;font-size:14px;line-height:1.65">${escapeHtml(entry.body).replace(/\n/g, "<br>")}</p></div></td></tr>` : ""}<tr><td style="padding:0 34px 32px"><a href="${escapeHtml(siteUrl)}" style="display:inline-block;background:#D1B064;color:#101828;text-decoration:none;padding:12px 18px;border-radius:10px;font-size:14px;font-weight:800">Visit USATII</a><p style="margin:20px 0 0;color:#667085;font-size:12px;line-height:1.6">Questions or changes? Reply directly to this email and our team will help.</p></td></tr></table></td></tr></table></body></html>`,
  };
}
function reminderAt(start, reminder) { const scale = reminder.unit === "days" ? 86400000 : reminder.unit === "hours" ? 3600000 : 60000; return new Date(start.getTime() - Math.max(0, Number(reminder.amount) || 0) * scale); }
function smsEnabled(entry){return entry?.metadata?.smsNotifications===true||entry?.metadata?.notifications?.sms===true}
function smsRecipient(entry,customer){return String(entry?.metadata?.visibility==="personal"&&!entry?.customerId&&entry?.metadata?.smsPhoneNumber?"":entry?.metadata?.smsPhoneNumber||customer?.phone||"").trim()}
function smsBody(entry,customer,heading){const {when,where}=details(entry,customer),prefix=`USATII: ${heading}. `,suffix=" Reply with questions.",core=`${String(entry.title||"Appointment").replace(/[^\x20-\x7E]/g,"-").slice(0,44)} - ${when}${where?` - ${where}`:""}`;return `${prefix}${core.slice(0,Math.max(0,140-prefix.length-suffix.length))}${suffix}`.replace(/[^\x20-\x7E]/g," ").slice(0,140)}
export async function sendAppointmentText({entry,customer,heading,actorUserId=null}={}){if(!smsEnabled(entry))return {ok:true,skipped:true};const toNumber=smsRecipient(entry,customer),inbox=(await listInboxes()).find(row => String(row.id) === process.env.USATII_CALENDAR_SMS_INBOX_ID);if(!toNumber)return {ok:false,error:"Customer mobile number is required for appointment texts."};if(!inbox)return {ok:false,error:"The calendar text inbox is not configured in Communications."};const provider=resolveProviderByName(inbox.provider);if(!provider?.supportsSmsSend)return {ok:false,error:"The configured Communications provider cannot send SMS."};const body=smsBody(entry,customer,heading);const contact=await findOrCreateContactByPhone({phoneNumber:toNumber,fallbackName:customer?.name||"Appointment customer",creatorUserId:actorUserId});const thread=await ensureThreadForContact({contactId:contact.id,inboxId:inbox.id});try{const delivery=await provider.sendMessage({fromNumber:inbox.phoneNumberE164||inbox.phoneNumber,toNumber:contact.phoneE164||contact.phone,body});const created=await createMessage({threadId:thread.id,contactId:contact.id,inboxId:inbox.id,direction:"outbound",channel:"sms",body,status:delivery?.status||"sent",externalMessageId:delivery?.externalMessageId||null,authorUserId:actorUserId});return {ok:true,messageId:created.message.id,externalMessageId:delivery?.externalMessageId||null};}catch(error){await createMessage({threadId:thread.id,contactId:contact.id,inboxId:inbox.id,direction:"outbound",channel:"sms",body,status:"failed",authorUserId:actorUserId});return {ok:false,error:String(error?.message||"Unable to send appointment text.")}}
}
let smsReminderSchema;
async function ensureSmsReminderTable(){
 if(!smsReminderSchema)smsReminderSchema=(async()=>{const q=smsSql();if(await isRuntimeSchemaCurrent(q,'appointment_sms_reminders',1))return;
 await q.transaction([
 q`CREATE TABLE IF NOT EXISTS customer_appointment_sms_reminders (id BIGSERIAL PRIMARY KEY,customer_id BIGINT,entry_id BIGINT NOT NULL,send_at TIMESTAMPTZ NOT NULL,payload JSONB NOT NULL DEFAULT '{}'::jsonb,status TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,last_error TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),sent_at TIMESTAMPTZ,processing_at TIMESTAMPTZ)`,
 q`ALTER TABLE customer_appointment_sms_reminders ALTER COLUMN customer_id DROP NOT NULL`,q`ALTER TABLE customer_appointment_sms_reminders ADD COLUMN IF NOT EXISTS processing_at TIMESTAMPTZ`,q`CREATE INDEX IF NOT EXISTS customer_appointment_sms_due_idx ON customer_appointment_sms_reminders(status,send_at)`]);await markRuntimeSchemaCurrent(q,'appointment_sms_reminders',1);
 })().catch(error=>{smsReminderSchema=null;throw error;});return smsReminderSchema;
}
async function cancelSmsReminders(entryId){if(!entryId)return;await ensureSmsReminderTable();await smsSql()`UPDATE customer_appointment_sms_reminders SET status='canceled' WHERE entry_id=${entryId} AND status='pending'`}
async function scheduleSmsReminders(entry,customer,{cancelExisting=true}={}){if(!smsEnabled(entry))return [];await ensureSmsReminderTable();if(cancelExisting)await cancelSmsReminders(entry.id);const ids=[],now=Date.now();for(const occurrence of occurrences(entry,reminderHorizon(entry)))for(const reminder of Array.isArray(entry.metadata?.reminders)?entry.metadata.reminders:[]){if(reminder.method&&reminder.method!=="sms")continue;const at=reminderAt(occurrence,reminder);if(at.getTime()<=now+60000)continue;const rows=await smsSql()`INSERT INTO customer_appointment_sms_reminders(customer_id,entry_id,send_at,payload) VALUES(${entry.customerId||customer?.id||null},${entry.id},${at.toISOString()},${JSON.stringify({entry:{...entry,startsAt:occurrence.toISOString()},customer})}::jsonb) RETURNING id`;ids.push(String(rows[0].id))}return ids}
function selectedPrincipals(entry,principals=[]){const selected=new Set([...(entry.metadata?.ownerPrincipalIds||[]),...(entry.metadata?.participantPrincipalIds||[])].map(String));return principals.filter((principal)=>selected.has(String(principal.id))&&principal.phone)}
function principalEntry(entry){const metadata={...(entry.metadata||{})};delete metadata.smsPhoneNumber;return {...entry,metadata};}
async function sendPrincipalTexts({entry,principals,heading}){return Promise.all(selectedPrincipals(entry,principals).map((principal)=>sendAppointmentText({entry:principalEntry(entry),customer:{id:principal.id,name:principal.name,email:principal.email,phone:principal.phone},heading})));}
function reminderHorizon(entry) {
  // Bound recurrence expansion; all reminder emails stay in our durable queue.
  const end=entry.metadata?.recurrenceEnd ? new Date(`${entry.metadata.recurrenceEnd}T00:00:00Z`) : new Date(entry.startsAt);
  return new Date(end.getTime()+2*86400000);
}
let emailReminderSchema;
async function ensureEmailReminderTable(){
 if(!emailReminderSchema)emailReminderSchema=(async()=>{const q=smsSql();if(await isRuntimeSchemaCurrent(q,'appointment_email_reminders',1))return;
 await q.transaction([q`CREATE TABLE IF NOT EXISTS customer_appointment_email_reminders (id BIGSERIAL PRIMARY KEY,entry_id BIGINT NOT NULL,send_at TIMESTAMPTZ NOT NULL,payload JSONB NOT NULL,status TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,last_error TEXT,sent_at TIMESTAMPTZ,processing_at TIMESTAMPTZ)`,q`ALTER TABLE customer_appointment_email_reminders ADD COLUMN IF NOT EXISTS processing_at TIMESTAMPTZ`,q`CREATE INDEX IF NOT EXISTS customer_appointment_email_due_idx ON customer_appointment_email_reminders(status,send_at)`]);await markRuntimeSchemaCurrent(q,'appointment_email_reminders',1);
 })().catch(error=>{emailReminderSchema=null;throw error;});return emailReminderSchema;
}
async function cancelFutureEmailReminders(entryId) {
  if(!entryId)return;
  await ensureEmailReminderTable();
  await smsSql()`UPDATE customer_appointment_email_reminders SET status='canceled' WHERE entry_id=${entryId} AND status='pending'`;
}
async function activeReminderOccurrence(entryId,payload){
  const appointment=await getCalendarAppointment(entryId);
  const occurrenceStart=new Date(payload?.entry?.startsAt);
  const appointmentStart=new Date(appointment?.startsAt);
  const appointmentEnd=new Date(appointment?.endsAt);
  const durationMs=appointmentEnd.getTime()-appointmentStart.getTime();
  const occurrenceEndMs=occurrenceStart.getTime()+(Number.isFinite(durationMs)&&durationMs>0?durationMs:0);
  const status=String(appointment?.status||"").trim().toLowerCase();
  const inactiveStatus=["canceled","cancelled","archived","completed"].includes(status);
  const occurrenceStillExists=Boolean(appointment)&&Number.isFinite(occurrenceStart.getTime())&&expandCustomerAppointmentOccurrences(appointment,{from:new Date(occurrenceStart.getTime()-1).toISOString(),to:new Date(occurrenceEndMs+1).toISOString()}).some(item=>new Date(item.startsAt).getTime()===occurrenceStart.getTime());
  const active=occurrenceStillExists&&!inactiveStatus&&occurrenceEndMs>Date.now();
  return {active,appointment,reason:!appointment?"Appointment no longer exists.":"Appointment occurrence has ended or is inactive."};
}
function phoneDigits(value){return String(value||"").replace(/\D/g,"").replace(/^1(?=\d{10}$)/,"");}
async function activeSmsRecipient(appointment,payload){
  if(!smsEnabled(appointment))return false;
  const target=phoneDigits(payload?.entry?.metadata?.smsPhoneNumber||payload?.customer?.phone);
  if(!target)return false;
  if((appointment.metadata?.visibility!=="personal"||appointment.customerId)&&target===phoneDigits(appointment.metadata?.smsPhoneNumber))return true;
  if(appointment.customerId&&String(appointment.customerId)===String(payload?.entry?.customerId)&&String(appointment.customerId)===String(payload?.customer?.id)){
    const customer=await getCustomer(appointment.customerId);
    if(target===phoneDigits(customer?.phone))return true;
  }
  const [people,principals]=await Promise.all([listActiveStaffUsers(),listCalendarPrincipals()]);
  const employees=await employeeRecipients(appointment,people);
  return [...employees,...selectedPrincipals(appointment,principals)].some(person=>phoneDigits(person.phone)===target);
}
async function deliverDueEmailReminders(limit) {
  await ensureEmailReminderTable();
  await smsSql()`UPDATE customer_appointment_email_reminders SET status='pending',processing_at=NULL WHERE status='processing' AND (processing_at IS NULL OR processing_at<NOW()-INTERVAL '10 minutes')`;
  const rows=await smsSql()`UPDATE customer_appointment_email_reminders SET status='processing',processing_at=NOW(),attempts=attempts+1 WHERE id IN (SELECT id FROM customer_appointment_email_reminders WHERE status='pending' AND send_at<=NOW() ORDER BY send_at LIMIT ${limit} FOR UPDATE SKIP LOCKED) RETURNING *`;
  let sent=0,failed=0;
  for(const row of rows){
    const eligibility=await activeReminderOccurrence(row.entry_id,row.payload);
    if(!eligibility.active){
      await smsSql()`UPDATE customer_appointment_email_reminders SET status='canceled',last_error=${eligibility.reason} WHERE id=${row.id}`;
      continue;
    }
    let result;
    try {result=await sendEmailViaResend(row.payload);} catch(error){result={ok:false,error:String(error.message||error)};}
    if(result.ok){await smsSql()`UPDATE customer_appointment_email_reminders SET status='sent',sent_at=NOW() WHERE id=${row.id}`;sent++;}
    else{await smsSql()`UPDATE customer_appointment_email_reminders SET status=CASE WHEN attempts>=3 THEN 'failed' ELSE 'pending' END,last_error=${result.error||"Email delivery failed"},send_at=NOW()+INTERVAL '5 minutes' WHERE id=${row.id}`;failed++;}
  }
  return {claimed:rows.length,sent,failed};
}
function occurrences(entry, until) {
  return expandCustomerAppointmentOccurrences(entry,{from:entry.startsAt,to:until.toISOString()}).map(item=>new Date(item.startsAt));
}
async function employeeRecipients(entry, people) {
  const ids=new Set((entry.metadata?.smsEmployeeIds||[]).map(String));
  const attendees=new Set([...(entry.metadata?.ownerIds||[]),...(entry.metadata?.participantIds||[])].map(String));
  return people.filter(person => ids.has(String(person.id)) && attendees.has(String(person.id)));

}
async function sendEmployeeTexts(entry, employees, heading) {
  return Promise.all(employees.map(person=>person.phone?sendAppointmentText({entry:principalEntry(entry),customer:person,heading}):{ok:false,error:`${person.name} has no mobile number on their employee profile.`}));
}

export async function cancelAppointmentDeliveries(metadata = {}, entryId = null) {
  if(entryId===null&&(typeof metadata==="string"||typeof metadata==="number")){entryId=String(metadata);metadata={};}
  const ids = Array.isArray(metadata.deliveryEmailIds) ? metadata.deliveryEmailIds : [];
  await Promise.allSettled(ids.map((id) => cancelScheduledEmailViaResend(id)));
  if(entryId){await cancelSmsReminders(entryId);await cancelFutureEmailReminders(entryId);}
}

export async function cancelAppointmentAndNotify({ entry, customer, people = [], principals = [] } = {}) {
  if(!people.length)people=await listActiveStaffUsers();
  if(!principals.length)principals=await listCalendarPrincipals();
  await cancelAppointmentDeliveries(entry?.metadata,entry?.id);
  await cancelSmsReminders(entry?.id);
  const sms=smsRecipient(entry,customer)?await sendAppointmentText({entry,customer,heading:"Appointment canceled"}):{ok:true,skipped:true};
  const employees=smsEnabled(entry)?await employeeRecipients(entry,people):[];
  const employeeSms=await sendEmployeeTexts(entry,employees,"Appointment canceled");
  const principalSms=await sendPrincipalTexts({entry,principals,heading:"Appointment canceled"});
  const to = recipients(entry || {}, customer, people, principals);
  if (to.length === 0) return { ok: true, sms, principalSms, employeeSms };
  const body = emailBody(entry, customer, "Appointment canceled");
  return sendEmailViaResend({ to, subject: `Canceled: ${entry.title}`, ...body });
}

export async function scheduleAppointmentDeliveries({ entry, customer, people = [], principals = [], update = false } = {}) {
  if(!people.length)people=await listActiveStaffUsers();
  if(!principals.length)principals=await listCalendarPrincipals();
  await cancelFutureEmailReminders(entry.id);
  const to = recipients(entry, customer, people, principals);
  const sms=smsRecipient(entry,customer)?await sendAppointmentText({entry,customer,heading:update?"Appointment updated":"Appointment scheduled"}):{ok:true,skipped:true};
  const employees=smsEnabled(entry)?await employeeRecipients(entry,people):[];
  const employeeSms=await sendEmployeeTexts(entry,employees,update?"Appointment updated":"Appointment scheduled");
  const principalSms=[...employeeSms,...await sendPrincipalTexts({entry,principals,heading:update?"Appointment updated":"Appointment scheduled"})];
  const deliverySmsReminderIds=smsRecipient(entry,customer)?await scheduleSmsReminders(entry,customer):[];
  if(!deliverySmsReminderIds.length)await cancelSmsReminders(entry.id);
  for(const principal of selectedPrincipals(entry,principals))deliverySmsReminderIds.push(...await scheduleSmsReminders(principalEntry(entry),{id:principal.id,name:principal.name,email:principal.email,phone:principal.phone},{cancelExisting:false}));
  for(const person of employees.filter(person=>person.phone))deliverySmsReminderIds.push(...await scheduleSmsReminders(principalEntry(entry),person,{cancelExisting:false}));
  if (to.length === 0) return { deliveryEmailIds: [], deliverySmsReminderIds,deliverySmsStatus:sms.ok&&principalSms.every((item)=>item.ok)?"scheduled":"failed",deliverySmsError:sms.error||principalSms.find((item)=>!item.ok)?.error||"",deliveryStatus: "no_recipients" };
  const invitation = emailBody(entry, customer, update ? "Appointment updated" : "Appointment scheduled");
  const sent = await sendEmailViaResend({ to, subject: `${update ? "Updated: " : "Invitation: "}${entry.title}`, ...invitation });
  const ids = sent.ok && sent.id ? [sent.id] : [];
  const now = Date.now();
  for (const occurrence of occurrences(entry, reminderHorizon(entry))) {
    for (const reminder of Array.isArray(entry.metadata?.reminders) ? entry.metadata.reminders : []) {
      if (reminder.method && reminder.method !== "email") continue;
      const at = reminderAt(occurrence, reminder);
      if (at.getTime() <= now + 60000) continue;
      const occurrenceEntry = { ...entry, startsAt: occurrence.toISOString() };
      const body = emailBody(occurrenceEntry, customer, "Appointment reminder");
      const payload={to,subject:`Reminder: ${entry.title}`,...body};
      await smsSql()`INSERT INTO customer_appointment_email_reminders(entry_id,send_at,payload) VALUES(${entry.id},${at.toISOString()},${JSON.stringify(payload)}::jsonb)`;
    }
  }
  return { deliveryEmailIds: ids,deliverySmsReminderIds,deliverySmsStatus:sms.ok&&principalSms.every(item=>item.ok)?"scheduled":"failed",deliverySmsError:sms.error||principalSms.find(item=>!item.ok)?.error||"", deliveryStatus: sent.ok ? "scheduled" : "failed", deliveryError: sent.ok ? "" : sent.error };
}

export async function deliverDueAppointmentSmsReminders({limit=100}={}){await ensureSmsReminderTable();await smsSql()`UPDATE customer_appointment_sms_reminders SET status='pending',processing_at=NULL WHERE status='processing' AND (processing_at IS NULL OR processing_at<NOW()-INTERVAL '10 minutes')`;const rows=await smsSql()`UPDATE customer_appointment_sms_reminders SET status='processing',processing_at=NOW(),attempts=attempts+1 WHERE id IN (SELECT id FROM customer_appointment_sms_reminders WHERE status='pending' AND send_at<=NOW() ORDER BY send_at LIMIT ${Math.min(500,Math.max(1,Number(limit)||100))} FOR UPDATE SKIP LOCKED) RETURNING *`;let sent=0,failed=0;for(const row of rows){const eligibility=await activeReminderOccurrence(row.entry_id,row.payload);if(!eligibility.active){await smsSql()`UPDATE customer_appointment_sms_reminders SET status='canceled',last_error=${eligibility.reason} WHERE id=${row.id}`;continue}let authorized=false;try{authorized=await activeSmsRecipient(eligibility.appointment,row.payload);}catch(error){await smsSql()`UPDATE customer_appointment_sms_reminders SET status=CASE WHEN attempts>=3 THEN 'failed' ELSE 'pending' END,last_error=${String(error?.message||error)},send_at=NOW()+INTERVAL '5 minutes' WHERE id=${row.id}`;failed++;continue}if(!authorized){await smsSql()`UPDATE customer_appointment_sms_reminders SET status='canceled',last_error='Recipient is no longer assigned to this appointment.' WHERE id=${row.id}`;continue}const result=await sendAppointmentText({entry:row.payload?.entry,customer:row.payload?.customer,heading:"Appointment reminder"});if(result.ok){await smsSql()`UPDATE customer_appointment_sms_reminders SET status='sent',sent_at=NOW(),last_error=NULL WHERE id=${row.id}`;sent++}else{await smsSql()`UPDATE customer_appointment_sms_reminders SET status=CASE WHEN attempts>=3 THEN 'failed' ELSE 'pending' END,last_error=${result.error||"SMS delivery failed"},send_at=NOW()+INTERVAL '5 minutes' WHERE id=${row.id}`;failed++}}return {claimed:rows.length,sent,failed,email:await deliverDueEmailReminders(Math.min(500,Math.max(1,Number(limit)||100)))}}

export const __appointmentDeliveryTestUtils={smsBody,recipients};
