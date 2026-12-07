import {withPageAcl} from '@/lib/dashboard-acl-guard';
import {salesRecording,salesHandler} from '@/lib/sales/api';
import {generateSalesTranscript} from '@/lib/sales/transcription';
export const runtime='nodejs';
export const maxDuration=300;
export const POST=withPageAcl('/api/dashboard/sales/recordings/[recordingId]/transcribe','POST',salesHandler(async(_request,context)=>{
  const {record}=await salesRecording(context,{write:true});
  return Response.json(await generateSalesTranscript(record));
}));
