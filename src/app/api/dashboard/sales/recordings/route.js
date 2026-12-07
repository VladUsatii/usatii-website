import { getSalesScript } from '@/lib/sales/scripts';
import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { findStaffUserById } from '@/lib/staff-users';
import { hasFullStaffAccess } from '@/lib/staff-full-access';
import { createRecordingSchema } from '@/lib/sales/model';
import { createSalesRecord } from '@/lib/sales/store';
import { salesActor, salesHandler, readSalesBody, publicSalesRecord } from '@/lib/sales/api';

export const POST = withPageAcl("/api/dashboard/sales/recordings", "POST", salesHandler(async request => {
  const actor = salesActor();
  const input = createRecordingSchema.parse(await readSalesBody(request));
  if (input.scriptId) { const script = await getSalesScript(input.scriptId); if (!script || script.archived) return Response.json({ error: 'Choose an available meeting script.' }, { status: 400 }); }
  input.repId ||= String(actor.id);
  if (input.repId !== String(actor.id) && !hasFullStaffAccess(actor)) return Response.json({ error: 'Only admins can assign recordings to another rep.' }, { status: 403 });
  const rep = await findStaffUserById(input.repId);
  if (rep?.status !== 'active' || !['admin', 'employee'].includes(rep?.role)) return Response.json({ error: 'Choose an active employee.' }, { status: 400 });
  return Response.json({ record: publicSalesRecord(await createSalesRecord(input, actor)) }, { status: 201 });
}));
