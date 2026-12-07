import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { currentDashboardAcl } from '@/lib/dashboard-acl-context';
import { listActiveStaffUsers } from '@/lib/staff-users';
import { getEmployeeTimeDetail, getEmployeeClockState } from '@/lib/employee-time/store';
import { assignPayGroup, ensureTimeManagementSchema, governmentJobs, importAdpPayGroups, managedRevisions, payGroupSettings, saveGovernmentJob, saveManagedRevision } from '@/lib/time/management-store';
import { shiftChangeSummary, validateManagedShift } from '@/lib/time/managed-shifts';
import { neon } from '@/lib/database';

const identity = {kind:z.literal('employee'),personId:z.string().regex(/^\d+$/)};
export const timeManagementSchema = z.discriminatedUnion('operation',[
  z.object({operation:z.literal('import_pay_groups')}),
  z.object({operation:z.literal('pay_group'),...identity,code:z.string().trim().min(1).max(100).nullable()}),
  z.object({operation:z.literal('job'),name:z.string().trim().min(2).max(160),rateCents:z.number().int().min(1).max(10000000)}),
  z.object({operation:z.literal('shift'),...identity,revision:z.number().int().nonnegative(),shiftId:z.string().min(1).max(100).nullable(),removed:z.boolean().default(false),reason:z.string().trim().min(5).max(2000),startedAt:z.iso.datetime(),endedAt:z.iso.datetime(),mealPeriods:z.array(z.object({startedAt:z.iso.datetime(),endedAt:z.iso.datetime()})).max(32).optional(),mealMinutes:z.number().int().min(0).max(360),timeType:z.enum(['regular','travel','mixed']),governmentJobId:z.string().regex(/^\d+$/).nullable().default(null)})
]);
function access() {
  const acl=currentDashboardAcl();
  if(!acl?.pages?.time?.write) throw Object.assign(new Error('Timecard read/write access required.'),{status:403});
  return acl;
}
function errorResponse(error) { return Response.json({error:error instanceof z.ZodError?'Check the timecard fields.':error.status?error.message:'Timecard management is temporarily unavailable.'},{status:error instanceof z.ZodError?400:error.status||503}); }
const detail=(kind,id,range)=>getEmployeeTimeDetail(id,range);
async function location(kind,id) {
  const state=await getEmployeeClockState(id);
  if(!state.onClock) return {onClock:false,location:null};
  await ensureTimeManagementSchema();
  const sql=neon(process.env.DATABASE_URL||process.env.POSTGRES_URL);
  const events=await sql`SELECT latitude,longitude,accuracy_meters,captured_at FROM (
    SELECT latitude,longitude,accuracy_meters,captured_at FROM employee_time_events WHERE staff_user_id=${id} AND latitude IS NOT NULL
    UNION ALL SELECT latitude,longitude,accuracy_meters,captured_at FROM employee_time_locations WHERE staff_user_id=${id}
  ) samples WHERE captured_at>=(SELECT MAX(captured_at) FROM employee_time_events WHERE staff_user_id=${id} AND action='clock_in') ORDER BY captured_at DESC LIMIT 1`;
  return {onClock:true,location:events[0]||null};
}
export async function readManagedTime({ kind, personId, from, to }) {
  const acl = access();
  const start = new Date(from), end = new Date(to);
  if (!Number.isFinite(+start) || !Number.isFinite(+end) || end <= start || end - start > 32 * 86400000) {
    throw Object.assign(new Error('Choose up to 32 days.'), { status: 400 });
  }
  const people = await listActiveStaffUsers();
  const range = { from: start.toISOString(), to: end.toISOString() };
  if (personId) {
    if (!people.some(person => String(person.id) === personId)) throw Object.assign(new Error('Person not found.'), { status: 404 });
    const [current, revisions, currentDetail] = await Promise.all([location(kind, personId), managedRevisions(kind, personId), detail(kind, personId, range)]);
    return { ...current, ...(acl.pages?.payroll?.write && (kind !== "installer" || acl.pages?.installers?.view) ? {canSetPayGroup:true,...await payGroupSettings(kind,personId)} : {}), shifts: currentDetail.shifts, revision: Number(revisions.at(-1)?.revision || 0),
      audit: revisions.map(row => ({ id: String(row.id), shiftId: row.shift_key, reason: row.data?.correctionSummary || row.reason, removed: row.removed, actorId: String(row.actor_user_id), createdAt: row.created_at })) };
  }
  const rows = await Promise.all(people.map(async person => {
    const id = String(person.id);
    return { id, name: person.name, shifts: (await detail(kind, id, range)).shifts };
  }));
  return { people: rows, jobs: await governmentJobs() };
}

