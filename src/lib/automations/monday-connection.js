import 'server-only';
import {randomUUID} from 'node:crypto';
import {getConnection} from './store';
import {resolveOAuthConnection} from './oauth';
import {requestConnection} from './network';
import {getWorkFlowSql} from '@/lib/workflow-platform/db';
import {problem} from './definition';

// All board tools use the same selected account for discovery and execution.
// Older workflows may retain the organization's existing Monday integration.
export async function queryMondayConnection(acl,config,query,variables={}) {
  if(!config.connectionId){const {executeMondayQuery}=await import('@/lib/monday-inventory');return executeMondayQuery(query,variables);}
  const connection=await resolveOAuthConnection(await getConnection(config.connectionId,acl.user));
  if(new URL(connection.base_url).origin!=='https://api.monday.com')throw problem('Choose a Monday account.');
  if(connection.waiting)throw problem('This account is refreshing. Try again shortly.',409);
  const sql=getWorkFlowSql(),slot=randomUUID();
  const [claimed]=await sql`SELECT automation_claim_connection(${connection.id},${slot},${connection.max_concurrency || 1},${connection.requests_per_minute || 60}) AS allowed`;
  if(!claimed?.allowed)throw problem('This account is busy. Try again shortly.',409);
  try {
    const result=await requestConnection(connection,{method:'POST',path:'/v2',body:{query,variables},effect:/^\s*mutation\b/.test(query)?'write':'read',maxCostCents:0});
    if(!result.data?.data)throw problem('Monday did not return the requested data.');
    await sql`UPDATE automation_connections SET status='connected',last_used_at=now() WHERE id=${connection.id}`;
    return result.data.data;
  } finally {await sql`UPDATE automation_connection_requests SET active_until=now() WHERE token=${slot}`;}
}
