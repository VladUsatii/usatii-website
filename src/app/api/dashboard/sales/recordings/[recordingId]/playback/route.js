import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { salesRecording, salesHandler } from '@/lib/sales/api';
import { createSalesRecordingPlaybackUrl } from '@/lib/sales/storage';

export const GET = withPageAcl("/api/dashboard/sales/recordings/[recordingId]/playback", "GET", salesHandler(async (_request, context) => {
  const { record } = await salesRecording(context);
  if (!record.object_key) return Response.json({ error: 'This recording has no audio.' }, { status: 404 });
  return Response.redirect(await createSalesRecordingPlaybackUrl(record.object_key), 307);
}));
