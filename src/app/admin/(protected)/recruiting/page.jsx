import ApplicationsTab from "@/app/dashboard/applications-tab";
import {adminUser} from "@/lib/admin-staff";
export default async function Page({searchParams}) {
  const user = await adminUser();
  const params = await searchParams;
  return <ApplicationsTab/>;
}
