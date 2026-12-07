import 'server-only';
import {getWorkFlowSql} from '@/lib/workflow-platform/db';
import {encryptSecret} from './store';
import {NATIVE_ACTIONS} from './native-actions';
export async function recordNativeSource(config,output,{run,operationId,acl}) {
  if(!NATIVE_ACTIONS[config.action]?.write||!config.action.startsWith('customer_')||!output)return;
  const recordId=String(output.customerId || config.recordId || output.id || '');if(!recordId)return;
  const provider=String(config.provider || config.lead?.source || 'Automation').slice(0,120),providerRecordId=config.providerRecordId==null?null:String(config.providerRecordId).slice(0,200);
  const cost=config.sourceCost || {known:null,estimated:null,unknown:true},changedFields=output.changedFields || (config.action==='customer_assign'?['assignedUserIds']:config.action==='customer_attribution'?['source']:config.action==='customer_opportunity'?['status']:['activity']);
  const retention=Math.max(0,Math.min(365,Number(config.retentionDays ?? 30))),payload=JSON.stringify(config.sourcePayload ?? config.lead ?? {}),sql=getWorkFlowSql();
  const normalized=Object.fromEntries(Object.entries(output).filter(([key])=>!['entries','history'].includes(key)));
  const info={operationKey:`${run.id}:${operationId}`,workflowId:run.workflow_id,workflowName:run.workflow_name || 'Automation',runId:run.id,stepId:operationId,provider,providerRecordId,changedFields,cost,decision:output.decision || config.action,retrievedAt:new Date().toISOString()};
  await sql`INSERT INTO automation_record_sources(record_type,record_id,run_id,operation_id,provider,provider_record_id,original_encrypted,normalized,cost,decision,expires_at)
    VALUES('customer',${recordId},${run.id},${operationId},${provider},${providerRecordId},${retention&&payload.length<=2000000?encryptSecret(payload):null},${JSON.stringify(normalized)}::jsonb,${JSON.stringify(cost)}::jsonb,${info.decision},now()+${retention}*interval '1 day') ON CONFLICT(run_id,operation_id) DO NOTHING`;
  const {recordCustomerAutomationSource}=await import('@/lib/customers-store');
  await recordCustomerAutomationSource(recordId,info,acl.user.id);
}
