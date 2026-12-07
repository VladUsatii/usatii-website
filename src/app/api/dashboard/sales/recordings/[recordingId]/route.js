import { after } from 'next/server';
import { getSalesScript } from '@/lib/sales/scripts';
import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { salesRecording, salesHandler, readSalesBody, publicSalesRecord } from '@/lib/sales/api';
import { patchRecordingSchema } from '@/lib/sales/model';
import { patchSalesRecord, markSalesRecordingViewed } from '@/lib/sales/store';

export const maxDuration = 300;
export const GET = withPageAcl("/api/dashboard/sales/recordings/[recordingId]", "GET", salesHandler(async (_request, context) => {
  const { actor, record } = await salesRecording(context);
  await markSalesRecordingViewed(record.id, actor.id);
  return Response.json({ record: publicSalesRecord(record) });
}));
export const PATCH = withPageAcl("/api/dashboard/sales/recordings/[recordingId]", "PATCH", salesHandler(async (request, context) => {
  const { actor, record } = await salesRecording(context, { write: true });
  const patch = patchRecordingSchema.parse(await readSalesBody(request));
  if (patch.scriptId) { const script = await getSalesScript(patch.scriptId); if (!script || script.archived) return Response.json({ error: 'Choose an available meeting script.' }, { status: 400 }); }
  if (patch.completedFollowUps?.some(index => !record.analysis?.nextSteps?.[index])) return Response.json({ error: 'Follow-up no longer exists. Reload this recording.' }, { status: 409 });
  const updated = await patchSalesRecord(record.id, patch);
  if (!updated) return Response.json({ error: 'Recording is processing. Try again shortly.' }, { status: 409 });
  if (patch.outcome === 'won') {
    const { queueWonRecordings } = await import('@/lib/automations/sales-won');
    const runs = await queueWonRecordings(record.id);
    const pending = runs.filter(run => run.id && !run.duplicate);
    if (pending.length) after(async () => {
      const { processAutomationRuns } = await import('@/lib/automations/worker');
      for (const run of pending) await processAutomationRuns({runId:run.id,limit:1});
    });
    return Response.json({ record: publicSalesRecord(updated), automationRuns: runs });
  }
  return Response.json({ record: publicSalesRecord(updated) });
}));
