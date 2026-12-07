import { findStaffUserById, getStaffDashboardCapabilities } from './staff-users';

export async function getDashboardAcl(userId) {
  const user = await findStaffUserById(userId);
  if (!user) throw Object.assign(new Error('Administrator access required.'), { status: 403 });
  return { user, ...getStaffDashboardCapabilities(user) };
}
