import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { salesRecording, salesHandler, readSalesBody } from '@/lib/sales/api';
import { AUDIO_FORMATS, MAX_AUDIO_BYTES } from '@/lib/sales/model';
import { createSalesRecordingUploadUrl } from '@/lib/sales/storage';
import { setSalesUpload } from '@/lib/sales/store';

export const POST = withPageAcl("/api/dashboard/sales/recordings/[recordingId]/upload", "POST", salesHandler(async (request, context) => {
  const { record } = await salesRecording(context, { write: true });
  const input = z.object({ type: z.enum(Object.keys(AUDIO_FORMATS)), bytes: z.number().int().positive().max(MAX_AUDIO_BYTES) }).parse(await readSalesBody(request));
  const key = `audio/sales/uploads/${record.id}/${randomUUID()}.${AUDIO_FORMATS[input.type]}`;
  const url = await createSalesRecordingUploadUrl(key, { contentType: input.type, expiresIn: 300 });
  if (!await setSalesUpload(record.id, key, input.type, input.bytes)) return Response.json({ error: 'This recording already has audio or is being processed.' }, { status: 409 });
  return Response.json({ url });
}));
