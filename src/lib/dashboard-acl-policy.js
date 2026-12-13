import { DASHBOARD_PAGES } from "./dashboard-pages";
export { DASHBOARD_PAGES };
export const PAGE_IDS = new Set(DASHBOARD_PAGES.map(page => page.id));
const hasFullStaffAccess = user => user?.role === "admin" && user.status === "active";
export function inferPagePermissions(user) {
  const admin = hasFullStaffAccess(user);
  const pages = Object.fromEntries(DASHBOARD_PAGES.map(({id}) => [id, {view:admin, write:admin}]));
  if (user?.role === 'employee' && user.status === 'active') {
    for (const id of ['workflow','time','learning','changelog']) pages[id] = {view:true,write:true};
    if (user.courseAuthorEnabled) pages['course-builder'] = {view:true,write:true};
    if (user.inventoryAccessRole && user.inventoryAccessRole !== 'none') pages.inventory = {view:true,write:user.inventoryAccessRole !== 'viewer'};
  }
  return pages;
}
export function resolvePagePermissions(user, caps, overrides = {}) {
  const pages = inferPagePermissions(user, caps);
  if (user?.status !== 'active' || !['admin', 'employee'].includes(user?.role)) return pages;
  if (hasFullStaffAccess(user)) return pages;
  for (const { id } of DASHBOARD_PAGES) {
    if (Object.hasOwn(overrides, id)) pages[id] = { view: overrides[id].view === true, write: overrides[id].view === true && overrides[id].write === true };
  }

  if (!Object.hasOwn(overrides, 'invoices') && Object.hasOwn(overrides, 'accounting')) pages.invoices = { ...pages.accounting };
  return pages;
}
export function validatePageOverrides(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(([id, grant]) => PAGE_IDS.has(id) && grant &&
    typeof grant.view === 'boolean' && typeof grant.write === 'boolean' && (!grant.write || grant.view) &&
    Object.keys(grant).every(key => ['view', 'write'].includes(key)));
}
