import 'server-only';
import {randomUUID} from 'node:crypto';
import {getWorkFlowSql} from '@/lib/workflow-platform/db';
import {getWorkflow,getConnection,getConnectorAction,getRun,encodeRunState} from './store';
import {newDefinition,problem,mapValue} from './definition';
import {startExecution} from './interpreter';
import {actionRequest} from './connectors';
import {inputChoices,validateInputOptions} from './input-options';
export async function queueInputOptions(actor,{workflowId,nodeId,inputName,requestKey,sample={},confirmed}) {
  if(confirmed!==true)throw problem('Confirm this lookup may use provider credits.');
  if(!/^[\w-]{1,100}$/.test(requestKey || ''))throw problem('Start a new choices lookup.');
  const workflow=await getWorkflow(workflowId),node=workflow.draft.nodes.find(node=>node.id===nodeId&&node.type==='request');
  if(!node?.config.actionId)throw problem('Choose a saved API action.');
  const action=await getConnectorAction(node.config.actionId,node.config.actionVersion),field=action.inputs?.find(input=>input.name===inputName),options=field?.options;
  if(!options)throw problem('This field has no API choices configured.');validateInputOptions(options);
  const lookup=await getConnectorAction(options.actionId,options.version);
  if(!['read','credits'].includes(lookup.effect || 'read'))throw problem('Choices must use an action that reads data.');
  await getConnection(node.config.connectionId,actor);
  const values=mapValue(node.config.inputs || {},{input:sample,steps:{}}),inputs=mapValue(options.inputs || {},{inputs:values});actionRequest(lookup,inputs);
  const definition={...newDefinition(),internalKind:'input-options',optionSelection:options};
  definition.nodes.push({id:'choices',name:`${field.name} choices`,type:'request',config:{connectionId:node.config.connectionId,actionId:options.actionId,actionVersion:options.version,inputs,maxCostCents:options.maxCostCents ?? lookup.maxCostCents ?? null}});definition.edges=[{source:'start',target:'choices'}];
  const state={...startExecution(definition,{}),workflowName:workflow.name,budgetScopes:['organization',`workflow:${workflowId}`,...(workflow.folder?[`campaign:${workflow.folder}`]:[])]};
  const sql=getWorkFlowSql(),eventKey=`input-options:${actor.id}:${requestKey}`;
  const [created]=await sql`INSERT INTO automation_runs(id,workflow_id,version,definition,state,status,mode,actor_id,event_key) VALUES(${randomUUID()},${workflowId},0,${JSON.stringify(definition)}::jsonb,${JSON.stringify(encodeRunState(state))}::jsonb,'queued','action',${String(actor.id)},${eventKey}) ON CONFLICT(workflow_id,event_key) DO NOTHING RETURNING id`;
  if(created)return created;const [prior]=await sql`SELECT id FROM automation_runs WHERE workflow_id=${workflowId} AND event_key=${eventKey}`;return {id:prior.id};
}
export async function inputOptionsResult(actor,id) {
  const run=await getRun(id);
  if(String(run.actor_id)!==String(actor.id)&&!actor.isOwner)throw problem('Only the lookup owner can view its choices.',403);
  if(run.definition.internalKind!=='input-options'||run.data_expired_at)throw problem('Start a new choices lookup.');
  if(run.status==='succeeded')return {status:run.status,options:inputChoices(run.state.steps.choices.data,run.definition.optionSelection)};
  return {status:run.status,message:['failed','cancelled','awaiting_review'].includes(run.status)?'This lookup needs attention. Open its run before trying again.':undefined};
}
