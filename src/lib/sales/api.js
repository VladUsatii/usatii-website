import 'server-only';
import { z } from 'zod';
import { currentDashboardAcl } from '@/lib/dashboard-acl-context';
import { canAccessSales, canManageSalesRecording } from '@/lib/sales/permissions';
import { getSalesRecord } from '@/lib/sales/store';

export function salesActor({ write = false } = {}) {
  const acl = currentDashboardAcl();
  if (!acl?.pages.sales?.view || !canAccessSales(acl.user, acl.pages)) throw Object.assign(new Error('Sales access required.'), { status: 403 });
  if (write && !acl.pages.sales.write) throw Object.assign(new Error('Sales write access required.'), { status: 403 });
  return { ...acl.user, pages: acl.pages };
}
export async function salesRecording(context, { write = false } = {}) {
  const actor = salesActor({ write });
  const { recordingId } = await context.params;
  if (!z.uuid().safeParse(recordingId).success) throw Object.assign(new Error('Invalid recording id.'), { status: 400 });
  const record = await getSalesRecord(recordingId);
  if (!record) throw Object.assign(new Error('Recording not found.'), { status: 404 });
  if (write && !canManageSalesRecording(actor, record)) throw Object.assign(new Error('Only the assigned rep or an admin may change this recording.'), { status: 403 });
  return { actor, record };
}
export function publicSalesRecord(record) {
  const { object_key, upload_key, processing_token, ...safe } = record;
  return { ...safe, has_audio: Boolean(object_key), has_transcript: Boolean(record.transcript) };
}
export async function readSalesBody(request) {
  if (Number(request.headers.get('content-length') || 0) > 700000) throw Object.assign(new Error('Request is too large.'), { status: 413 });
  const text = await request.text();
  if (text.length > 700000) throw Object.assign(new Error('Request is too large.'), { status: 413 });
  try { return JSON.parse(text); } catch { throw Object.assign(new Error('Invalid JSON.'), { status: 400 }); }
}
export function salesHandler(handler) {
  return async (...args) => {
    try { return await handler(...args); }
    catch (error) {
      if (error instanceof z.ZodError) return Response.json({ error: error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ') }, { status: 400 });
      const status = error.status || 503;
      return Response.json({ error: error.status ? error.message : 'Sales workspace is unavailable. Check database and recording storage configuration.' }, { status });
    }
  };
}
