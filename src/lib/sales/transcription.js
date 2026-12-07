import 'server-only';
import {transcribeOpenAIAudio} from '@/lib/ai/transcription';
import {fetchSalesRecordingObject,toWebReadableStream} from './storage';
import {claimSalesTranscription,finishSalesTranscription} from './store';
import {AUDIO_FORMATS,MAX_AUDIO_BYTES} from './model';
import {groupTranscriptSegments,transcriptFromSegments} from './transcript';

export async function generateSalesTranscript(record) {
  if(record.transcript?.trim())return {alreadyExists:true};
  if(!record.object_key)throw Object.assign(new Error('Save audio before generating a transcript.'),{status:400});
  const mime=String(record.audio_type || '').split(';')[0].trim().toLowerCase();
  const format=AUDIO_FORMATS[mime] || (['audio/m4a','audio/x-m4a','video/mp4'].includes(mime)?'m4a':null);
  if(!format)throw Object.assign(new Error('This audio format is not supported for transcription.'),{status:415});
  const claim=await claimSalesTranscription(record.id);
  if(!claim)throw Object.assign(new Error('This recording is already processing or has a transcript. Refresh shortly.'),{status:409});
  try {
    const object=await fetchSalesRecordingObject(claim.record.object_key);
    if(!object.ContentLength||object.ContentLength>MAX_AUDIO_BYTES)throw Object.assign(new Error('Transcript generation supports audio up to 25 MB.'),{status:413});
    const buffer=Buffer.from(await new Response(toWebReadableStream(object.Body)).arrayBuffer());
    if(buffer.length>MAX_AUDIO_BYTES)throw Object.assign(new Error('Transcript generation supports audio up to 25 MB.'),{status:413});
    const result=await transcribeOpenAIAudio(buffer,format);
    if(!result.text?.trim())throw Error('Empty transcription.');
    const timed=result.segments.filter(segment=>Number.isFinite(segment.startSeconds)&&Number.isFinite(segment.endSeconds)&&segment.endSeconds>segment.startSeconds);
    // If timing is incomplete, preserve the complete text without invented links.
    const segments=timed.length===result.segments.length?groupTranscriptSegments(timed):[];
    const text=segments.length?transcriptFromSegments(segments):result.text;
    if(!await finishSalesTranscription(record.id,claim.token,{text,segments}))throw Object.assign(new Error('The recording changed during transcription. Refresh to see its current transcript.'),{status:409});
    return {generated:true};
  } catch(error) {
    const message=error.status?error.message:'Transcript generation failed. Your audio is saved. Try again.';
    await finishSalesTranscription(record.id,claim.token,{error:message});
    throw Object.assign(new Error(message),{status:error.status || 502});
  }
}
