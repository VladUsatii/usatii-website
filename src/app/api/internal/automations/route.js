import { timingSafeEqual } from 'node:crypto';
import { dispatchAutomationWorkflows } from '@/lib/automations/dispatch';
import { retryFailedAutomationReads, refreshRecordingImport, inspectAutomationRun } from '@/lib/automations/recovery';
export const runtime = 'nodejs';
export const maxDuration = 800;
function authorized(request) {
  const expected = Buffer.from(process.env.CRON_SECRET || ''), actual = Buffer.from((request.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''));
  return expected.length && expected.length === actual.length && timingSafeEqual(expected, actual);
}
export async function GET(request) {
  if (!authorized(request)) return Response.json({ error: 'Unauthorized.' }, { status: 401 });
  const workflowId = new URL(request.url).searchParams.get('workflowId');
  if (workflowId && !/^[\w-]{1,100}$/.test(workflowId)) return Response.json({ error: 'Invalid workflow ID.' }, { status: 400 });
  try { const result = await dispatchAutomationWorkflows({ workflowId }); return Response.json(result); } catch { return Response.json({ error: 'Automations will retry on the next scheduled check.' }, { status: 500 }); }
}
export async function POST(request) {
  if (!authorized(request)) return Response.json({ error: 'Unauthorized.' }, { status: 401 });
  try {
    const text=await request.text();
    if(text.length>1000)return Response.json({error:'Request too large.'},{status:413});
    let input;try{input=JSON.parse(text);}catch{return Response.json({error:'Invalid request.'},{status:400});}
    if(input?.action==='replay_monday_update'){
      const {replayMondayUpdate}=await import('@/lib/automations/monday-updates');
      return Response.json(await replayMondayUpdate(input));
    }
    if(input&&['inspect_run','refresh_recording_import'].includes(input.action)) {
      if(![input.workflowId,input.runId].every(id=>typeof id==='string'&&/^\w[\w-]{0,99}$/.test(id)))return Response.json({error:'Select a workflow and run.'},{status:400});
      return Response.json(await (input.action==='inspect_run'?inspectAutomationRun(input):refreshRecordingImport(input)));
    }
    if(!input||input.action!=='retry_failed_reads'||typeof input.workflowId!=='string'||typeof input.nodeId!=='string'||!/^\w[\w-]{0,99}$/.test(input.workflowId)||!/^\w[\w-]{0,99}$/.test(input.nodeId))return Response.json({error:'Select a workflow and a failed read step.'},{status:400});
    return Response.json(await retryFailedAutomationReads(input));
  } catch {return Response.json({error:'Read recovery could not finish. Retry shortly.'},{status:503});}
}
