import { agreementRemovalBlock } from "@/lib/agreement-signing-policy";
import {portalDatabaseUrl} from '@/lib/portal/database';
import "server-only";

import { currentDashboardAcl } from '@/lib/dashboard-acl-context';

async function visibleCalendarItems(items) {
  const acl = currentDashboardAcl();
  if (!acl) return items;
  return items;
}


import { neon } from "@/lib/database";

import { timedSqlClient } from "@/lib/mobile/timing";

import { isRuntimeSchemaCurrent, markRuntimeSchemaCurrent } from "@/lib/runtime-schema-version";

import { customerAppointmentOverlaps, expandCustomerAppointmentOccurrences } from "@/lib/customer-appointment-occurrences";

import { fromZonedDateTime } from "@/lib/calendar-time";

import { parseCalendarAppointment } from "@/lib/calendar-appointment-schema";

const VERSION = 4;

let client;

let readyPromise;

let labelsReadyPromise;

const STATUSES = new Set(["Lead","Appointment Set","Drawing Board","Ready to Buy","Sold","Production","Completed","On Hold","Archived"]);

const FILE_KINDS = new Set(["vision_board","photo","job_document","resource","presentation","proposal","agreement","signatures"]);


export const GOVERNMENT_PROJECT_LABEL = "Government project";

function sql(){ if(client)return client; const url=portalDatabaseUrl(); if(!url)throw new Error("DATABASE_URL (or POSTGRES_URL) is required."); client=timedSqlClient(neon(url)); return client; }

function text(v,n=500){ return String(v||"").trim().slice(0,n); }

function email(v){ const value=text(v,320).toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)?value:""; }

function labels(v){return [...new Set((Array.isArray(v)?v:[]).map((item)=>text(item,80)).filter(Boolean))].slice(0,20);}

export async function assertGovernmentWriteAccess(customerId, actorUserId, { government = false } = {}) {
  const actorId = String(actorUserId || "").trim();
  if (!customerId || !/^\d+$/.test(actorId)) return;
  await ensureCustomerLabelsSchema();
  const rows = await sql()`
    SELECT
      c.labels_json,
      COALESCE(u.role='admin' AND u.is_active,FALSE) AS can_manage_government
    FROM customers c
    LEFT JOIN portal_users u ON u.id = ${actorId}
    WHERE c.id = ${customerId}
    LIMIT 1
  `;
  if ((government || labels(rows[0]?.labels_json).includes(GOVERNMENT_PROJECT_LABEL)) && !rows[0]?.can_manage_government) {
    throw Object.assign(new Error("Full Government permissions are required to change this project."), { code: "FORBIDDEN" });
  }
}

function mapCustomer(r){if(!r)return null;return {id:String(r.id),name:r.name,email:r.email||"",phone:r.phone||"",phoneType:r.phone_type||"Mobile",description:r.description||"",jobName:r.job_name,status:r.status,organization:r.organization,assignee:r.assignee||"",source:r.source||"",sourceDisplayedPrice:r.source_displayed_price == null ? null : Number(r.source_displayed_price),labels:labels(r.labels_json),address1:r.address_1||"",address2:r.address_2||"",city:r.city||"",state:r.state||"",postalCode:r.postal_code||"",country:r.country||"",customerSameAddress:Boolean(r.customer_same_address),customerAddress:r.customer_address||{},appointmentCount:Number(r.appointment_count||0),completedAt:r.completed_at||null,createdAt:r.created_at,updatedAt:r.updated_at,createdByUserId:r.created_by_user_id?String(r.created_by_user_id):null,creator:r.created_by_user_id?{id:String(r.created_by_user_id),name:r.creator_name||"",email:r.creator_email||""}:null};}

function mapChild(r){return {id:String(r.id),customerId:r.customer_id?String(r.customer_id):null,type:r.type,title:r.title||"",body:r.body||"",status:r.status||"",startsAt:r.starts_at||null,endsAt:r.ends_at||null,assignee:r.assignee||"",folderId:r.folder_id?String(r.folder_id):null,name:r.name||"",kind:r.kind||"",mimeType:r.mime_type||"",sizeBytes:Number(r.size_bytes||0),storageKey:r.storage_key||"",metadata:r.metadata||{},createdByUserId:r.created_by_user_id?String(r.created_by_user_id):null,createdAt:r.created_at,updatedAt:r.updated_at};}

