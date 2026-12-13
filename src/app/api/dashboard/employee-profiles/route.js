import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { getActiveStaffSession } from '@/lib/staff-session';
import { portalSql } from '@/lib/portal/database';
import { ensureEmployeeProfiles } from '@/lib/portal/employee-profiles';

async function handleGET(request) {
  const {user:session} = await getActiveStaffSession();
  await ensureEmployeeProfiles();
  const search = new URL(request.url).searchParams;
  const id = search.get('employee');
  const { rows } = await portalSql`SELECT u.id::text, u.email, u.role, coalesce(p.name, split_part(u.email,'@',1)) AS name,
    p.position, p.department, p.specialty, p.years_experience, p.availability, p.photo_updated_at
    FROM portal_users u LEFT JOIN portal_employee_profiles p ON u.id=p.user_id
    WHERE u.is_active AND u.role IN ('admin','employee') AND (${id}::text IS NULL OR u.id::text=${id}) ORDER BY name`;
  if (id && !rows.length) return Response.json({ error:'Profile unavailable.' }, {status:404});
  const query = search.get('q')?.trim().toLowerCase();
  const items = rows.map(({ specialty, years_experience, availability, photo_updated_at, ...person }) => ({
    ...person, application:{summaryTrade:specialty, summaryYearsExperience:years_experience, summaryAvailability:availability},
    profilePhotoUrl:photo_updated_at ? '/api/dashboard/profile-photo?id='+person.id+'&v='+new Date(photo_updated_at).getTime() : null,
  }));
  return Response.json({items:query ? items.filter(p => [p.email,p.name,p.department].some(v=>v?.toLowerCase().includes(query))).slice(0,8) : items,currentUserId:String(session.id)});
}

export const GET = withPageAcl("/api/dashboard/employee-profiles", "GET", handleGET);
