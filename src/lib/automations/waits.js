import 'server-only';
import {createHash} from 'node:crypto';
import {getWorkFlowSql} from '@/lib/workflow-platform/db';
import {ensureAutomationsSchema,encryptSecret,decryptSecret,getWorkflow} from './store';
import {problem} from './definition';
import {validateWait} from './wait-config';
export async function waitForSignal(run,operationId,config,now=Date.now()) {
  const mode=validateWait(config);await ensureAutomationsSchema();const sql=getWorkFlowSql();
  if(!['event','queue'].includes(mode))throw problem('Choose an event or shared queue.');
  // Registration and FIFO placement happen once in the database. A worker may
  // disappear before its next checkpoint without losing its queue position.
  const [wait]=await sql`SELECT * FROM automation_register_wait(${run.id},${operationId},${mode},${String(config.key)},${config.spacingSeconds || 1},${config.timeoutSeconds ?? 604800})`;
  if(!wait)throw problem('This wait could not be registered.');
  if(mode==='queue') {
    const remaining=Date.parse(wait.ready_at)-now;
    return remaining>0?{__automationWait:true,seconds:Math.max(1,Math.ceil(remaining/1000))}:{releasedAt:new Date(wait.ready_at).toISOString(),queue:String(config.key)};
  }
  // Every waiting operation has its own subscription; one event can release
  // several runs. Only events arriving after that subscription began qualify.
  const [event]=await sql`SELECT e.id,e.payload_encrypted,e.created_at FROM automation_signals e
    WHERE e.workflow_id=${run.workflow_id} AND e.event_key=${String(config.key)}
      AND ((e.id=${wait.event_id || null}) OR (${wait.event_id || null}::text IS NULL AND e.created_at>=${wait.created_at}::timestamptz AND e.created_at<=${wait.deadline_at}::timestamptz))
    ORDER BY e.created_at,e.id LIMIT 1`;
  if(event) {
    if(!event.payload_encrypted)throw problem('This event’s saved data has expired. Send a new event.');
    await sql`UPDATE automation_waits SET event_id=${event.id} WHERE run_id=${run.id} AND operation_id=${operationId} AND event_id IS NULL`;
    return {eventId:event.id,receivedAt:new Date(event.created_at).toISOString(),data:JSON.parse(decryptSecret(event.payload_encrypted))};
  }
  if(now>=Date.parse(wait.deadline_at))throw problem('The event did not arrive before its timeout.');
  return {__automationWait:true,seconds:Math.min(30,Math.max(1,Math.ceil((Date.parse(wait.deadline_at)-now)/1000)))};
}
export async function acceptSignal(workflowId,secret,eventId,key,payload) {
  await ensureAutomationsSchema();const workflow=await getWorkflow(workflowId);
  if(!workflow.webhook_hash||createHash('sha256').update(String(secret)).digest('hex')!==workflow.webhook_hash)throw problem('Event endpoint not found.',404);
  if(typeof eventId!=='string'||!eventId.trim()||eventId.length>200)throw problem('A stable X-Event-ID is required.');
  if(typeof key!=='string'||!key.trim()||key.length>200)throw problem('Enter an event name of at most 200 characters.');
  // Disabling future triggers does not strand existing waiting runs.
  const rows=await getWorkFlowSql()`INSERT INTO automation_signals(workflow_id,id,event_key,payload_encrypted) VALUES(${workflowId},${eventId},${key},${encryptSecret(JSON.stringify(payload ?? null))}) ON CONFLICT(workflow_id,id) DO NOTHING RETURNING id`;
  return {accepted:true,duplicate:!rows.length};
}