export async function ensureCustomersSchema(){if(readyPromise)return readyPromise;readyPromise=(async()=>{const q=sql();if(await isRuntimeSchemaCurrent(q,"customers",VERSION)){return;}await q`CREATE TABLE IF NOT EXISTS customers (id BIGSERIAL PRIMARY KEY,name TEXT NOT NULL,email TEXT,phone TEXT,phone_type TEXT NOT NULL DEFAULT 'Mobile',description TEXT NOT NULL DEFAULT '',job_name TEXT NOT NULL,status TEXT NOT NULL,organization TEXT NOT NULL DEFAULT 'USATII',assignee TEXT NOT NULL DEFAULT '',source TEXT NOT NULL DEFAULT 'Manual',job_type TEXT NOT NULL,address_1 TEXT,address_2 TEXT,city TEXT,state TEXT,postal_code TEXT,country TEXT NOT NULL DEFAULT 'United States',customer_same_address BOOLEAN NOT NULL DEFAULT TRUE,customer_address JSONB NOT NULL DEFAULT '{}'::jsonb,created_by_user_id BIGINT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;await q`CREATE INDEX IF NOT EXISTS customers_search_idx ON customers (updated_at DESC)`;await q`CREATE TABLE IF NOT EXISTS customer_entries (id BIGSERIAL PRIMARY KEY,customer_id BIGINT REFERENCES customers(id) ON DELETE CASCADE,type TEXT NOT NULL,title TEXT NOT NULL DEFAULT '',body TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT '',starts_at TIMESTAMPTZ,ends_at TIMESTAMPTZ,assignee TEXT NOT NULL DEFAULT '',folder_id BIGINT,name TEXT NOT NULL DEFAULT '',kind TEXT NOT NULL DEFAULT '',mime_type TEXT NOT NULL DEFAULT '',size_bytes BIGINT NOT NULL DEFAULT 0,storage_key TEXT NOT NULL DEFAULT '',metadata JSONB NOT NULL DEFAULT '{}'::jsonb,created_by_user_id BIGINT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;await q`ALTER TABLE customer_entries ALTER COLUMN customer_id DROP NOT NULL`;await q`ALTER TABLE customer_entries ADD COLUMN IF NOT EXISTS idempotency_key TEXT`;await q`WITH ranked AS (SELECT id,ROW_NUMBER() OVER(PARTITION BY customer_id,metadata->>'sourceEstimateId' ORDER BY created_at,id) AS duplicate_rank FROM customer_entries WHERE type='file' AND kind='proposal' AND status<>'Archived' AND COALESCE(metadata->>'archived','false')<>'true' AND NULLIF(metadata->>'sourceEstimateId','') IS NOT NULL) UPDATE customer_entries entry SET status='Archived',metadata=entry.metadata||${JSON.stringify({archived:true,archiveReason:"duplicate_generated_proposal_migration"})}::jsonb,updated_at=NOW() FROM ranked WHERE entry.id=ranked.id AND ranked.duplicate_rank>1`;await q`UPDATE customer_entries SET idempotency_key='customer-proposal:'||customer_id::text||':'||(metadata->>'sourceEstimateId') WHERE type='file' AND kind='proposal' AND status<>'Archived' AND COALESCE(metadata->>'archived','false')<>'true' AND NULLIF(metadata->>'sourceEstimateId','') IS NOT NULL`;await q`CREATE UNIQUE INDEX IF NOT EXISTS customer_entries_active_idempotency_idx ON customer_entries(idempotency_key) WHERE idempotency_key IS NOT NULL AND status<>'Archived'`;await q`CREATE INDEX IF NOT EXISTS customer_entries_customer_idx ON customer_entries(customer_id,type,created_at DESC)`;await q`CREATE TABLE IF NOT EXISTS customer_audit (id BIGSERIAL PRIMARY KEY,customer_id BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,action TEXT NOT NULL,summary TEXT NOT NULL,actor_user_id BIGINT,details JSONB NOT NULL DEFAULT '{}'::jsonb,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;await q`CREATE INDEX IF NOT EXISTS customer_audit_customer_idx ON customer_audit(customer_id,created_at DESC)`;await q`CREATE TABLE IF NOT EXISTS calendar_principals (id BIGSERIAL PRIMARY KEY,name TEXT NOT NULL,email TEXT,phone TEXT,department TEXT NOT NULL DEFAULT '',supervisor_user_id BIGINT,active BOOLEAN NOT NULL DEFAULT TRUE,created_by_user_id BIGINT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;await q`CREATE TABLE IF NOT EXISTS calendar_private_notes (appointment_id BIGINT NOT NULL REFERENCES customer_entries(id) ON DELETE CASCADE,author_user_id BIGINT NOT NULL,note TEXT NOT NULL DEFAULT '',updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(appointment_id,author_user_id))`;await q`CREATE TABLE IF NOT EXISTS calendar_rsvps (appointment_id BIGINT NOT NULL REFERENCES customer_entries(id) ON DELETE CASCADE,participant_user_id BIGINT NOT NULL,status TEXT NOT NULL CHECK(status IN ('accepted','tentative','declined')),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(appointment_id,participant_user_id))`;await q`CREATE TABLE IF NOT EXISTS calendar_change_requests (id BIGSERIAL PRIMARY KEY,appointment_id BIGINT NOT NULL REFERENCES customer_entries(id) ON DELETE CASCADE,requester_user_id BIGINT NOT NULL,requested_patch JSONB NOT NULL DEFAULT '{}'::jsonb,explanation TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','declined')),reviewer_user_id BIGINT,reviewed_at TIMESTAMPTZ,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;await markRuntimeSchemaCurrent(q,"customers",VERSION);})();try{await readyPromise;}catch(e){readyPromise=null;throw e;}}

function validate(payload,{partial=false}={}){const out={};for(const [k,n] of Object.entries({name:180,phone:60,phoneType:30,description:4000,jobName:180,organization:180,assignee:180,source:120,address1:240,address2:240,city:120,state:80,postalCode:30,country:120})){if(payload[k]!==undefined)out[k]=text(payload[k],n);}if(payload.email!==undefined)out.email=payload.email?email(payload.email):"";if(payload.email&&!out.email)throw Object.assign(new Error("Enter a valid email address."),{code:"VALIDATION"});if(payload.status!==undefined){if(!STATUSES.has(payload.status))throw Object.assign(new Error("Invalid project status."),{code:"VALIDATION"});out.status=payload.status;}if(payload.customerSameAddress!==undefined)out.customerSameAddress=Boolean(payload.customerSameAddress);if(payload.customerAddress!==undefined)out.customerAddress=payload.customerAddress&&typeof payload.customerAddress==="object"?payload.customerAddress:{};if(!partial&&(!out.name||!out.jobName||!out.status))throw Object.assign(new Error("Customer name, project name and status are required."),{code:"VALIDATION"});return out;}

async function audit(customerId,action,summary,actor,details={}){if(!customerId)return;await sql()`INSERT INTO customer_audit(customer_id,action,summary,actor_user_id,details) VALUES(${customerId},${action},${summary},${actor||null},${JSON.stringify(details)}::jsonb)`;}

export async function listCustomers({q="",status="",limit=100,offset=0,includeGovernmentProjects=true}={}){await ensureCustomerLabelsSchema();const query=text(q,120),pattern=query?`%${query}%`:null;const rows=await sql()`SELECT c.*,(SELECT e.metadata->'sourceRecord'->>'displayedPrice' FROM customer_entries e WHERE e.customer_id=c.id AND e.metadata->>'externalSource'='oneclick' AND e.status<>'Archived' ORDER BY e.id DESC LIMIT 1) AS source_displayed_price,(SELECT COUNT(*) FROM customer_entries e WHERE e.customer_id=c.id AND e.type='appointment')::int AS appointment_count FROM customers c WHERE (${status||null}::text IS NULL OR c.status=${status||null}) AND (${pattern}::text IS NULL OR CONCAT_WS(' ',c.name,c.email,c.phone,c.job_name,c.address_1,c.city,c.state,c.postal_code,CONCAT_WS(', ',NULLIF(c.address_1,''),NULLIF(c.city,''),NULLIF(c.state,''),NULLIF(c.postal_code,''))) ILIKE ${pattern}) AND (${Boolean(includeGovernmentProjects)} OR NOT (c.labels_json @> ${JSON.stringify([GOVERNMENT_PROJECT_LABEL])}::jsonb)) ORDER BY c.updated_at DESC,c.id DESC LIMIT ${Math.min(250,Math.max(1,Number(limit)||100))} OFFSET ${Math.max(0,Math.floor(Number(offset)||0))}`;return rows.map(mapCustomer);}

export async function getCustomer(id){await ensureCustomersSchema();const rows=await sql()`SELECT customer.*,creator.email AS creator_name,creator.email AS creator_email FROM customers customer LEFT JOIN portal_users creator ON creator.id=customer.created_by_user_id WHERE customer.id=${id} LIMIT 1`;if(!rows[0])return null;const [entries,history]=await Promise.all([sql()`SELECT * FROM customer_entries WHERE customer_id=${id} ORDER BY created_at DESC`,sql()`SELECT audit.*,actor.email AS actor_name,actor.email AS actor_email FROM customer_audit audit LEFT JOIN portal_users actor ON actor.id=audit.actor_user_id WHERE audit.customer_id=${id} ORDER BY audit.created_at DESC LIMIT 250`]);return {...mapCustomer(rows[0]),entries:entries.map(mapChild),history:history.map(r=>({id:String(r.id),action:r.action,summary:r.summary,actorUserId:r.actor_user_id?String(r.actor_user_id):null,actor:r.actor_user_id?{id:String(r.actor_user_id),name:r.actor_name||"",email:r.actor_email||""}:null,details:r.details||{},createdAt:r.created_at}))};}

export async function createCustomer(payload,actor){await ensureCustomersSchema();const v=validate(payload);const rows=await sql()`INSERT INTO customers(name,email,phone,phone_type,description,job_name,status,organization,assignee,source,job_type,address_1,address_2,city,state,postal_code,country,customer_same_address,customer_address,created_by_user_id) VALUES(${v.name},${v.email||null},${v.phone||null},${v.phoneType||"Mobile"},${v.description||""},${v.jobName},${v.status},${v.organization||"USATII"},${v.assignee||""},${v.source||"Manual"},'',${v.address1||null},${v.address2||null},${v.city||null},${v.state||null},${v.postalCode||null},${v.country||"United States"},${v.customerSameAddress!==false},${JSON.stringify(v.customerAddress||{})}::jsonb,${actor||null}) RETURNING *`;await audit(rows[0].id,"customer.created",`Created ${v.jobName}`,actor,{status:v.status});return mapCustomer(rows[0]);}

async function assertAppointmentSlotAvailable({ startsAt, endsAt, metadata = {}, excludeEntryId = null }) {
  if (!startsAt || ["free", "tentative"].includes(metadata.availability)) return;
  const start = new Date(startsAt);
  const end = endsAt ? new Date(endsAt) : new Date(start.getTime() + 3600000);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    throw Object.assign(new Error("The appointment end must be after its start."), { code: "VALIDATION" });
  }
  const recurrenceEnd = metadata?.recurrence && metadata.recurrence !== "none" && metadata.recurrenceEnd
    ? new Date(fromZonedDateTime(`${metadata.recurrenceEnd}T23:59`, metadata.timezone || "UTC"))
    : end;
  const windowEnd = Number.isNaN(recurrenceEnd.getTime()) ? end : recurrenceEnd;
  const rows = await sql()`SELECT * FROM customer_entries WHERE type='appointment' AND status<>'Canceled' AND starts_at<${windowEnd.toISOString()} AND (COALESCE(ends_at,starts_at+INTERVAL '1 hour')>${start.toISOString()} OR (metadata->>'recurrence' IS NOT NULL AND metadata->>'recurrence'<>'none' AND COALESCE((metadata->>'recurrenceEnd')::date,DATE '9999-12-31')>=${start.toISOString()}::timestamptz::date)) AND (${excludeEntryId || null}::bigint IS NULL OR id<>${excludeEntryId || null})`;
  const ownerKeys = appointmentOwnerKeys({ metadata });
  const comparable = rows.map(mapChild).filter((item) => {
    if (["free", "tentative"].includes(item.metadata?.availability)) return false;
    const existingKeys = appointmentOwnerKeys(item);
    if (!ownerKeys.size || !existingKeys.size) return true;
    return [...ownerKeys].some((key) => existingKeys.has(key));
  });
  const proposed = expandCustomerAppointmentOccurrences({ id: "proposed", startsAt: start.toISOString(), endsAt: end.toISOString(), metadata }, { from: start, to: windowEnd });
  const conflict = proposed.some((occurrence) => customerAppointmentOverlaps(comparable, { from: occurrence.startsAt, to: occurrence.endsAt }).length > 0);
  if (conflict) throw Object.assign(new Error("That time is already occupied by another appointment."), { code: "CONFLICT" });
}

function appointmentOwnerKeys(item = {}) {
  const metadata = item.metadata || {};
  const ids = Array.isArray(metadata.ownerIds) ? metadata.ownerIds : [];
  const names = String(item.assignee || "").split(",");
  const principalIds=Array.isArray(metadata.ownerPrincipalIds)?metadata.ownerPrincipalIds:[];
  return new Set([...ids.map((value) => `id:${String(value)}`),...principalIds.map((value)=>`principal:${String(value)}`), ...names.map((value) => value.trim().toLowerCase()).filter(Boolean).map((value) => `name:${value}`)]);
}

export async function createEntry(customerId,payload,actor,{trustedDocument=false,appointmentKey=null}={}){
  if(!trustedDocument && ["paypalInvoice","agreementSubmission","estimateSnapshot","templateVersion","formFields","pdfDraft"].some(key=>Object.hasOwn(payload.metadata||{},key)))throw Object.assign(new Error("Generated signing fields can only be created by the document workflow."),{code:"VALIDATION"});
  await ensureCustomersSchema();
  await assertGovernmentWriteAccess(customerId, actor);
  const type=text(payload.type,40);
  if(!["appointment","note","folder","file","photo_invite"].includes(type))throw Object.assign(new Error("Invalid entry type."),{code:"VALIDATION"});
  if(!customerId&&type!=="appointment")throw Object.assign(new Error("A customer is required for this entry type."),{code:"VALIDATION"});
  const kind=text(payload.kind,40);
  if(type==="file"&&!FILE_KINDS.has(kind))throw Object.assign(new Error("Invalid file kind."),{code:"VALIDATION"});
  if(type==="appointment"){
    const priorAppointment=async()=>{
      if(!appointmentKey)return null;
      const [row]=await sql()`SELECT * FROM customer_entries WHERE customer_id=${customerId} AND type='appointment' AND idempotency_key=${appointmentKey} LIMIT 1`;
      return row?mapChild(row):null;
    };
    const existing=await priorAppointment();
    if(existing)return existing;
    const appointment=parseCalendarAppointment({...payload,type:"appointment"});
    if(new Date(appointment.endsAt).getTime()<=Date.now())throw Object.assign(new Error("Appointments must end in the future."),{code:"VALIDATION"});
    const metadata={...appointment.metadata};
    if(!metadata.ownerIds.length&&actor)metadata.ownerIds=[String(actor)];
    await assertAppointmentSlotAvailable({startsAt:appointment.startsAt,endsAt:appointment.endsAt,metadata});
    const rows=await sql()`WITH appointment_lock AS (SELECT pg_advisory_xact_lock(721402026)) INSERT INTO customer_entries(customer_id,type,title,body,status,starts_at,ends_at,assignee,metadata,created_by_user_id,idempotency_key) SELECT ${customerId||null},'appointment',${appointment.title},${appointment.body},${appointment.status},${appointment.startsAt},${appointment.endsAt},${appointment.assignee},${JSON.stringify(metadata)}::jsonb,${actor||null},${appointmentKey} FROM appointment_lock WHERE NOT EXISTS (SELECT 1 FROM customer_entries conflict WHERE conflict.type='appointment' AND ${appointment.metadata.availability}='busy' AND COALESCE(conflict.metadata->>'availability','busy')='busy' AND conflict.status<>'Canceled' AND conflict.starts_at<${appointment.endsAt} AND COALESCE(conflict.ends_at,conflict.starts_at+INTERVAL '1 hour')>${appointment.startsAt} AND (jsonb_array_length(COALESCE(conflict.metadata->'ownerIds','[]'::jsonb))=0 OR jsonb_array_length(${JSON.stringify(metadata.ownerIds||[])}::jsonb)=0 OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(conflict.metadata->'ownerIds','[]'::jsonb)) owner_id WHERE owner_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(metadata.ownerIds||[])}::jsonb))) OR (NULLIF(LOWER(conflict.assignee),'') IS NOT NULL AND LOWER(conflict.assignee)=LOWER(${appointment.assignee})))) ON CONFLICT DO NOTHING RETURNING *`;
    if(!rows[0] && appointmentKey){const concurrent=await priorAppointment();if(concurrent)return concurrent;}
    if(!rows[0])throw Object.assign(new Error("That time is already occupied for an assigned owner."),{code:"CONFLICT"});
    await audit(customerId,"appointment.created",`Added ${appointment.title}`,actor,{entryId:String(rows[0].id)});
    return mapChild(rows[0]);
  }
  const starts=payload.startsAt?new Date(payload.startsAt):null;
  if(starts&&Number.isNaN(starts.getTime()))throw Object.assign(new Error("Invalid appointment date."),{code:"VALIDATION"});
  const rows=await sql()`INSERT INTO customer_entries(customer_id,type,title,body,status,starts_at,ends_at,assignee,folder_id,name,kind,mime_type,size_bytes,storage_key,metadata,created_by_user_id) VALUES(${customerId},${type},${text(payload.title,240)},${text(payload.body,10000)},${text(payload.status,60)},${starts?starts.toISOString():null},${payload.endsAt||null},${text(payload.assignee,180)},${payload.folderId||null},${text(payload.name,300)},${kind},${text(payload.mimeType,180)},${Math.max(0,Number(payload.sizeBytes)||0)},${text(payload.storageKey,1000)},${JSON.stringify(payload.metadata||{})}::jsonb,${actor||null}) RETURNING *`;
  await audit(customerId,`${type}.created`,type==="note"?"Added a job note":`Added ${text(payload.title||payload.name||type,240)}`,actor,{entryId:String(rows[0].id),kind});
  return mapChild(rows[0]);
}

export async function getCalendarAppointment(entryId){await ensureCustomersSchema();const rows=await sql()`SELECT * FROM customer_entries WHERE id=${entryId} AND type='appointment' LIMIT 1`;const item=mapChild(rows[0]);return item?(await visibleCalendarItems([item]))[0]||null:null;}

export async function updateCalendarAppointment(entryId,payload,actor,{changeRequestId=null}={}){
  await ensureCustomersSchema();
  const current=await getCalendarAppointment(entryId);
  if(!current)return null;
  if(current.metadata?.dispatchId)throw Object.assign(new Error("Edit or cancel this crew schedule in Installers → Schedule so the crew receives the updated plan."),{code:"VALIDATION"});
  const merged=parseCalendarAppointment({type:"appointment",title:payload.title??current.title,body:payload.body??current.body,status:payload.status??current.status,startsAt:payload.startsAt??current.startsAt,endsAt:payload.endsAt??current.endsAt,assignee:payload.assignee??current.assignee,metadata:payload.metadata?{...current.metadata,...payload.metadata}:current.metadata});
  await assertAppointmentSlotAvailable({startsAt:merged.startsAt,endsAt:merged.endsAt,metadata:merged.metadata,excludeEntryId:entryId});
  const rows=await sql()`WITH appointment_lock AS (SELECT pg_advisory_xact_lock(721402026)),
    eligible_request AS MATERIALIZED (
      SELECT id FROM calendar_change_requests WHERE id=${changeRequestId}::bigint AND appointment_id=${entryId} AND status='pending' FOR UPDATE
    ), changed AS (
      UPDATE customer_entries SET title=${merged.title},body=${merged.body},status=${merged.status},starts_at=${merged.startsAt},
        ends_at=${merged.endsAt},assignee=${merged.assignee},metadata=${JSON.stringify(merged.metadata)}::jsonb,updated_at=NOW()
      FROM appointment_lock WHERE id=${entryId} AND type='appointment'
        AND (${changeRequestId}::bigint IS NULL OR EXISTS (SELECT 1 FROM eligible_request))
      RETURNING customer_entries.*
    ), reviewed AS (
      UPDATE calendar_change_requests SET status='approved', reviewer_user_id=${actor}, reviewed_at=NOW()
      WHERE id IN (SELECT id FROM eligible_request) AND EXISTS (SELECT 1 FROM changed)
    )
    SELECT * FROM changed`;
  if (!rows[0]) return null;
  await audit(current.customerId,"appointment.updated",`Updated ${merged.title}`,actor,{entryId:String(entryId),...payload});
  return mapChild(rows[0]);
}

export async function listCustomerAppointmentConflicts({assignee="",from,to,excludeEntryId=null}={}){await ensureCustomersSchema();const start=new Date(from),end=new Date(to);if(Number.isNaN(start.getTime())||Number.isNaN(end.getTime())||end<=start)throw Object.assign(new Error("Invalid availability window."),{code:"VALIDATION"});const excluded=String(excludeEntryId||"").trim();if(excluded&&!/^\d+$/.test(excluded))throw Object.assign(new Error("Invalid appointment exclusion."),{code:"VALIDATION"});const rows=await sql()`SELECT * FROM customer_entries WHERE type='appointment' AND status<>'Canceled' AND starts_at<${end.toISOString()} AND (COALESCE(ends_at,starts_at+INTERVAL '1 hour')>${start.toISOString()} OR (metadata->>'recurrence' IS NOT NULL AND metadata->>'recurrence'<>'none' AND COALESCE((metadata->>'recurrenceEnd')::date,DATE '9999-12-31')>=${start.toISOString()}::timestamptz::date)) AND (${text(assignee,180)||null}::text IS NULL OR assignee=${text(assignee,180)}) AND (${excluded||null}::bigint IS NULL OR id<>${excluded||null}) ORDER BY starts_at`;return visibleCalendarItems(customerAppointmentOverlaps(rows.map(mapChild),{from:start,to:end,excludeEntryId:excluded}));}

export async function listCalendarAppointments({from,to}={}){await ensureCustomersSchema();const start=new Date(from),end=new Date(to);if(Number.isNaN(start.getTime())||Number.isNaN(end.getTime())||end<=start)throw Object.assign(new Error("Invalid calendar window."),{code:"VALIDATION"});const rows=await sql()`SELECT * FROM customer_entries WHERE type='appointment' AND status<>'Canceled' AND starts_at<${end.toISOString()} AND (COALESCE(ends_at,starts_at+INTERVAL '1 hour')>${start.toISOString()} OR (metadata->>'recurrence' IS NOT NULL AND metadata->>'recurrence'<>'none' AND COALESCE((metadata->>'recurrenceEnd')::date,DATE '9999-12-31')>=${start.toISOString()}::timestamptz::date)) ORDER BY starts_at`;return visibleCalendarItems(customerAppointmentOverlaps(rows.map(mapChild),{from:start,to:end}));}

export async function deleteCalendarAppointment(entryId){await ensureCustomersSchema();const current=await getCalendarAppointment(entryId);if(!current)return null;if(current?.metadata?.dispatchId)throw Object.assign(new Error("Cancel this crew schedule in Installers → Schedule so the crew is notified."),{code:"VALIDATION"});const rows=await sql()`DELETE FROM customer_entries WHERE id=${entryId} AND type='appointment' RETURNING *`;return mapChild(rows[0]);}

export async function getCalendarPrivateNote(entryId,userId){await ensureCustomersSchema();const rows=await sql()`SELECT note,updated_at FROM calendar_private_notes WHERE appointment_id=${entryId} AND author_user_id=${userId} LIMIT 1`;return rows[0]?{note:rows[0].note||"",updatedAt:rows[0].updated_at}:null;}

export async function saveCalendarPrivateNote(entryId,userId,note){await ensureCustomersSchema();const value=text(note,10000);const rows=await sql()`INSERT INTO calendar_private_notes(appointment_id,author_user_id,note) VALUES(${entryId},${userId},${value}) ON CONFLICT(appointment_id,author_user_id) DO UPDATE SET note=EXCLUDED.note,updated_at=NOW() RETURNING note,updated_at`;return {note:rows[0].note,updatedAt:rows[0].updated_at};}

export async function setCalendarRsvp(entryId,userId,status){await ensureCustomersSchema();if(!["accepted","tentative","declined"].includes(status))throw Object.assign(new Error("Invalid RSVP status."),{code:"VALIDATION"});await sql()`INSERT INTO calendar_rsvps(appointment_id,participant_user_id,status) VALUES(${entryId},${userId},${status}) ON CONFLICT(appointment_id,participant_user_id) DO UPDATE SET status=EXCLUDED.status,updated_at=NOW()`;return {participantUserId:String(userId),status};}

export async function listCalendarRsvps(entryId){await ensureCustomersSchema();const rows=await sql()`SELECT participant_user_id,status,updated_at FROM calendar_rsvps WHERE appointment_id=${entryId}`;return rows.map((row)=>({participantUserId:String(row.participant_user_id),status:row.status,updatedAt:row.updated_at}));}

export async function createCalendarChangeRequest(entryId,userId,{patch={},explanation=""}={}){await ensureCustomersSchema();const rows=await sql()`INSERT INTO calendar_change_requests(appointment_id,requester_user_id,requested_patch,explanation) VALUES(${entryId},${userId},${JSON.stringify(patch)}::jsonb,${text(explanation,2000)}) RETURNING *`;return mapCalendarChangeRequest(rows[0]);}

export async function listCalendarChangeRequests(entryId){await ensureCustomersSchema();const rows=await sql()`SELECT * FROM calendar_change_requests WHERE appointment_id=${entryId} ORDER BY created_at DESC`;return rows.map(mapCalendarChangeRequest);}

export async function getCalendarChangeRequest(requestId){await ensureCustomersSchema();const rows=await sql()`SELECT * FROM calendar_change_requests WHERE id=${requestId} LIMIT 1`;return mapCalendarChangeRequest(rows[0]);}

function mapCalendarChangeRequest(row){return row?{id:String(row.id),appointmentId:String(row.appointment_id),requesterUserId:String(row.requester_user_id),requestedPatch:row.requested_patch||{},explanation:row.explanation||"",status:row.status,reviewerUserId:row.reviewer_user_id?String(row.reviewer_user_id):null,reviewedAt:row.reviewed_at,createdAt:row.created_at}:null;}

export async function listCalendarPrincipals(){await ensureCustomersSchema();const rows=await sql()`SELECT * FROM calendar_principals WHERE active=TRUE ORDER BY name`;return rows.map(mapCalendarPrincipal);}

function mapCalendarPrincipal(row){return row?{id:String(row.id),name:row.name,email:row.email||"",phone:row.phone||"",department:row.department||"",supervisorUserId:row.supervisor_user_id?String(row.supervisor_user_id):null,active:Boolean(row.active)}:null;}

export async function listCustomersPage({ q = "", status = "", label = "", assignee = "", limit = 50, cursorAt = null, cursorId = null, includeGovernmentProjects = true } = {}) {
  await ensureCustomerLabelsSchema();
  const query = text(q, 120), pattern = query ? `%${query}%` : null, pageSize = Math.min(100, Math.max(1, Number(limit) || 50));
  const normalizedLabel = text(label, 80).toLowerCase(), normalizedAssignee = text(assignee, 180).toLowerCase();
  const rows = await sql()`SELECT c.*,(SELECT COUNT(*) FROM customer_entries e WHERE e.customer_id=c.id AND e.type='appointment')::int AS appointment_count FROM customers c WHERE (${status || null}::text IS NULL OR c.status=${status || null}) AND (${pattern}::text IS NULL OR CONCAT_WS(' ',c.name,c.email,c.phone,c.job_name,c.address_1,c.city,c.state,c.postal_code) ILIKE ${pattern}) AND (${normalizedAssignee || null}::text IS NULL OR LOWER(c.assignee)=${normalizedAssignee || null}) AND (${normalizedLabel || null}::text IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(c.labels_json) label_value WHERE LOWER(label_value)=${normalizedLabel || null})) AND (${Boolean(includeGovernmentProjects)} OR NOT (c.labels_json @> ${JSON.stringify([GOVERNMENT_PROJECT_LABEL])}::jsonb)) AND (${cursorAt || null}::timestamptz IS NULL OR c.updated_at<${cursorAt || null}::timestamptz OR (c.updated_at=${cursorAt || null}::timestamptz AND c.id<${cursorId || null}::bigint)) ORDER BY c.updated_at DESC,c.id DESC LIMIT ${pageSize + 1}`;
  const hasNextPage = rows.length > pageSize, visible = hasNextPage ? rows.slice(0, pageSize) : rows;
  return { items: visible.map(mapCustomer), hasNextPage };
}

export async function ensureCustomerLabelsSchema() {
  if (labelsReadyPromise) return labelsReadyPromise;
  labelsReadyPromise = (async () => {
    await ensureCustomersSchema();
    const q = sql();
    await q`ALTER TABLE customers ADD COLUMN IF NOT EXISTS labels_json JSONB NOT NULL DEFAULT '[]'::jsonb`;
    await q`CREATE INDEX IF NOT EXISTS customers_labels_idx ON customers USING GIN (labels_json)`;
  })();
  try {
    await labelsReadyPromise;
  } catch (error) {
    labelsReadyPromise = null;
    throw error;
  }
}
export async function setCustomerLabels(id, value, actor) {
  await ensureCustomerLabelsSchema();
  const normalized = labels(value);
  await assertGovernmentWriteAccess(id, actor, { government: normalized.includes(GOVERNMENT_PROJECT_LABEL) });
  const currentRows = await sql()`SELECT labels_json FROM customers WHERE id=${id} LIMIT 1`;
  if (!currentRows[0]) return null;
  const current = labels(currentRows[0].labels_json);
  if (current.includes(GOVERNMENT_PROJECT_LABEL) && !normalized.includes(GOVERNMENT_PROJECT_LABEL)) {
    throw Object.assign(new Error("Government project designation cannot be removed after BidOps creation."), { code: "VALIDATION" });
  }
  const rows = await sql()`UPDATE customers SET labels_json=${JSON.stringify(normalized)}::jsonb,updated_at=NOW() WHERE id=${id} RETURNING *`;
  if (!rows[0]) return null;
  await audit(id, "customer.labels_updated", "Customer labels updated", actor, { labels: normalized });
  return mapCustomer(rows[0]);
}

export async function reviewCalendarChangeRequest(requestId, userId, status) {
  await ensureCustomersSchema();
  if (!["approved", "declined"].includes(status)) throw Object.assign(new Error("Invalid change request decision."), { code: "VALIDATION" });
  const [row] = await sql()`UPDATE calendar_change_requests SET status=${status}, reviewer_user_id=${userId}, reviewed_at=NOW()
    WHERE id=${requestId} AND status='pending' RETURNING *`;
  return mapCalendarChangeRequest(row);
}


export async function updateCustomer(id,payload,actor){await ensureCustomersSchema();await assertGovernmentWriteAccess(id,actor);const current=await getCustomer(id);if(!current)return null;
const v={...current,...validate(payload,{partial:true})};const rows=await sql()`UPDATE customers SET name=${v.name},email=${v.email||null},phone=${v.phone||null},phone_type=${v.phoneType},description=${v.description},job_name=${v.jobName},status=${v.status},organization=${v.organization},assignee=${v.assignee},source=${v.source},address_1=${v.address1||null},address_2=${v.address2||null},city=${v.city||null},state=${v.state||null},postal_code=${v.postalCode||null},country=${v.country},customer_same_address=${v.customerSameAddress},customer_address=${JSON.stringify(v.customerAddress||{})}::jsonb,updated_at=NOW() WHERE id=${id} RETURNING *`;await audit(id,"customer.updated",payload.status&&payload.status!==current.status?`Status changed from ${current.status} to ${payload.status}`:"Customer and job information updated",actor,payload);return mapCustomer(rows[0]);}
export async function deleteCustomer(id,actor){await ensureCustomersSchema();await assertGovernmentWriteAccess(id,actor);const current=await getCustomer(id);if(!current)return false;await audit(id,"customer.deleted",`Deleted ${current.jobName}`,actor);await sql()`DELETE FROM customers WHERE id=${id}`;return true;}

export async function deleteEntry(customerId, entryId, actor) {
  await ensureCustomersSchema();
  await assertGovernmentWriteAccess(customerId, actor);
  const existing = await sql()`SELECT * FROM customer_entries WHERE id=${entryId} AND customer_id=${customerId} LIMIT 1`;
  if (!existing[0]) return null;
  const block = agreementRemovalBlock(existing[0]);
  if (block) throw Object.assign(new Error(block), {code:"CONFLICT"});
  if(existing[0].metadata?.dispatchId)throw Object.assign(new Error("Cancel this crew schedule in Installers → Schedule so the crew is notified."),{code:"VALIDATION"});
  if (existing[0].type === "folder") {
    await sql()`UPDATE customer_entries SET folder_id=NULL,updated_at=NOW() WHERE customer_id=${customerId} AND folder_id=${entryId}`;
  }
  // A signature or version may have been saved since the permission check.
  const rows = await sql()`DELETE FROM customer_entries WHERE id=${entryId} AND customer_id=${customerId}
    AND metadata IS NOT DISTINCT FROM ${JSON.stringify(existing[0].metadata)}::jsonb RETURNING *`;
  if (!rows.length) throw Object.assign(new Error("The entry changed. Refresh before removing it."), {code:"CONFLICT"});
  await audit(customerId, `${rows[0].type}.deleted`, `Removed ${rows[0].title || rows[0].name || rows[0].type}`, actor, { entryId: String(entryId) });
  return mapChild(rows[0]);
}
async function updateEntryLegacy(customerId,entryId,payload,actor){await ensureCustomersSchema();const starts=payload.startsAt?new Date(payload.startsAt):null;if(starts&&Number.isNaN(starts.getTime()))throw Object.assign(new Error("Invalid appointment date."),{code:"VALIDATION"});const metadata=payload.metadata&&typeof payload.metadata==="object"?JSON.stringify(payload.metadata):null;const rows=await sql()`UPDATE customer_entries SET title=COALESCE(${payload.title===undefined?null:text(payload.title,240)},title),body=COALESCE(${payload.body===undefined?null:text(payload.body,10000)},body),status=COALESCE(${payload.status===undefined?null:text(payload.status,60)},status),starts_at=COALESCE(${starts?starts.toISOString():null},starts_at),ends_at=COALESCE(${payload.endsAt||null},ends_at),assignee=COALESCE(${payload.assignee===undefined?null:text(payload.assignee,180)},assignee),metadata=COALESCE(${metadata}::jsonb,metadata),updated_at=NOW() WHERE id=${entryId} AND customer_id=${customerId} RETURNING *`;if(!rows[0])return null;await audit(customerId,`${rows[0].type}.updated`,`Updated ${rows[0].title||rows[0].name||rows[0].type}`,actor,{entryId:String(entryId),...payload});return mapChild(rows[0]);}


export async function updateEntry(customerId,entryId,payload,actor){
  await ensureCustomersSchema();
  await assertGovernmentWriteAccess(customerId, actor);
  const rows=await sql()`SELECT * FROM customer_entries WHERE id=${entryId} AND customer_id=${customerId} LIMIT 1`;
  if(rows[0]?.metadata?.agreementSubmission?.status==="submitted")throw Object.assign(new Error("Signed Agreements are retained unchanged."),{code:"CONFLICT"});
  if(payload.metadata)for(const key of ["paypalInvoice","agreementSubmission","estimateSnapshot","templateVersion","formFields","pdfDraft"]){if(JSON.stringify(payload.metadata[key])!==JSON.stringify(rows[0]?.metadata?.[key]))throw Object.assign(new Error("Use the document workflow to change generated signing information."),{code:"VALIDATION"});}
  if(rows[0]?.type==="appointment")return updateCalendarAppointment(entryId,payload,actor);
  return updateEntryLegacy(customerId,entryId,payload,actor);
}

const CUSTOMER_SEARCH_STOP_WORDS=new Set(["a","an","and","at","client","customer","for","operator","in","is","lives","of","the"]);
function customerSearchTokens(value){return [...new Set(text(value,240).toLowerCase().replace(/[^a-z0-9@.+-]+/g," ").split(/\s+/).filter((term)=>term&&(term.length>1||/^\d+$/.test(term))&&!CUSTOMER_SEARCH_STOP_WORDS.has(term)))].slice(0,10);}
export async function searchSalesCustomers({query="",name="",email="",phone="",address="",city="",state="",postalCode="",limit=20}={}){
  await ensureCustomersSchema();
  const values={name:text(name,180),email:text(email,320).toLowerCase(),phone:text(phone,60).replace(/\D/g,""),address:text(address,300),city:text(city,120),state:text(state,80),postalCode:text(postalCode,30)};
  const tokens=customerSearchTokens(query),tokensJson=JSON.stringify(tokens),take=Math.min(50,Math.max(1,Number(limit)||20));
  if(!tokens.length&&!Object.values(values).some(Boolean))return [];
  const patterns=Object.fromEntries(Object.entries(values).map(([key,value])=>[key,value?`%${value}%`:null]));
  const rows=await sql()`SELECT c.*,(SELECT COUNT(*) FROM customer_entries e WHERE e.customer_id=c.id AND e.type='appointment')::int AS appointment_count
    FROM customers c
    WHERE (${patterns.name}::text IS NULL OR c.name ILIKE ${patterns.name})
      AND (${patterns.email}::text IS NULL OR LOWER(COALESCE(c.email,'')) LIKE ${patterns.email})
      AND (${patterns.phone}::text IS NULL OR regexp_replace(COALESCE(c.phone,''),'[^0-9]','','g') LIKE ${patterns.phone})
      AND (${patterns.address}::text IS NULL OR CONCAT_WS(' ',c.address_1,c.address_2,c.city,c.state,c.postal_code) ILIKE ${patterns.address})
      AND (${patterns.city}::text IS NULL OR COALESCE(c.city,'') ILIKE ${patterns.city})
      AND (${patterns.state}::text IS NULL OR COALESCE(c.state,'') ILIKE ${patterns.state})
      AND (${patterns.postalCode}::text IS NULL OR COALESCE(c.postal_code,'') ILIKE ${patterns.postalCode})
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(${tokensJson}::jsonb) AS requested(term)
        WHERE CONCAT_WS(' ',c.name,c.email,c.phone,c.job_name,c.address_1,c.address_2,c.city,c.state,c.postal_code) NOT ILIKE ('%'||requested.term||'%')
      )
    ORDER BY CASE WHEN ${values.name||null}::text IS NOT NULL AND LOWER(c.name)=LOWER(${values.name||null}) THEN 0 WHEN ${patterns.name}::text IS NOT NULL AND c.name ILIKE ${patterns.name} THEN 1 ELSE 2 END,c.updated_at DESC
    LIMIT ${take}`;
  return rows.map(mapCustomer);
}

export async function createGeneratedProposalEntry(customerId,payload,actor){
  await ensureCustomersSchema();
  await assertGovernmentWriteAccess(customerId,actor);
  const sourceEstimateId=text(payload?.metadata?.sourceEstimateId,120);
  if(!sourceEstimateId)throw Object.assign(new Error("A source estimate is required for a generated proposal."),{code:"VALIDATION"});
  const metadata={...(payload.metadata||{}),sourceEstimateId};
  const idempotencyKey=`customer-proposal:${customerId}:${sourceEstimateId}`;
  const inserted=await sql()`INSERT INTO customer_entries(customer_id,type,title,status,name,kind,mime_type,size_bytes,storage_key,metadata,created_by_user_id,idempotency_key)
    VALUES(${customerId},'file',${text(payload.title,240)},${text(payload.status,60)},${text(payload.name,300)},'proposal',${text(payload.mimeType,180)},${Math.max(0,Number(payload.sizeBytes)||0)},${text(payload.storageKey,1000)},${JSON.stringify(metadata)}::jsonb,${actor||null},${idempotencyKey})
    ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL AND status<>'Archived' DO NOTHING RETURNING *`;
  if(inserted[0]){
    await audit(customerId,"file.created",`Added ${text(payload.title||payload.name||"proposal",240)}`,actor,{entryId:String(inserted[0].id),kind:"proposal"});
    return {entry:mapChild(inserted[0]),created:true};
  }
  const existing=await sql()`SELECT * FROM customer_entries WHERE idempotency_key=${idempotencyKey} AND status<>'Archived' LIMIT 1`;
  if(!existing[0])throw Object.assign(new Error("Unable to resolve the generated proposal."),{code:"CONFLICT"});
  return {entry:mapChild(existing[0]),created:false};
}
export async function replaceCustomerFileVersion(customerId,entryId,{expectedStorageKey,storageKey,sizeBytes,metadata},actor){await ensureCustomersSchema();await assertGovernmentWriteAccess(customerId,actor);const details=JSON.stringify({entryId:String(entryId),storageKey,versionId:metadata?.pdfCurrentVersionId});const rows=await sql()`WITH updated AS (UPDATE customer_entries SET storage_key=${text(storageKey,1000)},size_bytes=${Math.max(0,Number(sizeBytes)||0)},mime_type='application/pdf',metadata=${JSON.stringify(metadata||{})}::jsonb,updated_at=NOW() WHERE id=${entryId} AND customer_id=${customerId} AND type='file' AND storage_key=${text(expectedStorageKey,1000)} AND metadata->'agreementSubmission'->>'status' IS DISTINCT FROM 'submitted' RETURNING *),logged AS (INSERT INTO customer_audit(customer_id,action,summary,actor_user_id,details) SELECT ${customerId},'file.pdf_version_created','Saved a new PDF version of '||COALESCE(NULLIF(updated.name,''),NULLIF(updated.title,''),'document'),${actor||null},${details}::jsonb FROM updated RETURNING id) SELECT updated.* FROM updated LEFT JOIN logged ON TRUE`;if(!rows[0]){const existing=await sql()`SELECT id FROM customer_entries WHERE id=${entryId} AND customer_id=${customerId} LIMIT 1`;if(!existing[0])return null;throw Object.assign(new Error("This PDF changed in another window. Reload before saving."),{code:"CONFLICT"});}return mapChild(rows[0]);}
export async function finalizeCustomerAgreement(customerId, entryId, { expectedStorageKey, storageKey, sizeBytes, metadata, expectedInviteTokenHash=null }, actor) {
  await ensureCustomersSchema();
  await assertGovernmentWriteAccess(customerId, actor);
  const rows = await sql()`WITH signed AS (
    UPDATE customer_entries SET storage_key=${storageKey},size_bytes=${sizeBytes},status='Signed',metadata=${JSON.stringify(metadata)}::jsonb,updated_at=NOW()
    WHERE customer_id=${customerId} AND id=${entryId} AND kind='agreement' AND storage_key=${expectedStorageKey}
      AND metadata->'agreementSubmission'->>'status' IS DISTINCT FROM 'submitted'
      AND (${expectedInviteTokenHash}::text IS NULL OR (metadata->'signatureInvite'->>'tokenHash'=${expectedInviteTokenHash} AND metadata->'signatureInvite'->>'status'='processing'))
    RETURNING *
  ), handoff AS (
    INSERT INTO customer_entries(customer_id,type,title,body,status,kind,metadata,created_by_user_id,idempotency_key)
    SELECT customer_id,'note','Project handoff','Signed agreement ready for review. Confirm scope, assign a project lead and schedule kickoff.',
      'Awaiting project review','due_production',
      ${JSON.stringify({source:'agreement_handoff',sourceAgreementId:String(entryId),signedAt:metadata.signedAt,representativeId:metadata.agreementSubmission.representative.id,productionReleased:false})}::jsonb,
      ${actor||null},${`due-production:${customerId}:${entryId}`} FROM signed RETURNING id
  ), logged AS (
    INSERT INTO customer_audit(customer_id,action,summary,actor_user_id,details)
    SELECT customer_id,'agreement.submitted','Submitted completed Agreement and signed document pack',${actor||null},
      ${JSON.stringify({entryId:String(entryId),sha256:metadata.agreementSubmission.sha256,representativeId:metadata.agreementSubmission.representative.id})}::jsonb FROM signed RETURNING id
  ) SELECT signed.* FROM signed CROSS JOIN handoff CROSS JOIN logged`;
  if (!rows[0]) throw Object.assign(new Error('This Agreement was already submitted or changed. Reload to view the saved document.'),{code:'CONFLICT'});
  return mapChild(rows[0]);
}

export async function createGeneratedAgreementEntry(customerId,payload,actor) {
  await ensureCustomersSchema();
  await assertGovernmentWriteAccess(customerId,actor);
  const key=`customer-agreement:${customerId}:${payload.metadata.sourceProposalId}`;
  const rows=await sql()`INSERT INTO customer_entries(customer_id,type,title,status,name,kind,mime_type,size_bytes,storage_key,metadata,created_by_user_id,idempotency_key)
    VALUES(${customerId},'file',${payload.title},${payload.status},${payload.name},'agreement','application/pdf',${payload.sizeBytes},${payload.storageKey},${JSON.stringify(payload.metadata)}::jsonb,${actor||null},${key})
    ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL AND status<>'Archived' DO NOTHING RETURNING *`;
  if(rows[0]) {
    await audit(customerId,'file.created','Prepared Agreement from selected Proposal',actor,{entryId:String(rows[0].id),proposalId:payload.metadata.sourceProposalId});
    return {entry:mapChild(rows[0]),created:true};
  }
  const existing=await sql()`SELECT * FROM customer_entries WHERE idempotency_key=${key} AND status<>'Archived' LIMIT 1`;
  if(!existing[0])throw Object.assign(new Error('The Agreement changed. Refresh the customer.'),{code:'CONFLICT'});
  return {entry:mapChild(existing[0]),created:false};
}
