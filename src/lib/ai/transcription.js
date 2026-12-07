import 'server-only';
import { getApiKey, openAIBaseUrl } from '@/lib/ai/openai-config';

// Mini transcription is the lowest-cost transcription model. It returns text;
// do not invent speaker labels or timestamps that the provider did not supply.
export async function transcribeOpenAIAudio(buffer, format = 'wav') {
  const form = new FormData();
  form.append('file', new Blob([buffer]), `recording.${format}`);
  form.append('model', process.env.OPENAI_TRANSCRIPTION_MODEL || 'gpt-4o-mini-transcribe');
  form.append('response_format', 'json');
  form.append('language', process.env.OPENAI_TRANSCRIPTION_LANGUAGE || 'en');
  const response = await fetch(`${openAIBaseUrl()}/audio/transcriptions`, {
    method: 'POST', headers: { Authorization: `Bearer ${getApiKey()}` }, body: form,
    signal: AbortSignal.timeout(Math.max(30000, Number(process.env.OPENAI_TRANSCRIPTION_TIMEOUT_MS || 180000))),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`OpenAI transcription failed (${response.status}).`);
  const text = String(payload.text || '').trim();
  if (!text) throw new Error('The recording did not contain recognizable speech.');
  return { text, segments: [] };
}
