import { getCustomer } from './customers-store';
import { currentDashboardAcl } from './dashboard-acl-context';
export async function getCustomerForActor(id,actor) {
  const acl=currentDashboardAcl();
  if(!acl?.pages?.customers?.view || String(acl.user.id)!==String(actor?.id)) return null;
  return getCustomer(id);
}
