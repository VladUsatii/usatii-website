import OwnerDashboard from "@/app/admin/_components/owner-dashboard";
import {adminUser} from "@/lib/admin-staff";
export default async function Page({searchParams}) {
  const user = await adminUser();
  const params = await searchParams;
  return <OwnerDashboard adminEmail={user.email} initialNav="settings"/>;
}
