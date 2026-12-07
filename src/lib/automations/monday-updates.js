import 'server-only';
import {getWorkFlowSql} from '@/lib/workflow-platform/db';
import {getDashboardAcl} from '@/lib/dashboard-acl-store';
import {queryMondayConnection} from './monday-connection';
import {queueRun} from './store';
import {matchesMondayRequest} from './vision-board';

// Called only by the authenticated board webhook after the delivery is accepted.
export async function routeMondayUpdate({sourceBoardId,event}) {
  if(event?.type!=='create_update' || String(event.boardId)!==sourceBoardId)return;
  const threadId=String(event.updateId || ''), updateId=String(event.replyId || threadId);
  if(!/^\d+$/.test(threadId) || !/^\d+$/.test(updateId))return;
  const sql=getWorkFlowSql();
  const workflows=await sql`SELECT w.id,w.owner_id,w.enabled_since,w.published_version,v.definition->'trigger' AS trigger
    FROM automation_workflows w JOIN automation_versions v ON v.workflow_id=w.id AND v.version=w.published_version
    WHERE w.enabled AND NOT w.archived AND v.definition->'trigger'->>'type'='monday_update'
    AND v.definition->'trigger'->>'boardId'=${sourceBoardId}`;
  const body=event.textBody ?? String(event.body || '').replace(/<[^>]*>/g,' ');
  const matches=workflows.filter(w=>Date.parse(event.triggerTime)>=Date.parse(w.enabled_since)
    && matchesMondayRequest(body,w.trigger.phrases));
  if(!matches.length)return;
  // Reread matching threads only. The webhook's text and IDs are delivery hints.
  const {executeMondayQuery}=await import('@/lib/monday-inventory');
  const {updates}=await executeMondayQuery('query($id:ID!){updates(ids:[$id]){id text_body item_id item{board{id}} replies{id text_body}}}',{id:threadId});
  const parent=updates?.[0];
  if(!parent || String(parent.item?.board?.id)!==sourceBoardId || String(parent.item_id)!==String(event.pulseId))return;
  const message=updateId===threadId?parent:parent.replies.find(r=>String(r.id)===updateId);
  if(!message)return;
  for(const w of matches){
    if(!matchesMondayRequest(message.text_body,w.trigger.phrases))continue;
    const acl=await getDashboardAcl(w.owner_id);
    if(acl.user.status!=='active'||!acl.pages.workflow?.write||!acl.pages.automations?.write)continue;
    await queueRun(w.id,acl.user,{mode:'live',version:w.published_version,eventKey:'monday-update:'+updateId,
      input:{boardId:sourceBoardId,itemId:parent.item_id,threadId,updateId,text:message.text_body}});
  }
}

// Reuse the live event identity so replaying a case cannot deliver a second alert.
export async function replayMondayUpdate({workflowId,updateId}) {
  if(!/^\d+$/.test(updateId || ''))throw new Error('Choose a Monday update ID.');
  const [workflow]=await getWorkFlowSql()`SELECT w.owner_id,w.published_version,v.definition->'trigger' AS trigger
    FROM automation_workflows w JOIN automation_versions v ON v.workflow_id=w.id AND v.version=w.published_version
    WHERE w.id=${workflowId} AND w.enabled AND NOT w.archived AND v.definition->'trigger'->>'type'='monday_update'`;
  if(!workflow)throw new Error('Choose an enabled Monday update workflow.');
  const acl=await getDashboardAcl(workflow.owner_id);
  if(!acl.pages.automations?.write || !acl.pages.workflow?.write || acl.user.status!=='active')throw new Error('Workflow access is required.');
  const {updates}=await queryMondayConnection(acl,workflow.trigger,'query($id:ID!){updates(ids:[$id]){id item_id text_body}}',{id:updateId});
  const update=updates?.[0];
  if(!update || !matchesMondayRequest(update.text_body,workflow.trigger.phrases))throw new Error('Choose a matching request.');
  const {items}=await queryMondayConnection(acl,workflow.trigger,'query($id:ID!){items(ids:[$id]){board{id}}}',{id:update.item_id});
  const boardId=String(items?.[0]?.board?.id);
  if(boardId!==workflow.trigger.boardId)throw new Error('The request is on another board.');
  return queueRun(workflowId,acl.user,{mode:'live',version:workflow.published_version,eventKey:'monday-update:'+update.id,
    input:{boardId,itemId:update.item_id,threadId:update.id,updateId:update.id,text:update.text_body}});
}