export async function getTimeManagement(request) {
  try {
    const params = new URL(request.url).searchParams;
    return Response.json(await readManagedTime({
      kind: z.enum(['employee', 'installer']).parse(params.get('kind') || 'employee'),
      personId: params.get('personId'), from: params.get('from'), to: params.get('to'),
    }));
  } catch (error) { return errorResponse(error); }
}
export async function runTimeManagement(input) {
  const acl=access(),body=timeManagementSchema.parse(input);
  if (['pay_group','import_pay_groups'].includes(body.operation) && (!acl.pages?.payroll?.write || (body.kind==='installer' && !acl.pages?.installers?.view))) {
    throw Object.assign(new Error('Payroll write access is required to configure pay groups.'),{status:403});
  }
  if(body.operation==='import_pay_groups') return {ok:true,count:await importAdpPayGroups()};
  if(body.operation==='pay_group'){
    const people = await listActiveStaffUsers();
    if (!people.some(person => String(person.id)===body.personId)) throw Object.assign(new Error('Person not found.'),{status:404});
    await assignPayGroup(body.kind,body.personId,body.code);
    return {ok:true};
  }
  if(body.operation==='job'){await saveGovernmentJob(body.name,body.rateCents,acl.user.id);return {ok:true};}
  const now=new Date(),from=new Date(+now-366*86400000);
  if(+new Date(body.startedAt)<+from) throw Object.assign(new Error('Corrections must be within the last year.'),{status:400});
  const d=await detail(body.kind,body.personId,{from:from.toISOString(),to:now.toISOString()});
  const existing=body.shiftId?d.shifts.find(s=>String(s.id)===body.shiftId):null;
  if(body.shiftId&&!existing) throw Object.assign(new Error('Shift not found. Refresh the calendar.'),{status:404});
  if(existing?.open) throw Object.assign(new Error('Clock out before correcting or removing an active shift.'),{status:409});
  if(body.removed&&!existing) throw Object.assign(new Error('Select a recorded shift to remove.'),{status:400});
  const job=body.governmentJobId?(await governmentJobs()).find(j=>j.id===body.governmentJobId):null;
  if(body.governmentJobId&&!job) throw Object.assign(new Error('Select a configured government job.'),{status:400});
  if (!body.mealPeriods && existing?.correctedMealPunches && Math.round(existing.mealMinutes) === body.mealMinutes) body.mealPeriods = existing.mealPeriods;
  if (body.mealPeriods && !body.removed) {
    let prior = Date.parse(body.startedAt);
    let duration = 0;
    for (const meal of body.mealPeriods) {
      const start = Date.parse(meal.startedAt), end = Date.parse(meal.endedAt);
      if (start < prior || end <= start || end > Date.parse(body.endedAt)) throw Object.assign(new Error('Lunch punches must be ordered and fall inside the shift.'), {status:400});
      duration += end - start;
      prior = end;
    }
    body.mealMinutes = duration / 60000;
    if (body.mealMinutes > 360) throw Object.assign(new Error('Check unpaid meal duration.'), {status:400});
  }
  const data=body.removed?existing:validateManagedShift({...existing,...(body.mealPeriods ? {mealPeriods:body.mealPeriods, correctedMealPunches:true} : existing?.mealMinutes !== body.mealMinutes ? {correctedMealPunches:false} : {}),startedAt:body.startedAt,endedAt:body.endedAt,mealMinutes:body.mealMinutes,timeType:body.timeType,timePeriods:body.timeType==='mixed'?existing?.timePeriods:null,governmentJobId:job?.id||null,governmentJobName:job?.name||null,governmentRateCents:job?Number(job.rateCents):null,clockInLocation:existing?.clockInLocation||null,clockOutLocation:existing?.clockOutLocation||null},d.shifts,body.shiftId,now);
  data.correctionSummary = shiftChangeSummary(existing, body.removed ? null : data, body.reason);
  await saveManagedRevision({...body,shiftId:body.shiftId||`manual-${randomUUID()}`,data},acl.user.id);
  return {ok:true};
}

export async function postTimeManagement(request) {
  try { return Response.json(await runTimeManagement(await request.json())); }
  catch (error) { return errorResponse(error); }
}
