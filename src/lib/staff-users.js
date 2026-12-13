import { isPortalOwner } from './portal/owner';
import { portalSql } from '@/lib/portal/database';
import { resolvePagePermissions } from './dashboard-acl-policy';

export function getStaffDashboardCapabilities(user) {
  const pages = resolvePagePermissions(user, {}, user?.overrides);
  const active = ['admin','employee'].includes(user?.role) && user.status === 'active';
  pages['@staff'] = {view:active,write:active};
  pages.calendar = pages['appointments-calendar'];
  return {
    fullAccess:active && user.role==='admin',
    canUseAi:pages.ai.view, canReadInventory:pages.inventory.view,
    canUseAccounting:pages.accounting.view, canManageInventory:pages.inventory.write,
    inventoryAccessRole:pages.inventory.write?'manager':pages.inventory.view?'viewer':'none',
    canReadMarketing:pages.scheduling.view, canWriteLeads:pages.scheduling.write,
    canWriteLmsCourses:pages['course-builder'].write, pages,
  };
}

export async function listActiveStaffUsers() {
  const {rows}=await portalSql`SELECT id::text,email,email AS name,role,'active' AS status FROM portal_users WHERE is_active AND role IN ('admin','employee') ORDER BY email`;
  return rows;
}

export { ensurePortalTables as ensureStaffSchema } from './portal/schema';

export async function findStaffUserById(id) {
  const {rows:[row]} = await portalSql`SELECT id::text,email,role,'active' AS status,
    to_jsonb(u)->'staff_access' AS overrides, to_jsonb(u)->'staff_details' AS details
    FROM portal_users u WHERE id::text=${String(id)} AND is_active AND role IN ('admin','employee')`;
  if (!row) return null;
  const {details, ...user}=row;
  if (row.role==='employee') {
    const {rows:[profile]}=await portalSql`SELECT name,position,department FROM portal_employee_profiles WHERE user_id=${row.id}`;
    return {...user,...profile,overrides:row.overrides||{},courseAuthorEnabled:details?.courseAuthorEnabled,inventoryAccessRole:details?.inventoryAccessRole,isOwner:false};
  }
  return {...user,name:row.email,isOwner:isPortalOwner(user)};
}
