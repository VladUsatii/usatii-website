import 'server-only';
import {BLOCKS,newDefinition,validateDefinition,problem} from './definition';
import {NATIVE_ACTIONS} from './native-actions';
import {arrangeBlocks} from './editor';
import * as store from './store';

export async function automationAuthoringContext(actor,{workflowId}={}) {
  const workspace=await store.listWorkspace(actor,{section:'Workflows'});
  return {template:newDefinition(),blocks:BLOCKS,nativeActions:Object.fromEntries(Object.entries(NATIVE_ACTIONS).filter(([,action])=>!action.internal)),actions:workspace.actions,connections:workspace.connections.map(({id,name,provider,canUse})=>({id,name,provider,canUse})),workflows:workspace.workflows.map(({id,name,published_version})=>({id,name,version:published_version})),...(workflowId?{workflow:await store.getWorkflow(workflowId)}:{}),contract:{websiteInquiries:{trigger:{type:'website_inquiry'},inputFields:['inquiryId','name','firstName','lastName','email','phone','address','customerType','message','source','pagePath','formType','submittedAt','spamClassification'],access:'Requires active Overview view and Automations write access. Only inquiries submitted after enablement are delivered.'},references:'Use {$ref:"input.field"} or {$ref:"steps.blockId.field"}. Never invent IDs or credentials.',configExamples:{board_import:{action:'board_import',provider:'workflow',boardId:'selected-board-id',itemIds:['selected-item-id'],columnIds:['selected-column-id'],includeName:true},board_export:{action:'board_export',provider:'monday',boardId:'selected-board-id',mode:'create',groupId:'selected-group-id',nameField:'name',items:{$ref:'steps.import.items'},mappings:{destination_column_id:'values.source_column_id'}},transform:{fields:{email:{$ref:'input.email'}}},branch:{condition:{left:{$ref:'input.score'},op:'gte',right:50}},loop:{items:{$ref:'input.items'},maxIterations:100},request:{connectionId:'saved-connection-id',actionId:'saved-action-id',actionVersion:1,inputs:{}},native:{action:'normalize_lead',lead:{$ref:'input'}},subworkflow:{workflowId:'saved-workflow-id',version:1,input:{$ref:'input'}},delay:{seconds:60}},graph:'schemaVersion 1; nodes [{id,type,name,config}]; edges [{source,target,route?}]. Start with the trigger node from template. Branch routes: true/false; loop: body/done.',authoring:'Build the complete graph from the user request. Use saved API actions and native actions. Call build_automation directly without asking for verification. Publish by default; enable only if the user requested automatic execution. Do not perform a live test or provider request while authoring.'}};
}
export async function buildAutomation(actor,input) {
  if(!String(input.request || '').trim())throw problem('Describe the automation to build.');
  const issues=validateDefinition(input.definition,{publish:input.publish!==false});
  if(issues.length)throw Object.assign(problem('Correct the workflow blocks before saving.'),{issues});
  const definition=arrangeBlocks(input.definition);
  if(input.workflowId&&!Number.isInteger(input.revision))throw problem('Read the current workflow revision before editing.');
  let row;
  if(input.workflowId){const current=await store.getWorkflow(input.workflowId);row=await store.saveWorkflow(current.id,{name:input.name || current.name,folder:current.folder,definition,revision:input.revision});}
  else row=await store.createWorkflow(actor,{name:input.name,definition});
  if(input.publish!==false){if(definition.trigger?.type==='webhook'&&!row.webhook_hash)await store.rotateWebhook(row.id);row=await store.publishWorkflow(row.id,row.revision,actor);}
  if(input.enabled===true)row=await store.setWorkflowEnabled(row.id,true);
  return {id:row.id,name:row.name,revision:row.revision,version:row.published_version,enabled:row.enabled,definition,url:'/dashboard/?tab=automations',status:row.published_version?'built':'draft'};
}
