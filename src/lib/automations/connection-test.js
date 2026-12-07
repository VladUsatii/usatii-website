import 'server-only';
import {randomUUID} from 'node:crypto';
import {getWorkFlowSql} from '@/lib/workflow-platform/db';
import {getConnection,reserveSpend} from './store';
import {resolveOAuthConnection} from './oauth';
import {requestConnection} from './network';
import {problem,redact} from './definition';
export async function testConnection(actor,{id,path='',maxCostCents}={}) {
  const connection=await resolveOAuthConnection(await getConnection(id,actor));
  if(connection.waiting)throw problem('This account is refreshing. Try again shortly.',409);
  const sql=getWorkFlowSql(),testId=`connection-test:${randomUUID()}`,slot=randomUUID();
  await reserveSpend({id:testId,workflow_id:'connection-test',state:{budgetScopes:['organization']}},'test',id,maxCostCents);
  const [claimed]=await sql`SELECT automation_claim_connection(${id},${slot},${connection.max_concurrency || 1},${connection.requests_per_minute || 60}) AS allowed`;
  if(!claimed?.allowed)throw problem('This account is busy. Try the test again shortly.',409);
  try {
    await sql`UPDATE automation_spend_reservations SET requested_at=now() WHERE run_id=${testId} AND operation_id='test'`;
    const result=await requestConnection(connection,{path,method:'GET',effect:'credits',maxCostCents},{operationId:'test',runId:testId,test:true});
    if(result.cost?.known!==null&&result.cost?.known!==undefined)await sql`SELECT automation_record_cost(${testId},'test',${result.cost.known}::numeric)`.catch(()=>{});
    await sql`UPDATE automation_connections SET status='connected',test_at=now() WHERE id=${id}`.catch(()=>{});
    return redact({status:result.status,cost:result.cost});
  } catch(error) {if(error.uncertain)throw problem('The test result is uncertain. Check the provider before testing again.',409);throw error;}
  finally {await sql`UPDATE automation_connection_requests SET active_until=now() WHERE token=${slot}`;}
}
