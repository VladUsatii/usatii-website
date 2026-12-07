import 'server-only';
import { randomUUID } from 'node:crypto';
import { getWorkFlowSql } from '@/lib/workflow-platform/db';
import { getDashboardAcl } from '@/lib/dashboard-acl-store';
import { ensureAutomationsSchema, getConnection, encodeRunState, decodeRunState, encryptSecret, decryptSecret, queueSchedules, getConnectorAction, queueRun, getRun, reserveSpend, applySavedValue, queueSubworkflowRun } from './store';
import {purgeExpiredRunData} from './retention';
import {executeCode} from './code';
import {workflowResult} from './workflow-contract';
import {executeAi} from './ai';
import {waitForSignal} from './waits';
import { advanceParallelExecution } from './parallel';
import {runNativeAction} from './native-journal';
import {queuePollingEventBatch} from './polling-worker';
import {jobRequest,jobResult} from './async-jobs';
import { pageRequest, pageResult } from './pagination';
import { actionRequest, consequentialRequest } from './connectors';
import { resolveOAuthConnection } from './oauth';
import { requestConnection } from './network';
import { problem } from './definition';
export async function processAutomationRuns({ limit = 10, runId = null, workflowId = null, timeBudgetMs = 240000, prepare = true, allowLongSheets = false } = {}) {
  await ensureAutomationsSchema(); if (!runId && prepare) { await queueSchedules(); const {queueWonRecordings}=await import('./sales-won'); await queueWonRecordings(); const {queueBugReports}=await import("./bug-reports"); await queueBugReports(); const {queueWebsiteInquiries}=await import('./website-inquiries'); await queueWebsiteInquiries({deadline:Date.now()+10000,limit:10}); } const sql = getWorkFlowSql(); let processed = 0;const startedAt=Date.now();const deadline=startedAt+Math.max(1000,Math.min(240000,timeBudgetMs));
  if(!runId && prepare){await sql`SELECT automation_record_cost(operation.run_id,COALESCE(operation.charge_id,operation.operation_id),operation.reported_cost) FROM automation_operations operation JOIN automation_spend_reservations reservation ON reservation.run_id=operation.run_id AND reservation.operation_id=COALESCE(operation.charge_id,operation.operation_id) WHERE operation.reported_cost IS NOT NULL AND reservation.known_cost IS NULL LIMIT 100`;await sql`UPDATE automation_record_sources SET original_encrypted=NULL WHERE expires_at<=now() AND original_encrypted IS NOT NULL`;await purgeExpiredRunData();}
  for (let index = 0; index < limit && Date.now()<deadline; index++) {
    const token = randomUUID();
    const [run] = await sql`UPDATE automation_runs SET lease_until=now()+interval '6 minutes',lease_token=${token}
      WHERE id=(SELECT id FROM automation_runs WHERE (${runId}::text IS NULL OR id=${runId}) AND status IN ('queued','running','waiting','retrying')
      AND (${workflowId}::text IS NULL OR workflow_id=${workflowId})
      AND (lease_until IS NULL OR lease_until<now()) AND (wake_at IS NULL OR wake_at<=now())
      ORDER BY updated_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`;
    if (!run) break;
    let state = decodeRunState(run.state), yieldAfterSheet=false;
    if(run.pause_requested||run.cancel_requested) {
      state={...state,status:run.cancel_requested?'cancelled':'paused'};
      await sql`UPDATE automation_runs SET state=${JSON.stringify(encodeRunState(state))}::jsonb,status=${state.status},updated_at=now(),lease_until=NULL,lease_token=NULL WHERE id=${run.id} AND lease_token=${token}`;
      processed++;continue;
    }
    try {
      const acl = run.mode === 'simulation' ? {user:{id:run.actor_id},pages:{}} : await getDashboardAcl(run.actor_id);
      if (run.mode !== 'simulation' && (!acl.pages.automations?.write || acl.user.status !== 'active')) throw problem('This run needs an active owner with Automations access.', 403);
      if(run.mode !== 'simulation' && run.definition.trigger?.type==='sales_won'){const {authorizeWonTrigger}=await import('./sales-won');await authorizeWonTrigger(acl.user);}
      if(run.mode !== 'simulation' && run.definition.trigger?.type==='website_inquiry'){const {authorizeWebsiteInquiryTrigger}=await import('./website-inquiries');await authorizeWebsiteInquiryTrigger({id:run.actor_id});}
      const adapters = {
        simulation:run.mode === 'simulation',
        code:config=>executeCode(config),
        ai:(config,context)=>executeAi(config,context,{request:adapters.request,simulation:run.mode==='simulation'}),
        wait:(config,context)=>waitForSignal(run,context.operationId,config),
        request: async (config, context) => {
          if (config.actionId) { const action = await getConnectorAction(config.actionId,config.actionVersion); config = { ...action,...config,...actionRequest(action,config.inputs) }; }
          if(config.maxCostCents==null&&config.billing?.mode==='fixed')config={...config,maxCostCents:Math.ceil(config.billing.fixedCostCents)};
          if (run.mode === 'simulation') return Object.hasOwn(config,'fixture')?config.fixture:{ data: {}, simulated: true };
          let connection = await getConnection(config.connectionId, acl.user);
          if(config.asyncJob?.enabled&&context.decision?.kind==='async_job'&&context.decision.action==='completed')return {data:context.decision.output,jobId:context.decision.jobId,confirmed:true,cost:{known:null,estimated:null,unknown:true}};
          const page = config.asyncJob?.enabled?jobRequest(config,context.checkpoint):pageRequest(config,context.checkpoint);
          if(page.windowStartedAt)context={...context,checkpoint:{...context.checkpoint,job:{...context.checkpoint.job,windowStartedAt:page.windowStartedAt}}};
          const finish=response=>config.asyncJob?.enabled?jobResult(config,response,context.checkpoint):pageResult(config,response,context.checkpoint);
          const requestConfig=page.request;
          context = {...context,operationId:context.operationId+page.operationSuffix};
          const [prior] = await sql`SELECT * FROM automation_operations WHERE run_id=${run.id} AND operation_id=${context.operationId}`;
          if(prior?.status==='succeeded'){const saved=JSON.parse(decryptSecret(prior.output_encrypted));if(prior.reported_cost!==null&&prior.reported_cost!==undefined)await sql`SELECT automation_record_cost(${run.id},${prior.charge_id || context.operationId},${prior.reported_cost}::numeric)`.catch(()=>{});return finish(saved);}
          const changesData = consequentialRequest(requestConfig);
          if (prior?.status === 'started' && changesData && !requestConfig.idempotencyHeader) {
            throw Object.assign(new Error('Uncertain result'), { uncertain:true,operationId:context.operationId,safeMessage:'This request may already have finished. Review it with the provider before continuing.' });
          }
          const attempt=prior?.status==='failed'&&!requestConfig.idempotencyHeader?(prior.attempts || 1)+1:prior?.attempts || 1;
          const chargeId=attempt>1&&!requestConfig.idempotencyHeader?`${context.operationId}:attempt:${attempt}`:prior?.charge_id || context.operationId;
          if(prior?.status==='failed'&&prior.reported_cost!==null&&prior.reported_cost!==undefined)await sql`SELECT automation_record_cost(${run.id},${prior.charge_id || context.operationId},${prior.reported_cost}::numeric)`;
          if(page.review)return page.review;
          connection=await resolveOAuthConnection(connection);if(connection.waiting)return {__automationWait:true,seconds:2};
          await reserveSpend({...run,state},chargeId,connection.id,requestConfig.maxCostCents);
          const slot = randomUUID();
          const [claimed] = await sql`SELECT automation_claim_connection(${connection.id},${slot},${connection.max_concurrency || 1},${connection.requests_per_minute || 60}) AS allowed`;
          if (!claimed?.allowed) return {__automationWait:true,seconds:5};
          await sql`UPDATE automation_spend_reservations SET requested_at=COALESCE(requested_at,now()) WHERE run_id=${run.id} AND operation_id=${chargeId}`;
          await sql`INSERT INTO automation_operations(run_id,operation_id,status,charge_id,attempts) VALUES(${run.id},${context.operationId},'started',${chargeId},${attempt}) ON CONFLICT(run_id,operation_id) DO UPDATE SET status='started',charge_id=EXCLUDED.charge_id,attempts=EXCLUDED.attempts,reported_cost=NULL,updated_at=now()`;
          let output;
          try {
            output = await requestConnection(connection, requestConfig, { ...context, runId: run.id });
            await sql`UPDATE automation_operations SET status='succeeded',output_encrypted=${encryptSecret(JSON.stringify(output))},reported_cost=${output.cost?.known ?? null}::numeric,updated_at=now() WHERE run_id=${run.id} AND operation_id=${context.operationId}`;
            if(output.cost?.known!==null&&output.cost?.known!==undefined)await sql`SELECT automation_record_cost(${run.id},${chargeId},${output.cost.known}::numeric)`.catch(()=>{});
            await sql`UPDATE automation_connections SET last_used_at=now(),status='connected' WHERE id=${connection.id}`.catch(()=>{});
          } catch(error) {
            error.operationId = context.operationId;
            if(output!==undefined&&consequentialRequest(requestConfig)&&!requestConfig.idempotencyHeader){error.uncertain=true;error.safeMessage='The provider finished this request, but its result could not be saved. Review it before continuing.';}
            if (error.status === 429) await sql`UPDATE automation_connections SET cooldown_until=now()+${Math.max(1,Math.min(3600,error.retryAfter || 5))}*interval '1 second' WHERE id=${connection.id}`;
            if(error.cost?.known!==null&&error.cost?.known!==undefined){await sql`UPDATE automation_operations SET reported_cost=${error.cost.known}::numeric WHERE run_id=${run.id} AND operation_id=${context.operationId}`;await sql`SELECT automation_record_cost(${run.id},${chargeId},${error.cost.known}::numeric)`.catch(()=>{});}
            if (!error.uncertain) await sql`UPDATE automation_operations SET status='failed',updated_at=now() WHERE run_id=${run.id} AND operation_id=${context.operationId}`;
            throw error;
          } finally {
            await sql`UPDATE automation_connection_requests SET active_until=now() WHERE token=${slot}`;
          }
          return finish(output);
        },
        native: async (config,context) => {
          if(config.action==='poll_events' &&run.mode==='poll') {
            return queuePollingEventBatch({config,run,actor:acl.user,checkpoint:context.checkpoint,sql,queueRun,deadline:Math.min(deadline,Date.now()+20000)});
          }
          return runNativeAction(config,{acl,run:{...run,...(context.checkpoint?.automaticReview?{state}:{}),workflow_name:state.workflowName},operationId:context.operationId,simulation:run.mode==='simulation',decision:context.decision,checkpoint:context.checkpoint,incremental:true});
        },
        subworkflow: async (config, context) => {
          if(config.maxCostCents==null&&config.billing?.mode==='fixed')config={...config,maxCostCents:Math.ceil(config.billing.fixedCostCents)};
          if (run.mode === 'simulation') return Object.hasOwn(config,'fixture')?config.fixture:{simulated:true};
          const depth = Number(state.depth || 0);
          if (depth >= 8 || config.workflowId === run.workflow_id) throw problem('A workflow cannot call itself. Use at most eight nested workflows.');
          const child = await queueSubworkflowRun({...run,state},acl.user,{workflowId:config.workflowId,version:config.version,input:Object.hasOwn(config,'input')?config.input:{},eventKey:`parent:${run.id}:${context.operationId}`});
          const childRun = await getRun(child.id);
          if (childRun.status === 'succeeded') return workflowResult(childRun.definition,childRun.state);
          if (['failed','cancelled','awaiting_review'].includes(childRun.status)) throw problem('The called workflow needs attention. Open its run, resolve it, then resume this run.');
          return {__automationWait:true,seconds:10};
        },
        state: async (config,context) => {
          if (run.mode === 'simulation') return {value:config.value ?? null,simulated:true};
          return applySavedValue({...run,state},context.operationId,config);
        },
      };
      for (let step = 0; step < 30 && Date.now()<deadline && ['queued','running','waiting','retrying'].includes(state.status); step++) {
        if (state.wakeAt && Date.parse(state.wakeAt) > Date.now()) break;
        state = await advanceParallelExecution(run.definition, state, adapters);
        if(state.status==='succeeded')workflowResult(run.definition,state);
        const rows = await sql`UPDATE automation_runs SET state=${JSON.stringify(encodeRunState(state))}::jsonb,status=${state.status},wake_at=${state.wakeAt || null}::timestamptz,updated_at=now(),lease_until=now()+interval '6 minutes' WHERE id=${run.id} AND lease_token=${token} RETURNING id,pause_requested,cancel_requested`;
        if (!rows.length) break;
        if(rows[0].cancel_requested||rows[0].pause_requested) {state={...state,status:rows[0].cancel_requested?'cancelled':'paused'};break;}
        if(yieldAfterSheet) break;
      }
    } catch {
      state = { ...state, status: 'failed', notice: 'This run could not continue. Check its owner’s access and settings.' };
    }
    await sql`UPDATE automation_runs SET state=${JSON.stringify(encodeRunState(state))}::jsonb,status=${state.status},wake_at=${state.wakeAt || null}::timestamptz,updated_at=now(),lease_until=NULL,lease_token=NULL WHERE id=${run.id} AND lease_token=${token}`;
    processed++;
    if(yieldAfterSheet)break;
  }
  return { processed };
}
