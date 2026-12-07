import 'server-only';
import { randomUUID } from 'node:crypto';
import { getWorkFlowSql } from '@/lib/workflow-platform/db';
let ready;

// A database lease works across cold starts, deployment changes, and cron retries.
// Include extra headroom for lanes that handle long-running drawing requests.
export async function withQueuedWorkerLease(lane,work,extraSeconds=0) {
  const sql=getWorkFlowSql();
  if(!ready)ready=sql`CREATE TABLE IF NOT EXISTS queued_worker_leases (
    lane text PRIMARY KEY, token uuid NOT NULL, expires_at timestamptz NOT NULL
  )`.catch(error=>{ready=null;throw error;});
  await ready;
  const token=randomUUID();
  const [claimed]=await sql`INSERT INTO queued_worker_leases(lane,token,expires_at)
    VALUES(${lane},${token},NOW()+INTERVAL '6 minutes'+${extraSeconds}::int * interval '1 second')
    ON CONFLICT(lane) DO UPDATE SET token=EXCLUDED.token,expires_at=EXCLUDED.expires_at
    WHERE queued_worker_leases.expires_at<NOW() RETURNING lane`;
  if(!claimed)return {skipped:true,reason:'already_running'};
  const started=Date.now();
  try{return await work();}
  finally{
    await sql`DELETE FROM queued_worker_leases WHERE lane=${lane} AND token=${token}`;
    console.info('Queued worker completed',{lane,durationMs:Date.now()-started});
  }
}
