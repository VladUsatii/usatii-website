import { adminRoute, directory } from '@/lib/admin-staff';

export const GET = adminRoute(async () => {
  const items = await directory();
  const supervisors = items.filter(user => user.status === 'active')
    .map(({ id, name, email }) => ({ id, name, email }));
  return { items, supervisors };
});
