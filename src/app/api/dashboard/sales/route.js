import { currentDashboardAcl } from '@/lib/dashboard-acl-context';
import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { listActiveStaffUsers } from '@/lib/staff-users';
import { hasFullStaffAccess } from '@/lib/staff-full-access';
import { aggregateSales } from '@/lib/sales/model';
import { listSalesRecords, recordingFilterOptions } from '@/lib/sales/store';
import { salesActor, salesHandler } from '@/lib/sales/api';

export const GET = withPageAcl("/api/dashboard/sales", "GET", salesHandler(async request => {
  const actor = salesActor();
  const search = new URL(request.url).searchParams;
  const library = search.get('view') === 'library';
  const page = Number(search.get('page') || 1);
  if (library && (!Number.isSafeInteger(page) || page < 1 || page > 1000000)) return Response.json({error: 'Choose a valid page.'}, {status: 400});
  const to = search.get('to') ? new Date(search.get('to')) : library ? null : new Date();
  const from = search.get('from') ? new Date(search.get('from')) : library ? null : new Date(Date.now() - 30 * 86400000);
  if ((to && !Number.isFinite(+to)) || (from && !Number.isFinite(+from)) || (from && to && to <= from) || (!library && to - from > 366 * 86400000)) {
    return Response.json({ error: library ? 'Choose a valid date range.' : 'Choose a valid date range of up to one year.' }, { status: 400 });
  }
  const records = await listSalesRecords({ from: from?.toISOString() || '-infinity', to: to?.toISOString() || 'infinity', repId: (search.get('rep') || '').slice(0, 600), team: (search.get('team') || '').slice(0, 100), query: (search.get('q') || '').slice(0, 200), outcome: library && ['won','lost','follow-up','unknown'].includes(search.get('outcome')) ? search.get('outcome') : '', viewerId: actor.id, libraryPage: library ? page : null, sort: library ? search.get('sort') : 'newest' });
  if (records.length > 2000) return Response.json({ error: 'More than 2,000 recordings match. Narrow the date range or filters to calculate complete analytics.' }, { status: 422 });
  // The Sales workspace is access-controlled to Sales staff, but its rep
  // selectors use the canonical active employee directory. Department labels
  // are not reliable enough to define the recording/scorecard roster.
  const people = (await listActiveStaffUsers()).map(user => ({ id: String(user.id), name: user.name }));
  return Response.json({ records, ...(library ? { total: Number(records[0]?.match_count || 0), filterOptions: await recordingFilterOptions() } : { analytics: aggregateSales(records) }), people, actorId: String(actor.id), canWrite: currentDashboardAcl()?.pages.sales.write === true, isAdmin: hasFullStaffAccess(actor) });
}));
