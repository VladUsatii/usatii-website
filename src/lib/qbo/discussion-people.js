import {listActiveStaffUsers, getStaffDashboardCapabilities} from '@/lib/staff-users';

export async function accountingMentionCandidates() {
  const users = await listActiveStaffUsers();
  return users.filter(user => getStaffDashboardCapabilities(user).pages.accounting.view)
    .map(user => ({id:user.id, displayName:user.name || user.email}));
}
