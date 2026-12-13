import {LearningManagementPanel} from "@/components/admin/LearningManagementPanel";
import {adminUser} from "@/lib/admin-staff";
export default async function Page({searchParams}) {
  const user = await adminUser();
  const params = await searchParams;
  return <LearningManagementPanel selectedView={["progress","assignments"].includes(params.view)?params.view:"builder"} canManageAssignments canViewReports/>;
}
