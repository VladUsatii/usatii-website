import 'server-only';
import { redirect } from 'next/navigation';
import { randomBytes } from 'node:crypto';
import { portalSql as sql } from './portal/database';
import { getCurrentPortalSession } from './portal/auth';
import { isPortalOwner } from './portal/owner';
import { normalizeEmail, hashPassword } from './portal/passwords';
import { createPasswordResetToken } from './portal/password-reset';
import { sendPasswordResetEmail } from './portal/resend';
import { inferPagePermissions, validatePageOverrides } from './dashboard-acl-policy';
import { ensureEmployeeProfiles } from './portal/employee-profiles';

let ready;
async function ensureDirectory() {
  return ready ||= (async () => {
    await ensureEmployeeProfiles();
    await sql`DO $migration$
      BEGIN
        PERFORM pg_advisory_xact_lock(1901213);
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='portal_users' AND column_name='staff_access') THEN
          ALTER TABLE portal_users DROP CONSTRAINT IF EXISTS portal_users_role_check,
            ADD CONSTRAINT portal_users_role_check CHECK(role IN ('admin','employee','client')),
            ADD COLUMN staff_access jsonb NOT NULL DEFAULT '{}',
            ADD COLUMN staff_revision bigint NOT NULL DEFAULT 1,
            ADD COLUMN staff_details jsonb NOT NULL DEFAULT '{}';
        END IF;
      END $migration$`;
    await sql`CREATE TABLE IF NOT EXISTS portal_access_history (
      id bigserial PRIMARY KEY, subject_id bigint NOT NULL, actor_user_id bigint NOT NULL,
      reason text NOT NULL, permissions jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`;
  })().catch(e=>{ready=null;throw e});
}
export async function adminUser() {
  const session=await getCurrentPortalSession();
  if (!session) redirect('/admin/login?next=/admin');
  if (session.role !== 'admin') redirect(session.role === 'client' ? '/portal/dashboard' : '/dashboard');
  await ensureDirectory();
  return {id:String(session.userId),email:session.email,name:session.email,status:'active',role:'admin',isOwner:isPortalOwner(session)};
}
function fail(message,status=400){throw Object.assign(new Error(message),{status})}
export const ownerRoute = handler => staffRoute(handler, true);
export const adminRoute = handler => staffRoute(handler, false);

