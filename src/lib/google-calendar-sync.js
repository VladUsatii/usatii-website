import { playgroundContext } from "@/lib/playground/context";
import { assertPageAccess } from "@/lib/dashboard-acl-guard";
import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { neon } from "@/lib/database";
import { createEntry, deleteCalendarAppointment, ensureCustomersSchema, getCalendarAppointment, getCustomer, listCalendarPrincipals, listCalendarRsvps, setCalendarRsvp, updateCalendarAppointment } from "@/lib/customers-store";
import { listActiveStaffUsers } from "@/lib/staff-users";
import { cancelAppointmentDeliveries, scheduleAppointmentDeliveries } from "@/lib/customer-appointment-delivery";

import { fromZonedDateTime } from "@/lib/calendar-time";

// A reserved storage identity keeps the company connection independent of staff accounts.
const COMPANY_CONNECTION_ID = "0";
const companyCalendarEmail = () => playgroundContext()?.mode === "playground" ? "calendar@example.test" : String(process.env.GOOGLE_CALENDAR_COMPANY_EMAIL || "").trim().toLowerCase();

async function requireCalendarAdministrator(userId) {
  const acl = await assertPageAccess({ id: userId }, "appointments-calendar", "write");
  if (acl.user.role !== "admin") throw Object.assign(new Error("Only administrators can connect the company calendar."), { status: 403, code: "FORBIDDEN" });
}

