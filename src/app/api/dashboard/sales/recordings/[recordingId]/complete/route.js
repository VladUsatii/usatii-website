import { randomUUID } from 'node:crypto';
import { CopyObjectCommand } from '@aws-sdk/client-s3';
import { z } from 'zod';
import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { salesRecording, salesHandler, readSalesBody } from '@/lib/sales/api';
import { MAX_AUDIO_BYTES, AUDIO_FORMATS } from '@/lib/sales/model';
import { headSalesRecordingObject, getSalesRecordingClient, getSalesRecordingBucketName, deleteSalesRecordingObject } from '@/lib/sales/storage';
import { completeSalesUpload } from '@/lib/sales/store';

export const POST = withPageAcl("/api/dashboard/sales/recordings/[recordingId]/complete", "POST", salesHandler(async (request, context) => {
  const { record } = await salesRecording(context, { write: true });
  if (record.object_key) return Response.json({ ok: true });
  if (!record.upload_key) return Response.json({ error: 'Request an upload first.' }, { status: 409 });
  const { durationSeconds } = z.object({ durationSeconds: z.number().min(0).max(86400).default(0) }).parse(await readSalesBody(request));
  const head = await headSalesRecordingObject(record.upload_key);
  if (!head.ContentLength || head.ContentLength > MAX_AUDIO_BYTES || Number(head.ContentLength) !== Number(record.audio_bytes) || head.ContentType !== record.audio_type) return Response.json({ error: 'Uploaded audio does not match the expected file type or size.' }, { status: 400 });
  // Finalize into a different key so an unexpired upload URL cannot replace saved evidence.
  const key = `audio/sales/recordings/${record.id}/${randomUUID()}.${AUDIO_FORMATS[record.audio_type]}`;
  const bucket = getSalesRecordingBucketName();
  await getSalesRecordingClient().send(new CopyObjectCommand({ Bucket: bucket, Key: key, CopySource: `${bucket}/${record.upload_key}`, CopySourceIfMatch: head.ETag }));
  if (!await completeSalesUpload(record.id, record.upload_key, key, durationSeconds)) {
    await deleteSalesRecordingObject(key).catch(() => {});
    return Response.json({ error: 'Upload changed. Reload and retry.' }, { status: 409 });
  }
  await deleteSalesRecordingObject(record.upload_key).catch(() => {});
  return Response.json({ ok: true });
}));