function staffRoute(handler, ownerOnly) {
  return async (request,context)=>{
    const session=await getCurrentPortalSession();
    if(session?.role !== 'admin') return Response.json({error:'Administrator access required.'},{status:session?403:401});
    if(ownerOnly && !isPortalOwner(session))return Response.json({error:'Owner access required.'},{status:session?403:401});
    try {
      await ensureDirectory();
      return Response.json(await handler(request,session,context),{headers:{'Cache-Control':'no-store'}});
    } catch(e) {
      if(e.code==='23505')return Response.json({error:'Email already in use.'},{status:409});
      if(!e.status)console.error('Staff operation failed',e.code);
      return Response.json({error:e.status?e.message:'Unable to complete staff operation.'},{status:e.status||500});
    }
  };
}
export async function directory() {
  const {rows}=await sql`SELECT u.id::text,u.email,u.role,u.is_active,u.staff_details,u.staff_revision::text,u.staff_access,
      p.name,p.position,p.department,p.photo_updated_at FROM portal_users u LEFT JOIN portal_employee_profiles p ON p.user_id=u.id
      WHERE u.role IN ('admin','employee') ORDER BY lower(coalesce(p.name,u.email))`;
  return rows.map(u=>({...u.staff_details,id:u.id,email:u.email,role:u.role,name:u.name||u.email,position:u.position,department:u.department,
    profilePhotoUrl:u.photo_updated_at?'/api/dashboard/profile-photo?id='+u.id+'&v='+new Date(u.photo_updated_at).getTime():'',
    status:u.is_active?'active':u.staff_details.status||'disabled',isOwner:isPortalOwner(u),fullAccess:u.role==='admin',
    revision:u.staff_revision,overrides:u.staff_access,canWriteLmsCourses:!!u.staff_details.courseAuthorEnabled,canAccessRecruitment:!!u.staff_details.recruitmentEnabled}));
}
async function subject(id){
  const u=(await directory()).find(x=>x.id===String(id));
  if(!u) fail('Employee not found.',404);
  return u;
}
export async function record(id) {
  const user=await subject(id);
  const {rows:audit}=await sql`SELECT h.id::text,h.created_at,h.reason,h.actor_user_id,u.email AS actor_name FROM portal_access_history h LEFT JOIN portal_users u ON h.actor_user_id=u.id WHERE h.subject_id=${id} ORDER BY h.id DESC LIMIT 30`;
  return {user,defaults:inferPagePermissions({...user,status:'active'}),revision:user.revision,overrides:user.overrides,audit};
}
export async function saveAccess({subjectId,overrides,revision,reason},session) {
  const u=await subject(subjectId);
  if(u.fullAccess||u.isOwner)fail('Administrator access is locked.',403);
  if(!validatePageOverrides(overrides)||!String(reason||'').trim()||String(revision)!==u.revision)fail('Invalid or stale permissions. Reload before saving.',409);
  const result=await sql`WITH changed AS (UPDATE portal_users SET staff_access=${JSON.stringify(overrides)}::jsonb,staff_revision=staff_revision+1,updated_at=now()
    WHERE id=${u.id} AND role='employee' AND staff_revision=${revision} RETURNING id,staff_access)
    INSERT INTO portal_access_history(subject_id,actor_user_id,reason,permissions) SELECT id,${session.userId},${String(reason).trim().slice(0,1000)},staff_access FROM changed RETURNING id`;
  if(!result.rows.length)fail('Access changed. Reload before saving.',409);
  return {record:await record(u.id)};
}
function identity(data){
  const name=String(data.name||'').trim(),email=normalizeEmail(data.email);
  if(!name||name.length>160||!/^\S+@\S+\.\S+$/.test(email)||email.length>255||email===normalizeEmail(process.env.PORTAL_OWNER_EMAIL))fail('Enter a valid employee name and email.');
  return {name,email};
}
async function checkSupervisors(ids,id){
  if(!Array.isArray(ids))fail('Invalid supervisors.');
  const staff=await directory(),seen=new Set();
  function visit(key){
    if(key===id)fail('A supervisor cannot report to this employee.');
    if(seen.has(key))return;
    seen.add(key);
    const u=staff.find(s=>s.id===key);
    if(!u)fail('Unknown supervisor.');
    for(const parent of u.supervisorUserIds||[])visit(String(parent));
  }
  ids.map(String).forEach(visit);
  return ids.map(String);
}
export async function hire(data,session) {
  const {name,email}=identity(data),access=data.pageAccess||{};
  if(!validatePageOverrides(access))fail('Invalid permissions.');
  const supervisorUserIds=await checkSupervisors(data.supervisorId?[data.supervisorId]:[]);
  const password=await hashPassword(randomBytes(48).toString('hex'));
  const {rows:[user]}=await sql`WITH added AS (
    INSERT INTO portal_users(email,password_hash,role,staff_access,staff_details) VALUES
      (${email},${password},'employee',${JSON.stringify(access)}::jsonb,${JSON.stringify({supervisorUserIds})}::jsonb) RETURNING id,staff_access
    ), history AS (INSERT INTO portal_access_history(subject_id,actor_user_id,reason,permissions) SELECT id,${session.userId},'Initial access',staff_access FROM added)
    INSERT INTO portal_employee_profiles(user_id,name,position,department) SELECT id,${name},${data.position||''},${data.department||''} FROM added RETURNING user_id::text AS id`;
  let message='Employee added. Password setup email sent.';
  let setupUrl;
  try {
    const reset=await createPasswordResetToken(email);
    const resetUrl=new URL('/reset-password',process.env.BASE_URL||'https://www.usatii.com');
    resetUrl.searchParams.set('token',reset.token);
    setupUrl=resetUrl.href;
    await sendPasswordResetEmail({email,resetUrl:setupUrl});
    setupUrl=undefined;
  } catch {message=setupUrl?'Employee added. Email delivery failed. Share this one-time setup link privately with the employee.':'Employee added. Use Forgot password to request a new setup link.'}
  return {data:{employeeId:user.id,message,setupUrl}};
}
export async function updateEmployee(id,data){
  const old=await subject(id);
  if(old.isOwner)fail('The owner account is protected.',403);
  const u={...old,...data}, {name,email}=identity(u);
  if(!['admin','employee'].includes(u.role)||!['active','pending','disabled','rejected'].includes(u.status))fail('Invalid role or status.');
  const supervisorUserIds=await checkSupervisors(u.supervisorUserIds||[],old.id);
  const details={supervisorUserIds,status:u.status,application:{reviewStatus:u.applicationReviewStatus||old.application?.reviewStatus,reviewNotes:u.applicationReviewNotes??old.application?.reviewNotes,sections:u.sections||old.application?.sections}};
  for(const key of ['inventoryAccessRole','creditAmount','creditsUnlimited','profileVisibleToHr','courseAuthorEnabled','recruitmentEnabled'])details[key]=u[key];
  const {rows}=await sql`WITH changed AS (UPDATE portal_users SET email=${email},role=${u.role},is_active=${u.status==='active'},staff_details=${JSON.stringify(details)}::jsonb,
    staff_revision=staff_revision+1,updated_at=now() WHERE id=${old.id} AND staff_revision=${old.revision} RETURNING id),
    invalidated AS (UPDATE portal_password_reset_tokens SET used_at=now() WHERE user_id IN (SELECT id FROM changed) AND used_at IS NULL AND ${old.email!==email||u.status!=='active'}),
    revoked AS (UPDATE portal_sessions SET revoked_at=now() WHERE user_id IN (SELECT id FROM changed) AND ${old.role!==u.role||old.email!==email||u.status!=='active'})
    INSERT INTO portal_employee_profiles(user_id,name,position,department) SELECT id,${name},${u.position||''},${u.department||''} FROM changed
    ON CONFLICT(user_id) DO UPDATE SET name=excluded.name,position=excluded.position,department=excluded.department RETURNING user_id`;
  if(!rows.length)fail('Employee changed. Reload before saving.',409);
  return {item:await subject(old.id)};
}
