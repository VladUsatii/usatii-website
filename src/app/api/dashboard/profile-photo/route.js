import { requirePortalSession } from '@/lib/portal/auth';
import { portalSql } from '@/lib/portal/database';
import { ensureEmployeeProfiles } from '@/lib/portal/employee-profiles';

export async function PATCH(request) {
  const { session, error } = await requirePortalSession('admin');
  if (error) return error;
  const maxBytes = 2 * 1024 * 1024;
  const length = Number(request.headers.get('content-length'));
  if (length > maxBytes) return Response.json({error:'Photo exceeds 2 MB.'},{status:413});
  if (request.headers.get('content-type') !== 'image/jpeg' || !request.body) return Response.json({error:'Choose a JPEG photo.'},{status:415});
  const chunks = [];
  let size = 0;
  const reader = request.body.getReader();
  while (true) {
    const {done,value} = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) { await reader.cancel(); return Response.json({error:'Photo exceeds 2 MB.'},{status:413}); }
    chunks.push(value);
  }
  const photo = Buffer.concat(chunks);
  if (photo.length < 4 || photo.readUInt16BE(0) !== 0xffd8 || photo.readUInt16BE(photo.length-2) !== 0xffd9) return Response.json({error:'Invalid JPEG.'},{status:400});
  await ensureEmployeeProfiles();
  const {rows:[row]} = await portalSql`INSERT INTO portal_employee_profiles(user_id,photo,photo_updated_at)
    VALUES(${session.userId},decode(${photo.toString('base64')},'base64'),now())
    ON CONFLICT(user_id) DO UPDATE SET photo=excluded.photo,photo_updated_at=excluded.photo_updated_at RETURNING photo_updated_at`;
  return Response.json({profilePhotoUrl:'/api/dashboard/profile-photo?id='+session.userId+'&v='+new Date(row.photo_updated_at).getTime()});
}

export async function GET(request) {
  const {error} = await requirePortalSession('admin');
  if (error) return error;
  await ensureEmployeeProfiles();
  const id = new URL(request.url).searchParams.get('id');
  const {rows:[row]} = await portalSql`SELECT encode(p.photo,'base64') AS photo FROM portal_employee_profiles p JOIN portal_users u ON u.id=p.user_id WHERE u.role='admin' AND u.is_active AND u.id::text=${id}`;
  if (!row?.photo) return new Response(null,{status:404});
  return new Response(Buffer.from(row.photo,'base64'),{headers:{'Content-Type':'image/jpeg','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
