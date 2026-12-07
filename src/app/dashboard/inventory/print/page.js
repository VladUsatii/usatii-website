import {redirect} from 'next/navigation';
import {getActiveStaffSession} from '@/lib/staff-session';
import {InventoryPrintClient} from '@/components/dashboard/inventory/InventoryPrintClient';

export const metadata = {title:'Inventory Labels | USATII'};
export default async function InventoryPrintPage() {
  if (!await getActiveStaffSession()) redirect('/admin/login?next=/dashboard/inventory/print');
  return <InventoryPrintClient />;
}
