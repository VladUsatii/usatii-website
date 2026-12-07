import 'server-only';
import {getWorkFlowSql} from '@/lib/workflow-platform/db';
import {getRun,changeRun,getConnectorAction} from './store';
import {consequentialRequest} from './connectors';

// Recovery is deliberately limited to failed reads. Uncertain writes and runs
// awaiting review must still be resolved through the ordinary review workflow.
export async function retryFailedAutomationReads({workflowId,nodeId}) {
  const sql=getWorkFlowSql();
  const rows=await sql`SELECT id FROM automation_runs WHERE workflow_id=${workflowId} AND status='failed'
    AND data_expired_at IS NULL AND (lease_until IS NULL OR lease_until<NOW()) ORDER BY updated_at LIMIT 100`;
  let resumed=0,skipped=0;
  for(const row of rows){
    if(resumed>=25)break;
    const run=await getRun(row.id);
    if(run.status!=='failed'||String(run.state.failedOperation || '').split(':').at(-1)!==nodeId){skipped++;continue;}
    const node=run.definition.nodes.find(node=>node.id===nodeId);
    if(node?.type!=='request'){skipped++;continue;}
    const action=node.config.actionId?await getConnectorAction(node.config.actionId,node.config.actionVersion):null;
    const config={...action,...node.config,...(action?{method:action.method}:{})};
    if(consequentialRequest(config)){skipped++;continue;}
    await changeRun(run.id,'resume',null,{id:run.actor_id});
    resumed++;
  }
  return {resumed,skipped};
}

// Refresh a saved download URL before retrying an idempotent Sales import.
// Keep all source/transcript data and the original run instead of skipping it.
export async function refreshRecordingImport({workflowId,runId}) {
  const run=await getRun(runId),state=structuredClone(run.state);
  if(run.workflow_id!==workflowId||!['failed','retrying'].includes(run.status)||run.data_expired_at)throw new Error('Select a failed or retrying recording import.');
  const task=state.queue?.[0],node=run.definition.nodes.find(n=>n.id===task?.nodeId);
  const match=node?.config?.audioUrl?.$ref?.match(/^steps\.([\w-]+)\.(?:data\.)+url$/);
  if(node?.type!=='native'||node.config.action!=='sales_import_recording'||!match||state.queue.length!==1||task.scope!=='root')throw new Error('Select a recording import with a mapped download URL.');
  const source=run.definition.nodes.find(n=>n.id===match[1]);
  if(source?.type!=='request')throw new Error('The download URL must come from a request.');
  const action=source.config.actionId?await getConnectorAction(source.config.actionId,source.config.actionVersion):null;
  const config={...action,...source.config,...(action?{method:action.method}:{})};
  if(consequentialRequest(config)&&!(config.idempotencyHeader&&Number(config.maxCostCents)===0))throw new Error('The URL request must be safe to repeat.');
  if(!run.definition.edges.some(e=>e.source===source.id&&e.target===node.id))throw new Error('The download URL request must directly precede the import.');
  const operation=`root:${source.id}`,importOperation=`root:${node.id}`;
  delete state.completed[operation];delete state.completed[importOperation];delete state.steps[source.id];
  delete state.failedOperation;delete state.journalOperationId;state.wakeAt=null;state.status='queued';state.review=null;
  state.attempts={...state.attempts,[operation]:0,[importOperation]:0};state.queue=[{...task,nodeId:source.id,checkpoint:undefined,steps:{...task.steps}}];delete state.queue[0].steps[source.id];
  const {encodeRunState}=await import('./store');const sql=getWorkFlowSql();
  const rows=await sql`WITH resumed AS (UPDATE automation_runs SET state=${JSON.stringify(encodeRunState(state))}::jsonb,status='queued',wake_at=NULL,updated_at=created_at
    WHERE id=${runId} AND workflow_id=${workflowId} AND status=${run.status} AND (lease_until IS NULL OR lease_until<NOW()) RETURNING id)
    DELETE FROM automation_operations WHERE run_id IN (SELECT id FROM resumed) AND operation_id=${operation} RETURNING run_id`;
  if(!rows.length)throw new Error('This run is processing or its download request is unavailable.');
  return {resumed:true,runId};
}

export async function inspectAutomationRun({workflowId,runId}) {
  const run=await getRun(runId);
  if(run.workflow_id!==workflowId)throw new Error('Run not found in this workflow.');
  return {id:run.id,status:run.status,wakeAt:run.wake_at,leaseUntil:run.lease_until,sourceId:run.state.input?.id,
    failedOperation:run.state.failedOperation,failures:(run.state.history || []).filter(h=>h.status==='failed').slice(-5).map(h=>({nodeId:h.nodeId,attempt:h.attempt,error:h.error})),
    audioExpiration:run.state.steps?.audio?.data?.data?.expiration};
}
