import { redirect } from "next/navigation";
import { customerActor } from "@/lib/customers-route";
import { assertPageAccess } from "@/lib/dashboard-acl-guard";
import { CustomerPdfEditor } from "@/components/dashboard/CustomerPdfEditor";

export const metadata = { title: "PDF Editor | USATII" };

export default async function CustomerPdfEditorPage({ params }) {
  const actor = await customerActor();
  if (!actor) redirect("/login");
  await assertPageAccess(actor, "customers");
  const { customerId, entryId } = await params;
  return <CustomerPdfEditor customerId={customerId} entryId={entryId} />;
}
