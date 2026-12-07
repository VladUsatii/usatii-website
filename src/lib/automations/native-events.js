import 'server-only';
import {getWorkFlowSql} from '@/lib/workflow-platform/db';
import {problem} from './definition';
import {BOARD_EVENT_TYPES} from './native-event-types';
export async function authorizeBoardTrigger(trigger,user) {
  if(!BOARD_EVENT_TYPES[trigger.topic]||!trigger.boardId)throw problem('Choose a board and event.');
  const {getDashboardAcl}=await import('@/lib/dashboard-acl-store');
  const acl=await getDashboardAcl(user.id);
  if(!acl.pages.workflow?.view||!acl.pages.automations?.write||acl.user.status!=='active')throw problem('Work and Automations access are required for this trigger.',403);
  const {ensureWorkFlowTenant,assertWorkFlowBoardPermission}=await import('@/lib/workflow-platform/store');
  const context=await ensureWorkFlowTenant({user:acl.user});
  await assertWorkFlowBoardPermission({...context,boardId:trigger.boardId,permission:'board.read'});
  return context;
}
export async function enqueueNativeBoardEvent(event) {
  const sql=getWorkFlowSql();
  const [schema]=await sql`SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='automation_workflows' AND column_name='enabled_since') AS available`;
  if(!schema?.available)return {queued:0};
  const boardId=event.payload_json?.boardId || (event.aggregate_type==='board'?event.aggregate_id:null);
  if(!boardId||!BOARD_EVENT_TYPES[event.topic])return {queued:0};
  const workflows=await sql`SELECT w.id,w.owner_id,w.enabled_since,w.published_version,v.definition FROM automation_workflows w JOIN automation_versions v ON v.workflow_id=w.id AND v.version=w.published_version WHERE w.enabled AND NOT w.archived AND v.definition->'trigger'->>'type'='event' AND v.definition->'trigger'->>'boardId'=${String(boardId)} AND v.definition->'trigger'->>'topic'=${event.topic}`;
  if(!workflows.length)return {queued:0};
  const {queueRun}=await import('./store');let queued=0;
  for(const workflow of workflows) {
    const occurredAt=new Date(event.created_at).getTime(),cutoff=new Date(workflow.enabled_since).getTime();
    if(!Number.isFinite(occurredAt)||!Number.isFinite(cutoff)||occurredAt<cutoff)continue;
    let context;
    try{context=await authorizeBoardTrigger(workflow.definition.trigger,{id:workflow.owner_id});}
    catch(error){if([403,404].includes(error.status))continue;throw error;}
    if(context.organizationId!==event.organization_id)continue;
    // Event metadata only. Record values must be read through the owning
    // application service so column and record permissions remain in force.
    const input={event:{id:event.id,type:event.topic,boardId,itemId:event.payload_json?.itemId || (event.aggregate_type==='item'?event.aggregate_id:null),revision:event.aggregate_revision,occurredAt:event.created_at}};
    const result=await queueRun(workflow.id,{id:workflow.owner_id},{mode:'live',version:workflow.published_version,input,eventKey:`native:${event.id}`});if(!result.duplicate)queued++;
  }
  return {queued};
}