let client;
let schemaPromise;
const sql=()=>client||(client=neon(process.env.DATABASE_URL||process.env.POSTGRES_URL));
const key=()=>createHash("sha256").update(String(process.env.GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY||process.env.AUTH_SECRET||"")).digest();
function encrypt(value){if(!value)return "";const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key(),iv),body=Buffer.concat([cipher.update(String(value),"utf8"),cipher.final()]);return ["v1",iv.toString("base64url"),cipher.getAuthTag().toString("base64url"),body.toString("base64url")].join(".");}
function decrypt(value){if(!value)return "";const [version,iv,tag,body]=String(value).split(".");if(version!=="v1")throw new Error("Unsupported Google Calendar token format.");const decipher=createDecipheriv("aes-256-gcm",key(),Buffer.from(iv,"base64url"));decipher.setAuthTag(Buffer.from(tag,"base64url"));return Buffer.concat([decipher.update(Buffer.from(body,"base64url")),decipher.final()]).toString("utf8");}
export function googleCalendarConfig(){if(playgroundContext()?.mode === "playground")return {clientId:"playground",clientSecret:"playground",redirectUri:"/api/google-calendar/callback",webhookUrl:"https://calendar.example.test/webhook"};const base=String(process.env.BASE_URL||process.env.SITE_URL||"http://localhost:3000").replace(/\/$/,"");return {clientId:String(process.env.GOOGLE_CALENDAR_CLIENT_ID||""),clientSecret:String(process.env.GOOGLE_CALENDAR_CLIENT_SECRET||""),redirectUri:String(process.env.GOOGLE_CALENDAR_REDIRECT_URI||`${base}/api/google-calendar/callback`),webhookUrl:String(process.env.GOOGLE_CALENDAR_WEBHOOK_URL||`${base}/api/google-calendar/webhook`).replace(/\/+$/, "") + "/"};}
async function ensureSchema(){if(schemaPromise)return schemaPromise;schemaPromise=(async()=>{await ensureCustomersSchema();const q=sql();await q`CREATE TABLE IF NOT EXISTS google_calendar_connections (user_id BIGINT PRIMARY KEY,email TEXT NOT NULL,access_token_encrypted TEXT NOT NULL,refresh_token_encrypted TEXT NOT NULL,access_token_expires_at TIMESTAMPTZ NOT NULL,scope TEXT NOT NULL DEFAULT '',sync_token TEXT,channel_id TEXT,channel_token TEXT,channel_resource_id TEXT,channel_expires_at TIMESTAMPTZ,last_error TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;await q`CREATE TABLE IF NOT EXISTS google_calendar_oauth_states (state TEXT PRIMARY KEY,user_id BIGINT NOT NULL,expires_at TIMESTAMPTZ NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;await q`CREATE TABLE IF NOT EXISTS google_calendar_event_links (appointment_id BIGINT NOT NULL REFERENCES customer_entries(id) ON DELETE CASCADE,user_id BIGINT NOT NULL,google_event_id TEXT NOT NULL,etag TEXT,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(appointment_id,user_id),UNIQUE(user_id,google_event_id))`;})();try{await schemaPromise;}catch(error){schemaPromise=null;throw error;}}
function configured(){if(playgroundContext()?.mode === "playground")return true;const config=googleCalendarConfig();return Boolean(companyCalendarEmail()&&config.clientId&&config.clientSecret&&(process.env.GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY||process.env.AUTH_SECRET));}
export async function createGoogleCalendarAuthorization({ userId }) {
  await requireCalendarAdministrator(userId);
  if (!configured()) throw Object.assign(new Error("Google Calendar is not configured."), { code: "VALIDATION" });
  await ensureSchema();
  const state = randomUUID();
  await sql()`INSERT INTO google_calendar_oauth_states(state,user_id,expires_at) VALUES(${state},${userId},NOW()+INTERVAL '10 minutes')`;
  const config = googleCalendarConfig();
  const params = new URLSearchParams({ client_id: config.clientId, redirect_uri: config.redirectUri, response_type: "code", access_type: "offline", prompt: "consent", scope: "openid email https://www.googleapis.com/auth/calendar.events", state, login_hint: companyCalendarEmail(), include_granted_scopes: "true" });
  if (playgroundContext()?.mode === "playground") return `/api/google-calendar/callback?${new URLSearchParams({state,code:"playground"})}`;
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}
async function tokenRequest(params){const config=googleCalendarConfig(),response=await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:config.clientId,client_secret:config.clientSecret,...params})});const payload=await response.json();if(!response.ok)throw new Error(payload.error_description||payload.error||"Google token request failed.");return payload;}
export async function completeGoogleCalendarAuthorization({state,code}){
  await ensureSchema();
  const states=await sql()`DELETE FROM google_calendar_oauth_states WHERE state=${state} AND expires_at>NOW() RETURNING user_id`;
  if(!states[0])throw Object.assign(new Error("Google authorization state is invalid or expired."),{code:"VALIDATION"});
  await requireCalendarAdministrator(states[0].user_id);
  const person = { id: COMPANY_CONNECTION_ID, email: companyCalendarEmail() };
  const tokens=await tokenRequest({grant_type:"authorization_code",code,redirect_uri:googleCalendarConfig().redirectUri});
  const profileResponse=await fetch("https://openidconnect.googleapis.com/v1/userinfo",{headers:{Authorization:`Bearer ${tokens.access_token}`}}),profile=await profileResponse.json();
  if(!profileResponse.ok||profile.email_verified!==true||String(profile.email||"").toLowerCase()!==person.email.toLowerCase())throw Object.assign(new Error(`Connect the company Google account: ${companyCalendarEmail()}.`),{code:"VALIDATION"});
  if(!tokens.refresh_token)throw new Error("Google did not return a refresh token. Reconnect and grant calendar access.");
  await sql()`INSERT INTO google_calendar_connections(user_id,email,access_token_encrypted,refresh_token_encrypted,access_token_expires_at,scope) VALUES(${person.id},${person.email.toLowerCase()},${encrypt(tokens.access_token)},${encrypt(tokens.refresh_token)},NOW()+(${Number(tokens.expires_in||3600)}||' seconds')::interval,${tokens.scope||""}) ON CONFLICT(user_id) DO UPDATE SET email=EXCLUDED.email,access_token_encrypted=EXCLUDED.access_token_encrypted,refresh_token_encrypted=EXCLUDED.refresh_token_encrypted,access_token_expires_at=EXCLUDED.access_token_expires_at,scope=EXCLUDED.scope,last_error=NULL,updated_at=NOW()`;
  await registerGoogleCalendarWatch(person.id);
  return {userId:String(person.id),email:person.email};
}
async function connection(userId){await ensureSchema();const rows=await sql()`SELECT * FROM google_calendar_connections WHERE user_id=${userId} LIMIT 1`;return rows[0]||null;}
async function accessToken(userId){const row=await connection(userId);if(!row)return "";if(new Date(row.access_token_expires_at).getTime()>Date.now()+60000)return decrypt(row.access_token_encrypted);const tokens=await tokenRequest({grant_type:"refresh_token",refresh_token:decrypt(row.refresh_token_encrypted)});await sql()`UPDATE google_calendar_connections SET access_token_encrypted=${encrypt(tokens.access_token)},access_token_expires_at=NOW()+(${Number(tokens.expires_in||3600)}||' seconds')::interval,last_error=NULL,updated_at=NOW() WHERE user_id=${userId}`;return tokens.access_token;}
async function googleFetch(userId,path,options={}){const token=await accessToken(userId);if(!token)return null;const response=await fetch(`https://www.googleapis.com/calendar/v3${path}`,{...options,headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json",...(options.headers||{})}});if(response.status===204)return {};const payload=await response.json();if(!response.ok)throw Object.assign(new Error(payload.error?.message||"Google Calendar request failed."),{status:response.status});return payload;}
function recurrence(metadata={}){if(!metadata.recurrence||metadata.recurrence==="none")return undefined;const freq={daily:"DAILY",weekly:"WEEKLY",monthly:"MONTHLY",yearly:"YEARLY"}[metadata.recurrence];const until=metadata.recurrenceEnd?fromZonedDateTime(`${metadata.recurrenceEnd}T23:59`,metadata.timezone||"UTC").replace(/[-:]/g,"").replace(".000Z","Z"):"";return [`RRULE:FREQ=${freq}${until?`;UNTIL=${until}`:""}`];}
async function googleBody(appointment){const [people,principals,rsvps]=await Promise.all([listActiveStaffUsers(),listCalendarPrincipals(),listCalendarRsvps(appointment.id)]),participantIds=new Set((appointment.metadata?.participantIds||[]).map(String)),principalIds=new Set((appointment.metadata?.principalIds||[]).map(String)),statusById=new Map(rsvps.map((item)=>[item.participantUserId,item.status]));const attendees=[...people.filter((person)=>participantIds.has(String(person.id))).map((person)=>({email:person.email,responseStatus:statusById.get(String(person.id))||"needsAction"})),...principals.filter((person)=>principalIds.has(String(person.id))).map((person)=>({email:person.email})),...(appointment.metadata?.guests||[]).map((email)=>({email}))].filter((item)=>item.email),timezone=appointment.metadata?.timezone||"UTC",allDay=appointment.metadata?.allDay===true,start=allDay?{date:new Date(appointment.startsAt).toISOString().slice(0,10)}:{dateTime:new Date(appointment.startsAt).toISOString(),timeZone:timezone},end=allDay?{date:new Date(appointment.endsAt).toISOString().slice(0,10)}:{dateTime:new Date(appointment.endsAt).toISOString(),timeZone:timezone};return {summary:appointment.title,description:appointment.body||"",location:appointment.metadata?.location||"",start,end,attendees,recurrence:recurrence(appointment.metadata),guestsCanModify:false,extendedProperties:{private:{usatiiAppointmentId:String(appointment.id)}}};}
export async function syncAppointmentToGoogle(appointment,{deleted=false}={}){
  if(!appointment)return {skipped:true,reason:"no_appointment"};
  if(!configured())return {skipped:true,reason:"not_configured",appointment};
  await ensureSchema();
  const ownerIds=[COMPANY_CONNECTION_ID],results=[];
  let conferenceData=appointment.metadata?.googleConferenceData;
  for(const userId of ownerIds){
    if(!await connection(userId))continue;
    const links=await sql()`SELECT * FROM google_calendar_event_links WHERE appointment_id=${appointment.id} AND user_id=${userId} LIMIT 1`,link=links[0];
    try{
      if(deleted){
        if(link)await googleFetch(userId,`/calendars/primary/events/${encodeURIComponent(link.google_event_id)}?sendUpdates=all`,{method:"DELETE"});
        if(link)await sql()`DELETE FROM google_calendar_event_links WHERE appointment_id=${appointment.id} AND user_id=${userId}`;
        results.push({userId,deleted:true});
        continue;
      }
      const body=await googleBody(appointment);
      if(appointment.metadata?.meetingType==="google_meet") {
        // Read existing conference data before modifying a linked event.
        if(!conferenceData && link){const existing=await googleFetch(userId,`/calendars/primary/events/${encodeURIComponent(link.google_event_id)}`);conferenceData=existing.conferenceData;}
        body.conferenceData=conferenceData||{createRequest:{requestId:`usatii-${appointment.id}-${userId}`,conferenceSolutionKey:{type:"hangoutsMeet"}}};
      }
      body.transparency=appointment.metadata?.availability==="busy"?"opaque":"transparent";
      let event=link
        ?await googleFetch(userId,`/calendars/primary/events/${encodeURIComponent(link.google_event_id)}?sendUpdates=all&conferenceDataVersion=1`,{method:"PATCH",headers:link.etag?{"If-Match":link.etag}:{},body:JSON.stringify(body)})
        :await googleFetch(userId,"/calendars/primary/events?sendUpdates=all&conferenceDataVersion=1",{method:"POST",body:JSON.stringify(body)});
      await sql()`INSERT INTO google_calendar_event_links(appointment_id,user_id,google_event_id,etag) VALUES(${appointment.id},${userId},${event.id},${event.etag||null}) ON CONFLICT(appointment_id,user_id) DO UPDATE SET google_event_id=EXCLUDED.google_event_id,etag=EXCLUDED.etag,updated_at=NOW()`;
      if(appointment.metadata?.meetingType==="google_meet") {
        if(event.conferenceData?.createRequest?.status?.statusCode==="pending")event=await googleFetch(userId,`/calendars/primary/events/${encodeURIComponent(event.id)}`);
        conferenceData=event.conferenceData||conferenceData;
        const googleMeetUrl=event.hangoutLink||conferenceData?.entryPoints?.find(point=>point.entryPointType==="video")?.uri||"";
        const googleMeetStatus=googleMeetUrl?"ready":conferenceData?.createRequest?.status?.statusCode||"pending";
        appointment=await updateCalendarAppointment(appointment.id,{metadata:{...appointment.metadata,googleConferenceData:conferenceData,googleMeetUrl,googleMeetStatus}},appointment.createdByUserId);
      }
      results.push({userId,eventId:event.id});
    }catch(error){
      if(error.status===412){await pullGoogleCalendarChanges(userId);results.push({userId,conflict:true});continue;}
      if(deleted&&[404,410].includes(error.status)){if(link)await sql()`DELETE FROM google_calendar_event_links WHERE appointment_id=${appointment.id} AND user_id=${userId}`;results.push({userId,deleted:true});continue;}
      await sql()`UPDATE google_calendar_connections SET last_error=${String(error.message||error)},updated_at=NOW() WHERE user_id=${userId}`;
      results.push({userId,error:String(error.message||error)});
    }
  }
  return {results,appointment,...(!results.length ? {skipped:true,reason:"company_not_connected"} : {})};
}
function googleToPayload(event,user,people){const attendees=event.attendees||[],emailMap=new Map(people.map((person)=>[String(person.email||"").toLowerCase(),String(person.id)])),participantIds=attendees.map((item)=>emailMap.get(String(item.email||"").toLowerCase())).filter(Boolean),rule=(event.recurrence||[]).find((item)=>item.startsWith("RRULE:"))||"",frequency=rule.match(/FREQ=([A-Z]+)/)?.[1]?.toLowerCase()||"none",until=rule.match(/UNTIL=(\d{4})(\d{2})(\d{2})/)||[],recurrenceEnd=until.length?`${until[1]}-${until[2]}-${until[3]}`:"";return {type:"appointment",title:event.summary||"Busy",body:event.description||"",status:event.status==="cancelled"?"Canceled":"Scheduled",startsAt:event.start?.dateTime||`${event.start?.date}T00:00:00Z`,endsAt:event.end?.dateTime||`${event.end?.date}T00:00:00Z`,assignee:user.name,metadata:{allDay:Boolean(event.start?.date),timezone:event.start?.timeZone||"UTC",meetingType:event.hangoutLink?"google_meet":"custom_location",location:event.location||"",recurrence:["daily","weekly","monthly","yearly"].includes(frequency)?frequency:"none",recurrenceEnd,reminders:[],visibility:"personal",category:"meeting",department:user.department||"",decisionMakerIds:[String(user.id)],ownerIds:[String(user.id)],participantIds,principalIds:[],guests:attendees.map((item)=>item.email).filter((email)=>email&&!emailMap.has(String(email).toLowerCase())),googleMeetUrl:event.hangoutLink||"",googleConferenceData:event.conferenceData,googleMeetStatus:event.hangoutLink?"ready":"",availability:event.transparency==="transparent"?"free":"busy",googleSource:true}};}
export async function pullGoogleCalendarChanges(userId){if(String(userId)===COMPANY_CONNECTION_ID)return pullCompanyCalendarChanges();await assertPageAccess({id:userId},"appointments-calendar","write");await ensureSchema();const row=await connection(userId);if(!row)return {skipped:true};const people=await listActiveStaffUsers(),user=people.find((person)=>String(person.id)===String(userId));if(!user)return {skipped:true};let pageToken="",nextSyncToken="",count=0;do{const params=new URLSearchParams({showDeleted:"true",maxResults:"2500"});if(row.sync_token)params.set("syncToken",row.sync_token);else{params.set("timeMin",new Date(Date.now()-90*86400000).toISOString());params.set("singleEvents","true");}if(pageToken)params.set("pageToken",pageToken);let payload;try{payload=await googleFetch(userId,`/calendars/primary/events?${params}`);}catch(error){if(error.status===410){await sql()`UPDATE google_calendar_connections SET sync_token=NULL WHERE user_id=${userId}`;return pullGoogleCalendarChanges(userId);}throw error;}for(const event of payload.items||[]){let links=await sql()`SELECT * FROM google_calendar_event_links WHERE user_id=${userId} AND google_event_id=${event.id} LIMIT 1`,link=links[0];const embedded=event.extendedProperties?.private?.usatiiAppointmentId;if(!link&&embedded){const appointment=await getCalendarAppointment(embedded);if(appointment){await sql()`INSERT INTO google_calendar_event_links(appointment_id,user_id,google_event_id,etag) VALUES(${appointment.id},${userId},${event.id},${event.etag||null}) ON CONFLICT DO NOTHING`;link={appointment_id:appointment.id};}}if(event.status==="cancelled"){if(link){const existing=await getCalendarAppointment(link.appointment_id);if(existing){await cancelAppointmentDeliveries(existing.metadata,existing.id);await syncAppointmentToGoogle(existing,{deleted:true});}await deleteCalendarAppointment(link.appointment_id);}continue;}const payloadValue=googleToPayload(event,user,people);let appointment;if(link)appointment=await updateCalendarAppointment(link.appointment_id,payloadValue,userId);else appointment=await createEntry(null,payloadValue,userId);await sql()`INSERT INTO google_calendar_event_links(appointment_id,user_id,google_event_id,etag) VALUES(${appointment.id},${userId},${event.id},${event.etag||null}) ON CONFLICT(appointment_id,user_id) DO UPDATE SET google_event_id=EXCLUDED.google_event_id,etag=EXCLUDED.etag,updated_at=NOW()`;for(const attendee of event.attendees||[]){const participantId=new Map(people.map((person)=>[String(person.email||"").toLowerCase(),String(person.id)])).get(String(attendee.email||"").toLowerCase());if(participantId&&["accepted","tentative","declined"].includes(attendee.responseStatus))await setCalendarRsvp(appointment.id,participantId,attendee.responseStatus);}count++;}pageToken=payload.nextPageToken||"";nextSyncToken=payload.nextSyncToken||nextSyncToken;}while(pageToken);if(nextSyncToken)await sql()`UPDATE google_calendar_connections SET sync_token=${nextSyncToken},last_error=NULL,updated_at=NOW() WHERE user_id=${userId}`;return {count};}
async function pullCompanyCalendarChanges() {
  const row = await connection(COMPANY_CONNECTION_ID);
  if (!row) return { skipped: true };
  let pageToken = "", nextSyncToken = "", count = 0;
  do {
    const params = new URLSearchParams({ showDeleted: "true", maxResults: "2500" });
    if (row.sync_token) params.set("syncToken", row.sync_token);
    if (pageToken) params.set("pageToken", pageToken);
    let payload;
    try { payload = await googleFetch(COMPANY_CONNECTION_ID, `/calendars/primary/events?${params}`); }
    catch (error) {
      if (error.status !== 410) throw error;
      await sql()`UPDATE google_calendar_connections SET sync_token=NULL WHERE user_id=${COMPANY_CONNECTION_ID}`;
      return pullCompanyCalendarChanges();
    }
    for (const event of payload.items || []) {
      const links = await sql()`SELECT * FROM google_calendar_event_links WHERE user_id=${COMPANY_CONNECTION_ID} AND google_event_id=${event.id} LIMIT 1`;
      // Only synchronize website-created events; never import unrelated mailbox events.
      const link = links[0];
      if (!link) continue;
      const appointment = await getCalendarAppointment(link.appointment_id);
      if (!appointment) continue;
      // Google may deliver the same webhook more than once, including echoes of
      // our own PATCH. The link etag is the version we have already processed.
      if (event.etag && link.etag === event.etag) continue;
      if (event.status === "cancelled") {
        await cancelAppointmentDeliveries(appointment.metadata, appointment.id);
        await deleteCalendarAppointment(appointment.id);
        continue;
      }
      const googleMeetUrl = event.hangoutLink || event.conferenceData?.entryPoints?.find((point) => point.entryPointType === "video")?.uri || "";
      const eventPatch = {
        title: event.summary || appointment.title,
        body: event.description || "",
        startsAt: event.start?.dateTime || `${event.start?.date}T00:00:00Z`,
        endsAt: event.end?.dateTime || `${event.end?.date}T00:00:00Z`,
        metadata: { ...appointment.metadata, location: event.location || "", allDay: Boolean(event.start?.date), googleConferenceData: event.conferenceData || null, googleMeetUrl, googleMeetStatus: googleMeetUrl ? "ready" : event.conferenceData?.createRequest?.status?.statusCode || "", availability: event.transparency === "transparent" ? "free" : "busy" },
      };
      const materialChange = companyCalendarEventChanged(appointment, eventPatch);
      let updated=await updateCalendarAppointment(appointment.id, {
        ...eventPatch,
      }, appointment.createdByUserId);
      // Claim this Google version before sending notifications. Only one of
      // concurrent webhook deliveries is allowed to notify recipients.
      if (event.etag) {
        const claimed = await sql()`UPDATE google_calendar_event_links SET etag=${event.etag},updated_at=NOW() WHERE appointment_id=${appointment.id} AND user_id=${COMPANY_CONNECTION_ID} AND etag IS DISTINCT FROM ${event.etag} RETURNING appointment_id`;
        if (!claimed.length) continue;
      }
      if (!materialChange) {
        if (!event.etag) await sql()`UPDATE google_calendar_event_links SET etag=${event.etag || null},updated_at=NOW() WHERE appointment_id=${appointment.id} AND user_id=${COMPANY_CONNECTION_ID}`;
        count++;
        continue;
      }
      await cancelAppointmentDeliveries(appointment.metadata,appointment.id);
      const [people,principals,customer]=await Promise.all([listActiveStaffUsers(),listCalendarPrincipals(),appointment.customerId?getCustomer(appointment.customerId):null]);
      const delivery=await scheduleAppointmentDeliveries({entry:updated,customer,people,principals,update:true});
      updated=await updateCalendarAppointment(updated.id,{metadata:{...updated.metadata,...delivery}},appointment.createdByUserId);
      if (!event.etag) await sql()`UPDATE google_calendar_event_links SET etag=NULL,updated_at=NOW() WHERE appointment_id=${appointment.id} AND user_id=${COMPANY_CONNECTION_ID}`;
      count++;
    }
    pageToken = payload.nextPageToken || "";
    nextSyncToken = payload.nextSyncToken || nextSyncToken;
  } while (pageToken);
  if (nextSyncToken) await sql()`UPDATE google_calendar_connections SET sync_token=${nextSyncToken},last_error=NULL WHERE user_id=${COMPANY_CONNECTION_ID}`;
  return { count };
}

function companyCalendarEventChanged(appointment, patch) {
  const currentMetadata = appointment?.metadata || {};
  const nextMetadata = patch?.metadata || {};
  const sameInstant = (left, right) => {
    const leftTime = new Date(left).getTime(), rightTime = new Date(right).getTime();
    return Number.isFinite(leftTime) && Number.isFinite(rightTime) ? leftTime === rightTime : String(left || "") === String(right || "");
  };
  return String(appointment?.title || "") !== String(patch?.title || "") ||
    String(appointment?.body || "") !== String(patch?.body || "") ||
    !sameInstant(appointment?.startsAt, patch?.startsAt) ||
    !sameInstant(appointment?.endsAt, patch?.endsAt) ||
    String(currentMetadata.location || "") !== String(nextMetadata.location || "") ||
    Boolean(currentMetadata.allDay) !== Boolean(nextMetadata.allDay) ||
    String(currentMetadata.googleMeetUrl || "") !== String(nextMetadata.googleMeetUrl || "") ||
    String(currentMetadata.availability || "busy") !== String(nextMetadata.availability || "busy");
}

export async function registerGoogleCalendarWatch(userId){const config=googleCalendarConfig(),channelId=randomUUID(),channelToken=randomBytes(24).toString("base64url"),payload=await googleFetch(userId,"/calendars/primary/events/watch",{method:"POST",body:JSON.stringify({id:channelId,type:"web_hook",address:config.webhookUrl,token:channelToken,params:{ttl:"604800"}})});await sql()`UPDATE google_calendar_connections SET channel_id=${channelId},channel_token=${channelToken},channel_resource_id=${payload.resourceId||null},channel_expires_at=${payload.expiration?new Date(Number(payload.expiration)).toISOString():null},updated_at=NOW() WHERE user_id=${userId}`;return payload;}
export async function googleConnectionForUser() {
  const row = await connection(COMPANY_CONNECTION_ID);
  return { connected: Boolean(row), configured: configured(), shared: true, email: companyCalendarEmail(), channelExpiresAt: row?.channel_expires_at || null, lastError: row?.last_error || null };
}
export async function userIdForGoogleChannel({channelId,channelToken}){await ensureSchema();const rows=await sql()`SELECT user_id,channel_token FROM google_calendar_connections WHERE channel_id=${channelId} LIMIT 1`;if(!rows[0]||rows[0].channel_token!==channelToken)return null;return String(rows[0].user_id);}
export async function maintainGoogleCalendarConnections(){await ensureSchema();const rows=await sql()`SELECT user_id,channel_expires_at FROM google_calendar_connections ORDER BY user_id`,results=[];for(const row of rows){const userId=String(row.user_id);try{const pulled=await pullGoogleCalendarChanges(userId);let watch=null;if(!row.channel_expires_at||new Date(row.channel_expires_at).getTime()<Date.now()+2*86400000)watch=await registerGoogleCalendarWatch(userId);results.push({userId,pulled: pulled.count||0,watchRenewed:Boolean(watch)});}catch(error){await sql()`UPDATE google_calendar_connections SET last_error=${String(error.message||error)},updated_at=NOW() WHERE user_id=${userId}`;results.push({userId,error:String(error.message||error)});}}return {connections:rows.length,results};}

export const __googleCalendarTestUtils={encrypt,decrypt,recurrence,googleToPayload,companyCalendarEventChanged};
