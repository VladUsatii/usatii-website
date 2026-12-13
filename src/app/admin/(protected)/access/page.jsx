import {PageAccessMatrix} from "@/components/admin/PageAccessMatrix";
import {adminUser} from "@/lib/admin-staff";
export default async function Page({searchParams}) {
  const user = await adminUser();
  const params = await searchParams;
  return <PageAccessMatrix initialUserId={params.userId || ""}/>;
}
