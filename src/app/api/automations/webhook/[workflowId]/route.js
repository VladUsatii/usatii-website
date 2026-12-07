import { acceptWebhook } from '@/lib/automations/store';
export const runtime = 'nodejs';
export async function POST(request, context) {
  try {
    const { workflowId } = await context.params;
    const body = await request.text(); if (body.length > 1_000_000) return Response.json({error:'Payload is too large.'},{status:413});
    const secret = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i,'');
    const result = await acceptWebhook(workflowId,secret,request.headers.get('x-event-id'),JSON.parse(body));
    return Response.json({runId:result.id,duplicate:Boolean(result.duplicate),sourceHandled:Boolean(result.skipped)},{status:202});
  } catch(error) { const status = [400,404].includes(error.status) ? error.status : 500; return Response.json({error:status === 500 ? 'This event could not be accepted. Retry with the same event ID.' : error.message},{status}); }
}
