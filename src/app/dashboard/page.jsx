import { getStaffDashboardCapabilities } from '@/lib/staff-users';
import { redirect } from 'next/navigation';
import { getActiveStaffSession } from '@/lib/staff-session';
import UsatiiDashboard from '@/app/dashboard/usatii-dashboard';

export const metadata = {
  title: 'USATII Dashboard',
  robots: { index: false, follow: false },
};

export default async function DashboardPage({ searchParams }) {
  const params = new URLSearchParams(await searchParams);
  const session = (await getActiveStaffSession())?.user;
  if (!session) redirect(`/admin/login?next=${encodeURIComponent(`/dashboard${params.size ? `?${params}` : ''}`)}`);

  return <UsatiiDashboard isAdmin={session.role === 'admin'} adminEmail={session.email} userId={String(session.id)} capabilities={getStaffDashboardCapabilities({...session, status:'active'})} />;
}
