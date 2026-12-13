import AdminMediaManager from "@/components/admin/AdminMediaManager";
import {adminUser} from "@/lib/admin-staff";
export default async function Page({searchParams}) {
  const user = await adminUser();
  const params = await searchParams;
  return <AdminMediaManager/>;
}
