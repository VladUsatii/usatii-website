import { portalSql } from '@/lib/portal/database';
import { assertWorkFlowDomainAccess } from './domain-adapters';
export function hasWorkFlowDomainObjectProvider(type) { return type==='customer'; }
export async function listWorkFlowDomainObjects({domainType,capabilities,query='',limit=50,entityId=null}) {
  assertWorkFlowDomainAccess(domainType,capabilities,'view');
  if (!hasWorkFlowDomainObjectProvider(domainType)) throw Object.assign(new Error('This USATII data source is unavailable.'),{status:501});
  const take=Math.max(1,Math.min(250,Number(limit)||50));
  const {rows}=await portalSql`SELECT u.id::text, u.email, p.display_name AS name, u.updated_at FROM portal_users u LEFT JOIN client_profiles p ON u.id=p.user_id WHERE u.role='client' AND (${entityId}::text IS NULL OR u.id::text=${entityId}) AND concat_ws(' ',p.display_name,u.email) ILIKE ${'%'+query+'%'} ORDER BY u.id LIMIT ${take}`;
  return {objects:rows.map(r=>({type:domainType,id:r.id,label:r.name||r.email,updatedAt:r.updated_at,fields:{name:r.name||r.email,email:r.email}})),pageInfo:{hasNextPage:false,endCursor:null}};
}
export async function getWorkFlowDomainObject(input) {
  const {objects}=await listWorkFlowDomainObjects(input);
  if (!objects[0]) throw Object.assign(new Error('Customer unavailable.'),{status:404,code:'NOT_FOUND'});
  return {object:objects[0]};
}
