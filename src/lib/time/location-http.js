import { z } from 'zod';
import { currentDashboardAcl } from '@/lib/dashboard-acl-context';
import { ensureTimeManagementSchema } from '@/lib/time/management-store';
import { ensureEmployeeTimeSchema } from '@/lib/employee-time/store';
import { clockLocationError } from '@/lib/time/clock-location';
import { neon } from '@/lib/database';
const schema=z.object({latitude:z.number().min(-90).max(90),longitude:z.number().min(-180).max(180),accuracyMeters:z.number().nonnegative(),capturedAt:z.number().finite()});
export async function postTimeLocation(request) {
  try {
    const acl=currentDashboardAcl();
    if(!acl?.pages?.time?.write) return Response.json({error:'Timecard write access required.'},{status:403});
    const body=schema.parse(await request.json());
    const error=clockLocationError(body);
    if(error)return Response.json({error},{status:400});
    await ensureEmployeeTimeSchema();await ensureTimeManagementSchema();
    const sql=neon(process.env.DATABASE_URL||process.env.POSTGRES_URL);
    // Test active clock state in the insert so a delayed location cannot be saved after clock-out.
    await sql`INSERT INTO employee_time_locations(staff_user_id,latitude,longitude,accuracy_meters,captured_at)
      SELECT ${acl.user.id},${body.latitude},${body.longitude},${body.accuracyMeters},${new Date(body.capturedAt).toISOString()}::timestamptz
      FROM employee_time_state WHERE staff_user_id=${acl.user.id} AND last_action IS NOT NULL AND last_action<>'clock_out'
      AND ${new Date(body.capturedAt).toISOString()}::timestamptz >= (SELECT MAX(captured_at) FROM employee_time_events WHERE staff_user_id=${acl.user.id} AND action='clock_in')`;
    return Response.json({ok:true});
  }catch(error){return Response.json({error:error instanceof z.ZodError?'Invalid location.':'Unable to save location.'},{status:error instanceof z.ZodError?400:503});}
}
