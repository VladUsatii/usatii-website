import { portalDatabaseUrl } from '@/lib/portal/database';
import 'server-only';
import {createHmac} from 'node:crypto';
import migration from './schema';
import {neon} from '@/lib/database';
import {isRuntimeSchemaCurrent,markRuntimeSchemaCurrent} from '@/lib/runtime-schema-version';
let sql,ready;
function db(){return sql ||= neon(portalDatabaseUrl());}
export function liveConfiguration(){
 const secret=String(process.env.ASTERISK_BRIDGE_TOKEN||'').trim();
 const origin=new URL(String(process.env.LIVE_EVENTS_BASE_URL||process.env.ASTERISK_BRIDGE_BASE_URL||'').trim()).origin;
 if(!secret||!origin.startsWith('https://'))throw Object.assign(Error('Live updates are unavailable.'),{status:503});
 return {origin,key:createHmac('sha256',secret).update('rebuildit-live-v1').digest(),publishKey:createHmac('sha256',secret).update('rebuildit-live-publish-v1').digest('hex')};
}
export function mintLiveTicket(subject,channels){
 if(!/^(?:[pi]:\d+|v:[A-Za-z0-9_-]{16,120})$/.test(subject))throw Error('Invalid live subject');
 const scopes=[...new Set(channels)];if(scopes.length>64||scopes.some(c=>!/^(?:[pi]:\d+|v:[A-Za-z0-9_-]{16,120}|[cg]:[A-Za-z0-9:_-]{1,180})$/.test(c)))throw Error('Invalid live scope');
 const {origin,key}=liveConfiguration(),now=Math.floor(Date.now()/1000),part=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
 const body=part({alg:'HS256',typ:'JWT'})+'.'+part({sub:subject,aud:'rebuildit-live',iat:now,exp:now+3600,channels:scopes});
 return {url:origin+'/events/subscribe',token:body+'.'+createHmac('sha256',key).update(body).digest('base64url'),expiresAt:(now+3600)*1000};
}
export async function ensureRealtimeSchema(){
 if(!ready)ready=(async()=>{const q=db();if(await isRuntimeSchemaCurrent(q,'realtime_platform',1))return;
  const statements=[];let current='',dollar=false;for(let i=0;i<migration.length;i++){if(migration.slice(i,i+2)==='$$'){dollar=!dollar;current+='$$';i++;}else if(migration[i]===';'&&!dollar){if(current.trim())statements.push(current);current='';}else current+=migration[i];}
  await q.transaction([q`SELECT pg_advisory_xact_lock(8182468)`,...statements.map(statement=>q.query(statement,[]))]);await markRuntimeSchemaCurrent(q,'realtime_platform',1);
 })().catch(error=>{ready=null;throw error;});return ready;
}
let flushing,wakeAgain=false;
export async function flushRealtimeEvents(){
 if(flushing){wakeAgain=true;return flushing;}
 flushing=(async()=>{
  const {origin,publishKey}=liveConfiguration();await ensureRealtimeSchema();const q=db();
  // A lease and generation check prevent concurrent flushes from losing changes
  // committed while an earlier version is in flight. All queries are bounded.
  for(let pass=0;pass<3;pass++){
   wakeAgain=false;
   const rows=await q`WITH selected AS (SELECT id FROM realtime_event_outbox WHERE delivered_at IS NULL AND next_attempt_at<=NOW() AND (lease_until IS NULL OR lease_until<NOW()) ORDER BY created_at LIMIT 50 FOR UPDATE SKIP LOCKED)
    UPDATE realtime_event_outbox e SET lease_until=NOW()+INTERVAL '15 seconds' FROM selected WHERE e.id=selected.id RETURNING e.id,e.topic,e.room_id,e.channels,e.generation`;
   if(!rows.length){if(wakeAgain)continue;break;}
   try{
    const response=await fetch(origin+'/events/publish',{method:'POST',headers:{Authorization:'Bearer '+publishKey,'Content-Type':'application/json'},body:JSON.stringify({events:rows.map(e=>({type:e.topic,roomId:e.room_id,eventId:e.id+':'+e.generation,channels:e.channels}))}),signal:AbortSignal.timeout(1500)});
    if(!response.ok)throw Error('Relay unavailable');
    await q.transaction(rows.map(e=>q`UPDATE realtime_event_outbox SET delivered_at=NOW(),lease_until=NULL WHERE id=${e.id} AND generation=${e.generation}`));
    // New generations remain pending, and can be claimed by the next pass.
    await q`UPDATE realtime_event_outbox SET lease_until=NULL WHERE id=ANY(${rows.map(e=>e.id)}::uuid[]) AND delivered_at IS NULL`;
   }catch{
    await q`UPDATE realtime_event_outbox SET lease_until=NULL,attempts=attempts+1,next_attempt_at=NOW()+LEAST(300,10*power(2,LEAST(attempts,5)))*INTERVAL '1 second' WHERE id=ANY(${rows.map(e=>e.id)}::uuid[]) AND delivered_at IS NULL`;
    break;
   }
  }
 })().finally(()=>{flushing=null;});return flushing;
}
// Only actual writes trigger a bounded post-commit drain. Transactional database
// triggers create the outbox; missed wakeups are retried by the existing cron.
const wrappers=new WeakMap();
export function withRealtimeSql(source){
 if(wrappers.has(source))return wrappers.get(source);
 const statement=parts=>Array.isArray(parts)?parts.join(" "):String(parts||"");
 const writes=parts=>/\b(?:INSERT\s+INTO|UPDATE)\s+(?:ai_browser_(?:sessions|events|artifacts|auth_requests|approvals)|live_chat_(?:messages|conversations|staff_typing)|communication_(?:messages|threads|notes|call_comments)|ai_(?:messages|conversations|agent_runs))\b/i.test(statement(parts));
 const originals=new WeakMap();
 const afterWrite=async value=>{await flushRealtimeEvents().catch(()=>{});return value;};
 const wrapped=new Proxy(source,{
  apply(target,thisArg,args){
   const result=Reflect.apply(target,thisArg,args);if(!writes(args[0]))return result;
   // Preserve Neon's lazy query object for transaction([...]). Only a standalone
   // await executes this then handler; transactions unwrap the original query.
   const browserSessionReturning=/\bUPDATE\s+ai_browser_sessions\b[\s\S]*\bRETURNING\b/i.test(statement(args[0]));
   const publish=value=>browserSessionReturning&&Array.isArray(value)&&!value.length?value:afterWrite(value);
   const query=new Proxy(result,{get(target,key){if(key==='then')return(resolve,reject)=>target.then(publish).then(resolve,reject);return Reflect.get(target,key);}});
   originals.set(query,result);return query;
  },
  get(target,property){if(property!=='transaction')return Reflect.get(target,property);return async(queries,...options)=>{
   const sourceQueries=Array.isArray(queries)?queries.map(query=>originals.get(query)||query):queries;
   const result=await target.transaction(sourceQueries,...options);return options[0]?.readOnly ? result : afterWrite(result);
  };},
 });
 wrappers.set(source,wrapped);return wrapped;
}
// Delivered invalidations are disposable, unlike message history. Bound each
// cleanup batch so maintenance cannot lock an unbounded amount of work.
export async function pruneRealtimeEvents(){
 await ensureRealtimeSchema();return db()`DELETE FROM realtime_event_outbox WHERE id IN (SELECT id FROM realtime_event_outbox WHERE delivered_at<NOW()-INTERVAL '1 day' ORDER BY delivered_at LIMIT 2000)`;
}
