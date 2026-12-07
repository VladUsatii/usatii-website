import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { salesRecording, salesHandler } from '@/lib/sales/api';
import { processSalesRecord } from '@/lib/sales/analysis';

export const runtime = 'nodejs';
export const maxDuration = 300;
export const POST = withPageAcl("/api/dashboard/sales/recordings/[recordingId]/process", "POST", salesHandler(async (_request, context) => {
  const { actor, record } = await salesRecording(context, { write: true });
  if (!record.transcript && !record.object_key) return Response.json({ error: 'Upload audio or save a transcript before analyzing.' }, { status: 400 });
  await processSalesRecord(record, actor.id);
  return Response.json({ ok: true });
}));
