export function hasFullStaffAccess(user) {
  return user?.status === 'active' && user.role === 'admin';
}
