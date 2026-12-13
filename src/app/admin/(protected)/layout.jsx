import "../../dashboard/dashboard-suite.css";
export const metadata = {robots:{index:false, follow:false}};
import { DashboardTableSelection } from "@/components/dashboard/TableSelection";
import { AdminShell } from "@/components/admin/AdminShell";
import { adminUser } from "@/lib/admin-staff";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
export default async function AdminProtectedLayout({children}) {
  const user = await adminUser();
  return <AdminShell user={{...user, capabilities:getStaffDashboardCapabilities(user)}}>
    <DashboardTableSelection />{children}
  </AdminShell>;
}
