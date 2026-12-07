import { hasFullStaffAccess } from '@/lib/staff-full-access';

// Department supplies the default; explicit page permissions govern access.
export function isSalesStaff(user) {
  return user?.status === 'active' && ['admin', 'employee'].includes(user?.role) &&
    (hasFullStaffAccess(user) || String(user.department || '').trim().toLowerCase() === 'sales');
}

export function canAccessSales(user, pages = user?.pages) {
  if (user?.status !== 'active' || !['admin', 'employee'].includes(user?.role)) return false;
  if (pages) return pages.sales?.view === true;
  return isSalesStaff(user);
}

export function canManageSalesRecording(user, recording, pages = user?.pages) {
  return canAccessSales(user, pages) && (!pages || pages.sales?.write === true) && (hasFullStaffAccess(user) || String(recording.rep_id) === String(user.id));
}

export function canManageSalesScripts(user, pages = user?.pages) {
  return canAccessSales(user, pages) && pages?.sales?.write === true &&
    pages?.['sales-scripts']?.write === true;
}
