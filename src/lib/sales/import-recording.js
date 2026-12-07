import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Agent, fetch } from 'undici';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { neon } from '@/lib/database';
import { ensureSalesSchema } from './store';
import { getSalesRecordingClient, getSalesRecordingBucketName } from './storage';
import { hasFullStaffAccess } from '@/lib/staff-full-access';
import { publicAddress } from '@/lib/automations/network';
import { problem, readPath } from '@/lib/automations/definition';
import { groupTranscriptSegments, transcriptFromSegments } from './transcript';

export function authorizeRecordingImport(acl) {
  if (!hasFullStaffAccess(acl?.user) || !acl.pages?.sales?.write || !acl.pages?.automations?.write) throw problem('Recording imports require an active admin with Sales and Automations write access.', 403);
}

export function normalizeImportedSegments(items = [], fields = {}, speakerNames = {}, timeUnit = 'seconds') {
  if (!Array.isArray(items) || items.length > 100000) throw problem('Choose a transcript segment list with at most 100,000 segments.');
  if (!['seconds','milliseconds'].includes(timeUnit)) throw problem('Choose seconds or milliseconds for transcript timing.');
  const scale = timeUnit === 'milliseconds' ? 1000 : 1;
  return groupTranscriptSegments(items.map(item => {
    const text = readPath(item, fields.text || 'text'), start = readPath(item, fields.start || 'startSeconds'), end = readPath(item, fields.end || 'endSeconds');
    const speaker = String(readPath(item, fields.speaker || 'speaker') ?? '');
    if (typeof text !== 'string' || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start) throw problem('Every transcript segment needs text and valid start/end times.');
    return { text, startSeconds: start / scale, endSeconds: end / scale, speaker,
      speakerName: String(speakerNames[speaker] || readPath(item, fields.speakerName || 'speakerName') || 'Speaker') };
  }));
}

