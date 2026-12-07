import {acceptSignal} from '@/lib/automations/waits';
export const runtime='nodejs';
export async function POST(request,context) {
  try {
    const {workflowId}=await context.params;
    if(Number(request.headers.get('content-length'))>1_000_000)return Response.json({error:'Payload is too large.'},{status:413});
    const text=await request.text();if(text.length>1_000_000)return Response.json({error:'Payload is too large.'},{status:413});
    let input;try{input=JSON.parse(text);}catch{return Response.json({error:'Enter a valid JSON event.'},{status:400});}
    const secret=(request.headers.get('authorization') || '').replace(/^Bearer\s+/i,'');
    const result=await acceptSignal(workflowId,secret,request.headers.get('x-event-id'),input.key,input.data);
    return Response.json(result,{status:202});
  } catch(error) {
    const status=[400,404].includes(error.status)?error.status:500;
    return Response.json({error:status===500?'This event could not be accepted. Retry with the same event ID.':error.message},{status});
  }
}
