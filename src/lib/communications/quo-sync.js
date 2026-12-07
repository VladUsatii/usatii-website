import 'server-only';
import { neon } from '@/lib/database';
import { ensureCommunicationsSchema, findOrCreateContactByPhone, ensureThreadForContact } from '@/lib/communications/store';
import { quoRequest, quoConfigured, quoDirection, quoCallStatus } from './quo';
import { normalizePhoneToE164 } from '@/lib/communications/normalizePhone';
import { withRealtimeSql } from '@/lib/realtime/server';
const sqlClient = () => withRealtimeSql(neon(process.env.DATABASE_URL));
let schemaPromise;
export function ensureQuoSchema() {
  return schemaPromise ||= (async () => {
    await ensureCommunicationsSchema(); const sql = sqlClient();
    await sql`CREATE TABLE IF NOT EXISTS communication_quo_sync (id TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
    await sql`CREATE TABLE IF NOT EXISTS communication_quo_contacts (id TEXT NOT NULL,phone TEXT NOT NULL,name TEXT NOT NULL,email TEXT,company TEXT,PRIMARY KEY(id,phone))`;
    await sql`CREATE TABLE IF NOT EXISTS communication_quo_jobs (id TEXT PRIMARY KEY, phone_number_id TEXT NOT NULL, participants JSONB NOT NULL, activity_at TIMESTAMPTZ, synced_at TIMESTAMPTZ, message_cursor TEXT, call_cursor TEXT, messages_done BOOLEAN NOT NULL DEFAULT FALSE, calls_done BOOLEAN NOT NULL DEFAULT FALSE, error TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS communication_quo_message_unique ON communication_messages(inbox_id,external_message_id) WHERE external_message_id LIKE 'quo:%'`;
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS communication_quo_call_unique ON communication_calls(inbox_id,external_call_id) WHERE external_call_id LIKE 'quo:%'`;
  })().catch(error => { schemaPromise = null; throw error; });
}

export async function syncQuoNumbers() {
  const { data: numbers } = await quoRequest('phone-numbers');
  const sql = sqlClient();
  const staff = await sql`SELECT id,lower(email) AS email FROM staff_users WHERE status='active'`;
  for (const number of numbers) {
    const members = number.users.map(user => staff.find(person => person.email === user.email.toLowerCase())?.id).filter(Boolean).map(String);
    // A dedicated Quo inbox keeps the existing Asterisk voice routing intact.
    const existing = await sql`SELECT id FROM communication_inboxes WHERE provider='quo' AND provider_external_id=${number.id} LIMIT 1`;
    if (!existing.length) await sql`INSERT INTO communication_inboxes(name,emoji,phone_number,phone_number_e164,provider,provider_external_id,assigned_user_ids_json,is_default) VALUES (${`Quo · ${number.name || number.number}`} ,${number.symbol || '📞'},${number.number},${number.number},'quo',${number.id},${JSON.stringify(members)}::jsonb,FALSE)`;
    else await sql`UPDATE communication_inboxes SET name=${`Quo · ${number.name || number.number}`},assigned_user_ids_json=${JSON.stringify(members)}::jsonb,phone_number=${number.number},phone_number_e164=${number.number},updated_at=NOW() WHERE id=${existing[0].id}`;
  }
  const users = Object.fromEntries(numbers.flatMap(number => number.users.map(user => [user.id, staff.find(person => person.email === user.email.toLowerCase())?.id || null])));
  await sql`INSERT INTO communication_quo_sync(id,data) VALUES ('users',${JSON.stringify(users)}::jsonb) ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW()`;
  return numbers;
}

export async function syncQuoContacts() {
  const sql = sqlClient();
  const [state] = await sql`SELECT data FROM communication_quo_sync WHERE id='contacts'`;
  const page = await quoRequest('contacts', { query: { maxResults: 50, pageToken: state?.data?.cursor } });
  const contacts=[];
  for (const contact of page.data) {
    const fields=contact.defaultFields || {},name=[fields.firstName,fields.lastName].filter(Boolean).join(' ').trim();
    for(const entry of fields.phoneNumbers || []) { const phone=normalizePhoneToE164(entry.value); if(phone && name) contacts.push({id:contact.id,phone,name,email:fields.emails?.[0]?.value || null,company:fields.company || null}); }
  }
  const unique=[...new Map(contacts.map(contact=>[`${contact.id}:${contact.phone}`,contact])).values()];
  if(unique.length) {
    await sql`INSERT INTO communication_quo_contacts(id,phone,name,email,company) SELECT * FROM jsonb_to_recordset(${JSON.stringify(unique)}::jsonb) AS contact(id text,phone text,name text,email text,company text) ON CONFLICT(id,phone) DO UPDATE SET name=EXCLUDED.name,email=EXCLUDED.email,company=EXCLUDED.company`;
    await sql`UPDATE communication_contacts contact SET name=source.name,email=COALESCE(contact.email,source.email),company=COALESCE(contact.company,source.company) FROM (SELECT phone,min(name) name,min(email) email,min(company) company FROM communication_quo_contacts GROUP BY phone HAVING count(*)=1) source WHERE contact.phone_e164=source.phone AND (contact.name=contact.phone OR contact.name=contact.phone_e164)`;
  }
  await sql`INSERT INTO communication_quo_sync(id,data) VALUES ('contacts',${JSON.stringify({ cursor: page.nextPageToken || null })}::jsonb) ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW()`;
}

const targetCache = new Map();
async function targetFor(record, participants) {
  const cacheKey = `${record.phoneNumberId}:${participants?.[0]}`;
  let target = targetCache.get(cacheKey);
  if (target && target.until > Date.now()) return { ...target, userId: target.users?.[record.answeredBy || record.initiatedBy || record.userId] || null };
  const sql = sqlClient();
  const [inbox] = await sql`SELECT * FROM communication_inboxes WHERE provider='quo' AND provider_external_id=${record.phoneNumberId} LIMIT 1`;
  if (!inbox) throw new Error('Quo inbox not found.');
  const phone = participants?.[0];
  if (!/^\+[1-9]\d{6,14}$/.test(phone || '')) throw new Error('Quo participant phone is missing.');
  const candidates = await sql`SELECT name FROM communication_quo_contacts WHERE phone=${phone} LIMIT 2`;
  const contact = await findOrCreateContactByPhone({ phoneNumber: phone, fallbackName: candidates.length===1 ? candidates[0].name : phone });
  // Link only when one customer has this exact phone number.
  if (!contact.customerId) await sql`UPDATE communication_contacts SET customer_id=match.id,name=CASE WHEN communication_contacts.name=communication_contacts.phone OR communication_contacts.name=communication_contacts.phone_e164 THEN match.name ELSE communication_contacts.name END FROM (SELECT min(id) AS id,min(name) AS name FROM customers WHERE regexp_replace(phone,'[^0-9]','','g')=ANY(${[phone.slice(1),...(phone.startsWith('+1')?[phone.slice(2)]:[])]}::text[]) HAVING count(*)=1) match WHERE communication_contacts.id=${contact.id} AND communication_contacts.customer_id IS NULL`;
  const thread = await ensureThreadForContact({ contactId: contact.id, inboxId: String(inbox.id) });
  const [users] = await sql`SELECT data FROM communication_quo_sync WHERE id='users'`;
  target = { inbox, contact, thread, users: users?.data || {}, until: Date.now()+60000 };
  if (targetCache.size>500) targetCache.clear();
  targetCache.set(cacheKey,target);
  return { ...target, userId: target.users[record.answeredBy || record.initiatedBy || record.userId] || null };
}

async function refreshThread(threadId, { inbound = false, isNew = false, live = false, unreadDelta = 1 } = {}) {
  const sql = sqlClient();
  await sql`WITH events AS (
    SELECT created_at,direction,body AS preview FROM communication_messages WHERE thread_id=${threadId}
    UNION ALL SELECT created_at,direction,CASE WHEN status='missed' THEN 'Missed call' WHEN status='ringing' THEN 'Incoming call' ELSE 'Call ended' END FROM communication_calls WHERE thread_id=${threadId}
  ), latest AS (SELECT * FROM events ORDER BY created_at DESC LIMIT 1), times AS (SELECT max(created_at) FILTER(WHERE direction='inbound') inbound_at,max(created_at) FILTER(WHERE direction='outbound') outbound_at,min(created_at) first_at FROM events)
  UPDATE communication_threads SET last_activity_at=latest.created_at,last_preview=left(latest.preview,240),last_inbound_at=times.inbound_at,last_outbound_at=times.outbound_at,created_at=LEAST(communication_threads.created_at,times.first_at),is_unresponded=(times.inbound_at IS NOT NULL AND (times.outbound_at IS NULL OR times.inbound_at>times.outbound_at)),unread_count=unread_count+${inbound && isNew && live ? unreadDelta : 0},updated_at=NOW() FROM latest,times WHERE id=${threadId}`;
}

export async function importQuoBatch(kind, records, { live = false, participants } = {}) {
  if (!records.length) return {};
  const first = records[0];
  const people = participants || (kind==='calls' ? first.participants : quoDirection(first.direction)==='inbound' ? [first.from] : first.to);
  if (!people || people.length!==1) return { skipped: 'group' };
  const { inbox,contact,thread,users } = await targetFor(first,people);
  const sql = sqlClient();
  const unique = [...new Map(records.map(record=>[record.id,record])).values()];
  const normalized = unique.map(record => {
    if (!record.id || record.phoneNumberId!==first.phoneNumberId || !record.createdAt) throw new Error('Invalid Quo record.');
    const direction=quoDirection(record.direction), userId=users[record.answeredBy || record.initiatedBy || record.userId] || null;
    return { id:`quo:${record.id}`, direction, user_id:userId, created_at:record.createdAt, updated_at:record.updatedAt || record.createdAt,
      status:kind==='calls'?quoCallStatus(record):direction==='inbound'?'delivered':(['queued','sent','delivered','read','failed'].includes(record.status)?record.status:['undelivered','rejected'].includes(record.status)?'failed':'sent'),
      body:record.text || 'Attachment', attachments:record.media || [], ended_at:record.completedAt || null, duration:Math.max(0,Number(record.duration)||0),
      from_number:direction==='inbound'?people[0]:inbox.phone_number_e164,to_number:direction==='outbound'?people[0]:inbox.phone_number_e164 };
  });
  const payload=JSON.stringify(normalized);
  let rows;
  if (kind==='messages') rows=await sql`INSERT INTO communication_messages(thread_id,contact_id,inbox_id,direction,channel,body,status,external_message_id,author_user_id,attachments_json,created_at,updated_at)
    SELECT ${thread.id},${contact.id},${inbox.id},item.direction,'sms',item.body,item.status,item.id,item.user_id,item.attachments,item.created_at,item.updated_at
    FROM jsonb_to_recordset(${payload}::jsonb) AS item(id text,direction text,body text,status text,user_id bigint,attachments jsonb,created_at timestamptz,updated_at timestamptz)
    ON CONFLICT(inbox_id,external_message_id) WHERE external_message_id LIKE 'quo:%' DO UPDATE SET status=EXCLUDED.status,body=EXCLUDED.body,attachments_json=EXCLUDED.attachments_json,updated_at=EXCLUDED.updated_at WHERE communication_messages.updated_at<=EXCLUDED.updated_at RETURNING direction,(xmax=0) AS inserted`;
  else rows=await sql`INSERT INTO communication_calls(thread_id,contact_id,inbox_id,direction,status,started_at,ended_at,duration_seconds,external_call_id,initiated_by_user_id,from_number_e164,to_number_e164,created_at,updated_at)
    SELECT ${thread.id},${contact.id},${inbox.id},item.direction,item.status,item.created_at,item.ended_at,item.duration,item.id,item.user_id,item.from_number,item.to_number,item.created_at,item.updated_at
    FROM jsonb_to_recordset(${payload}::jsonb) AS item(id text,direction text,status text,user_id bigint,created_at timestamptz,updated_at timestamptz,ended_at timestamptz,duration integer,from_number text,to_number text)
    ON CONFLICT(inbox_id,external_call_id) WHERE external_call_id LIKE 'quo:%' DO UPDATE SET status=EXCLUDED.status,ended_at=EXCLUDED.ended_at,duration_seconds=EXCLUDED.duration_seconds,initiated_by_user_id=COALESCE(EXCLUDED.initiated_by_user_id,communication_calls.initiated_by_user_id),updated_at=EXCLUDED.updated_at WHERE communication_calls.updated_at<=EXCLUDED.updated_at RETURNING direction,(xmax=0) AS inserted`;
  const inboundCount=rows.filter(row=>row.inserted && row.direction==='inbound').length;
  await refreshThread(thread.id, { inbound: Boolean(inboundCount), isNew: Boolean(inboundCount), live, unreadDelta:inboundCount });
  return { threadId:thread.id, created:rows.some(row=>row.inserted), count:records.length };
}
export async function importQuoMessage(message, options={}) { return importQuoBatch('messages',[message],options); }
export async function importQuoCall(call, options={}) { return importQuoBatch('calls',[call],options); }

export async function syncQuoRecording(id) {
  const {data}=await quoRequest(`call-recordings/${id}`);
  const recording=data?.find(item=>item.url && item.status==='completed');
  if(recording) await sqlClient()`UPDATE communication_calls SET recording_url=${recording.url},recording_status='ready' WHERE external_call_id=${`quo:${id}`} AND recording_deleted_at IS NULL`;
}

// Called exclusively by the staff-triggered summary action; never from sync or webhooks.
export async function summarizeQuoCallOnDemand(call) {
  const id=call.externalCallId.slice(4),sql=sqlClient(),lockId=`summary:${id}`;
  await ensureQuoSchema();
  const lease=await sql`INSERT INTO communication_quo_sync(id,data) VALUES (${lockId},jsonb_build_object('until',(NOW()+INTERVAL '5 minutes')::text)) ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data WHERE (communication_quo_sync.data->>'until')::timestamptz<NOW() RETURNING id`;
  if(!lease.length)throw Object.assign(new Error('This call is already being summarized. Please try again shortly.'),{status:409});
  try {
    await enrichQuoCall(id);
    const {getCallById,updateCallById}=await import('@/lib/communications/store');
    const fresh=await getCallById(call.id);
    if(fresh.summaryText)return fresh;
    if(!fresh.transcriptText)throw Object.assign(new Error('This call’s transcript is not ready yet. Please try again later.'),{status:409});
    return await updateCallById({callId:call.id,patch:{regenerateSummary:true}});
  } finally { await sql`DELETE FROM communication_quo_sync WHERE id=${lockId}`; }
}

export async function enrichQuoCall(id) {
  const sql = sqlClient();
  const optional = async path => { try { return (await quoRequest(path)).data; } catch (error) { if ([400,402,403,404].includes(error.status)) return null; throw error; } };
  // Sequential requests leave room for live traffic within Quo's API rate limit.
  const summary = await optional(`call-summaries/${id}`);
  const transcript = await optional(`call-transcripts/${id}`);
  const recordings = await optional(`call-recordings/${id}`);
  const text = (transcript?.dialogue || []).map(item => `${item.identifier || item.userId || 'Speaker'}: ${item.content || item.text || ''}`).join('\n');
  const recording = recordings?.find(item => item.url && item.status==='completed');
  await sql`UPDATE communication_calls SET summary_text=COALESCE(${summary?.summary?.join('\n') || null},summary_text),next_steps_json=COALESCE(${summary?.nextSteps ? JSON.stringify(summary.nextSteps) : null}::jsonb,next_steps_json),transcript_text=COALESCE(${text || null},transcript_text),recording_url=COALESCE(${recording?.url || null},recording_url),recording_status=CASE WHEN ${Boolean(recording)} THEN 'ready' ELSE recording_status END WHERE external_call_id=${`quo:${id}`}`;

}

export async function syncQuo({ budgetMs = 220000 } = {}) {
  if (!quoConfigured()) return { configured: false };
  await ensureQuoSchema(); const sql = sqlClient();
  const lease = await sql`INSERT INTO communication_quo_sync(id,data) VALUES ('lock',jsonb_build_object('until',(NOW()+INTERVAL '5 minutes')::text)) ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data WHERE (communication_quo_sync.data->>'until')::timestamptz<NOW() RETURNING id`;
  if (!lease.length) return { busy: true };
  const started = Date.now(); let processed = 0;
  try {
    const numbers=await syncQuoNumbers();
    await syncQuoContacts();
    // Discover every line independently so a busy marketing line cannot delay other inboxes.
    for(const number of numbers) {
      if(Date.now()-started>budgetMs)break;
      const scanId=`scan:${number.id}`;
      const [scan]=await sql`SELECT data FROM communication_quo_sync WHERE id=${scanId}`;
      const page=await quoRequest('conversations',{query:{phoneNumbers:[number.id],maxResults:100,pageToken:scan?.data?.cursor}});
      const conversations=page.data.filter(conversation=>!conversation.deletedAt && conversation.participants.length===1).map(conversation=>({id:conversation.id,phone_number_id:conversation.phoneNumberId,participants:conversation.participants,activity_at:conversation.lastActivityAt || conversation.createdAt}));
      if(conversations.length)await sql`INSERT INTO communication_quo_jobs(id,phone_number_id,participants,activity_at)
        SELECT * FROM jsonb_to_recordset(${JSON.stringify(conversations)}::jsonb) AS conversation(id text,phone_number_id text,participants jsonb,activity_at timestamptz)
        ON CONFLICT(id) DO UPDATE SET activity_at=EXCLUDED.activity_at,messages_done=CASE WHEN communication_quo_jobs.synced_at IS NOT NULL AND EXCLUDED.activity_at>communication_quo_jobs.synced_at THEN FALSE ELSE communication_quo_jobs.messages_done END,calls_done=CASE WHEN communication_quo_jobs.synced_at IS NOT NULL AND EXCLUDED.activity_at>communication_quo_jobs.synced_at THEN FALSE ELSE communication_quo_jobs.calls_done END
        WHERE communication_quo_jobs.activity_at IS DISTINCT FROM EXCLUDED.activity_at
          OR (EXCLUDED.activity_at > communication_quo_jobs.synced_at AND (communication_quo_jobs.messages_done OR communication_quo_jobs.calls_done))`;
      await sql`INSERT INTO communication_quo_sync(id,data) VALUES (${scanId},${JSON.stringify({cursor:page.nextPageToken || null})}::jsonb) ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW()`;
    }
    const jobs=await sql`WITH pending AS (SELECT *,row_number() OVER(PARTITION BY phone_number_id ORDER BY updated_at ASC) AS priority FROM communication_quo_jobs WHERE NOT(messages_done AND calls_done)) SELECT * FROM pending ORDER BY priority,activity_at DESC LIMIT 100`;
    for (const job of jobs) {
      if (Date.now()-started>budgetMs) break;
      try {
        for (const type of ['messages','calls']) {
          if ((type==='messages'?job.messages_done:job.calls_done) || Date.now()-started>budgetMs) continue;
          const result = await quoRequest(type, { query: { phoneNumberId: job.phone_number_id, participants: job.participants, maxResults: 100, pageToken: type==='messages'?job.message_cursor:job.call_cursor, createdAfter: job.synced_at ? new Date(new Date(job.synced_at).getTime()-86400000).toISOString() : undefined } });
          await importQuoBatch(type,result.data,{ participants:job.participants });
          if (type==='messages') await sql`UPDATE communication_quo_jobs SET message_cursor=${result.nextPageToken || null},messages_done=${!result.nextPageToken},updated_at=NOW(),error=NULL WHERE id=${job.id}`;
          else await sql`UPDATE communication_quo_jobs SET call_cursor=${result.nextPageToken || null},calls_done=${!result.nextPageToken},updated_at=NOW(),error=NULL WHERE id=${job.id}`;
        }
        await sql`UPDATE communication_quo_jobs SET synced_at=activity_at WHERE id=${job.id} AND messages_done AND calls_done`;
        processed++;
      } catch (error) { await sql`UPDATE communication_quo_jobs SET error=${error.message},updated_at=NOW() WHERE id=${job.id}`; }
    }
    const [counts] = await sql`SELECT count(*)::int total,count(*) FILTER(WHERE messages_done AND calls_done)::int complete,count(*) FILTER(WHERE error IS NOT NULL)::int errors FROM communication_quo_jobs`;
    await sql`INSERT INTO communication_quo_sync(id,data) VALUES ('status',${JSON.stringify({ ...counts, processed, syncedAt: new Date().toISOString() })}::jsonb) ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW()`;
    return { configured: true, processed, ...counts };
  } finally { await sql`DELETE FROM communication_quo_sync WHERE id='lock'`; }
}

export async function receiveQuoEvent(payload) {
  if(['call.summary.completed','call.transcript.completed'].includes(payload.type))return {ignored:true};
  await ensureQuoSchema();
  const object = payload.data?.resource || payload.data?.object || payload.data;
  if (!object?.id && !object?.callId) throw new Error('Missing Quo event resource.');
  if (payload.type?.startsWith('message.')) {
    const message = (await quoRequest(`messages/${object.id}`)).data;
    return importQuoMessage(message,{ live: true });
  }
  if (payload.type?.startsWith('call.')) {
    const id = object.callId || object.id;
    const call = (await quoRequest(`calls/${id}`)).data;
    const result=await importQuoCall(call,{ live: true });
    if(payload.type==='call.recording.completed') await syncQuoRecording(id);
    return result;
  }
  return { ignored: true };
}