// Download provider files without credentials, redirects, or access to private networks.
async function copyAudio(value, key) {
  let url; try { url = new URL(value); } catch { throw problem('Choose an HTTPS audio download URL.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port && url.port !== '443') throw problem('Choose a public HTTPS audio download URL without embedded credentials.');
  const addresses = await lookup(url.hostname, { all: true });
  if (!addresses.length || addresses.some(item => !publicAddress(item.address))) throw problem('Use a public audio download address.');
  const dispatcher = new Agent({ connect: { lookup: (_host, options, callback) => options.all ? callback(null, addresses) : callback(null, addresses[0].address, addresses[0].family) } });
  const directory = await mkdtemp(join(tmpdir(), 'sales-import-')), file = join(directory, 'audio');
  try {
    const response = await fetch(url, { redirect: 'error', dispatcher, signal: AbortSignal.timeout(120000) });
    if(response.status===404)throw Object.assign(new Error('Source audio file is missing (HTTP 404). Restore it in the source provider, then retry this recording.'),{code:'SOURCE_AUDIO_MISSING',status:424});
    if (!response.ok || !response.body) throw new Error('Audio download failed.');
    let bytes = 0;
    await pipeline(Readable.fromWeb(response.body), new Transform({ transform(chunk, encoding, next) {
      bytes += chunk.length; next(bytes > 1024 * 1024 * 1024 ? new Error('Recording exceeds the 1 GB import limit.') : null, chunk);
    } }), createWriteStream(file));
    const size = (await stat(file)).size;
    if (!size) throw new Error('Audio file is empty.');
    const mime = response.headers.get('content-type')?.split(';')[0] || 'application/octet-stream';
    if (!mime.startsWith('audio/') && !['application/octet-stream','video/mp4'].includes(mime)) throw problem('The download URL did not return an audio file.');
    await getSalesRecordingClient().send(new PutObjectCommand({ Bucket: getSalesRecordingBucketName(), Key: key, Body: createReadStream(file), ContentLength: size, ContentType: mime }));
    return { size, mime };
  } finally { await rm(directory, { recursive: true, force: true }); await dispatcher.close(); }
}

export async function importSalesRecording(config, { acl }) {
  authorizeRecordingImport(acl);
  const provider = String(config.provider || '').trim().slice(0,100), externalId = String(config.externalId || '').trim().slice(0,500);
  if (!provider || !externalId) throw problem('Choose a source provider and a stable recording ID.');
  await ensureSalesSchema();
  const sql = neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);
  const [prior] = await sql`SELECT id, object_key FROM sales_recordings WHERE source_provider=${provider} AND source_id=${externalId}`;
  if (config.deleted === true) {
    await sql`UPDATE sales_recordings SET source_deleted=TRUE, updated_at=NOW() WHERE source_provider=${provider} AND source_id=${externalId}`;
    return { id: prior?.id || null, decision: 'hidden' };
  }
  if (!Number.isFinite(Date.parse(config.recordedAt))) throw problem('Choose a valid recording date.');
  const duration = Number(config.duration || 0) / (config.durationUnit === 'milliseconds' ? 1000 : 1);
  if (!Number.isFinite(duration) || duration < 0) throw problem('Choose a valid recording duration.');
  const segments = normalizeImportedSegments(config.segments || [], config.segmentFields, config.speakerNames, config.segmentTimeUnit);
  const transcript = String(config.transcript || transcriptFromSegments(segments));
  const reps = config.repEmail ? await sql`SELECT id FROM staff_users WHERE lower(trim(email))=${String(config.repEmail).trim().toLowerCase()}` : [];
  const id = prior?.id || randomUUID(), key = prior?.object_key || `audio/sales/imports/${createHash('sha256').update(JSON.stringify([provider, externalId])).digest('hex')}`;
  let audio=null,audioError=null;
  try{audio=!prior?.object_key && config.audioUrl?await copyAudio(config.audioUrl,key):null;}catch(error){if(error.code!=='SOURCE_AUDIO_MISSING')throw error;audioError=error;}
  // Preserve available source evidence while the audio remains unresolved.
  const metadata={...config.metadata,...(audioError?{audioDownloadError:'SOURCE_AUDIO_MISSING'}:{})};
  const [saved] = await sql`INSERT INTO sales_recordings(id, rep_id, created_by, title, team, customer_name, conversation_type, recorded_at, consent_confirmed_at,
    object_key, audio_type, audio_bytes, duration_seconds, transcript, segments, status, source_provider, source_id, source_user_id, source_rep_name, source_metadata)
    VALUES(${id}::uuid, ${reps.length === 1 ? reps[0].id : null}, ${acl.user.id}, ${String(config.title || 'Imported recording').slice(0,500)},
      ${String(config.team || '')}, ${String(config.customerName || '')}, ${['in-person','phone','video','other'].includes(config.conversationType) ? config.conversationType : 'in-person'},
      ${config.recordedAt}::timestamptz, NULL, ${prior?.object_key || (audio ? key : null)}, ${audio?.mime || null}, ${audio?.size || null}, ${duration},
      ${transcript}, ${JSON.stringify(segments)}::jsonb, ${prior?.object_key || audio ? 'uploaded' : 'draft'},
      ${provider}, ${externalId}, ${String(config.sourceUserId || config.repEmail || externalId)}, ${String(config.repName || 'Imported rep')}, ${JSON.stringify(metadata)}::jsonb)
    ON CONFLICT(source_provider, source_id) WHERE source_id IS NOT NULL DO UPDATE SET
      source_deleted=FALSE, source_rep_name=EXCLUDED.source_rep_name, source_metadata=EXCLUDED.source_metadata,
      rep_id=COALESCE(sales_recordings.rep_id,EXCLUDED.rep_id), object_key=COALESCE(sales_recordings.object_key,EXCLUDED.object_key),
      audio_type=COALESCE(sales_recordings.audio_type,EXCLUDED.audio_type), audio_bytes=COALESCE(sales_recordings.audio_bytes,EXCLUDED.audio_bytes),
      transcript=CASE WHEN sales_recordings.transcript='' THEN EXCLUDED.transcript ELSE sales_recordings.transcript END,
      segments=CASE WHEN sales_recordings.transcript='' THEN EXCLUDED.segments ELSE sales_recordings.segments END,
      status=CASE WHEN sales_recordings.status='draft' AND sales_recordings.object_key IS NULL AND EXCLUDED.object_key IS NOT NULL THEN 'uploaded' ELSE sales_recordings.status END, updated_at=NOW()
    RETURNING id`;
  if(audioError&&config.allowMissingAudio!==true)throw audioError;
  return { id: saved.id, decision: audioError?'partial':prior ? 'updated' : 'imported', hasAudio: Boolean(prior?.object_key || audio), hasTranscript: Boolean(transcript) };
}
