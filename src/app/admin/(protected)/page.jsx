import { EmployeeDirectoryPanel } from "@/components/admin/EmployeeDirectoryPanel";
import { DirectHireForm } from "@/components/admin/DirectHireForm";
import { adminUser, directory } from "@/lib/admin-staff";
export const metadata = {title:'Employees | USATII', robots:{index:false,follow:false}};
export default async function AdminDashboard() {
  await adminUser();
  const supervisors = (await directory()).filter(u=>u.status==='active').map(({id,name})=>({value:id,label:name}));
  return <div className="space-y-6"><DirectHireForm supervisors={supervisors} canSetPageAccess /><EmployeeDirectoryPanel /></div>;
}
