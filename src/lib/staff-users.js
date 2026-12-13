import { isPortalOwner } from './portal/owner';
import { portalSql } from '@/lib/portal/database';
const dashboardPages = [
  '@staff', 'employee-profiles', 'overview', 'changelog', 'accounting', 'ai', 'appointments-calendar', 'automations', 'calendar',
  'catalog', 'communications', 'course-builder', 'customers', 'inventory', 'invoices',
  'learning', 'library', 'live-chat', 'scheduling', 'payroll', 'sales', 'sales-scripts', 'time', 'workflow',
];

export function getStaffDashboardCapabilities(user) {
  const eligible = user?.role === 'admin' && user.status === 'active';
  return {
    canUseAi: eligible,
    canReadInventory: eligible,
    canUseAccounting: eligible,
    canManageInventory: eligible,
    inventoryAccessRole: eligible ? 'manager' : 'none',
    canReadMarketing: eligible,
    canWriteLeads: eligible,
    pages: Object.fromEntries(dashboardPages.map(id => [id, {view: eligible, write: eligible}])),
  };
}

export async function listActiveStaffUsers() {
  const {rows}=await portalSql`SELECT id::text,email,email AS name,role,'active' AS status FROM portal_users WHERE is_active AND role='admin' ORDER BY email`;
  return rows;
}

export { ensurePortalTables as ensureStaffSchema } from './portal/schema';

export async function findStaffUserById(id) {
  const { rows } = await portalSql`SELECT id::text, email, email AS name, role, 'active' AS status
    FROM portal_users WHERE id::text = ${String(id)} AND is_active AND role = 'admin'`;
  return rows[0] ? {...rows[0], isOwner: isPortalOwner(rows[0])} : null;
}
