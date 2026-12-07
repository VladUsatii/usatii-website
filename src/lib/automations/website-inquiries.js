import 'server-only';
import {normalizeInquiryDetails,inquiryAddressFields} from '@/lib/website-inquiry-fields';
import {getWorkFlowSql} from '@/lib/workflow-platform/db';
import {getDashboardAcl} from '@/lib/dashboard-acl-store';
import {problem} from './definition';

export async function authorizeWebsiteInquiryTrigger(user) {
  const acl=await getDashboardAcl(user.id);
  if(acl.user.status!=='active'||!acl.pages.automations?.write||!acl.pages.overview?.view) {
    throw problem('An active owner with Overview and Automations access is required for website inquiries.',403);
  }
  return acl;
}

export function websiteInquiryInput(row) {
  const details=normalizeInquiryDetails(row.inquiry_details || {});
  return {
    ...details,...inquiryAddressFields(details,row.address || ''),
    inquiryId:String(row.id),name:[row.first_name,row.last_name].filter(Boolean).join(' '),
    firstName:row.first_name,lastName:row.last_name,email:row.email,phone:row.phone,
    address:row.address || '',customerType:row.customer_type || '',message:row.message,
    source:row.source,pagePath:row.page_path,formType:row.form_type,submittedAt:new Date(row.submitted_at).toISOString(),
    spamClassification:row.spam_classification,
  };
}

// The saved inquiry is the durable event source. A crash between saving the
// inquiry and queuing its run is recovered by the next scheduled worker tick.
// Unique (workflow_id,event_key) protects against concurrent scans and retries.
export async function queueWebsiteInquiries({deadline=Infinity,limit=100}={}) {
  const sql=getWorkFlowSql();
  const [schema]=await sql`SELECT to_regclass('public.quote_requests') IS NOT NULL AS available`;
  if(!schema?.available)return {queued:0};
  const workflows=await sql`SELECT w.id,w.owner_id,w.enabled_since,w.published_version
    FROM automation_workflows w JOIN automation_versions v ON v.workflow_id=w.id AND v.version=w.published_version
    WHERE w.enabled AND NOT w.archived AND v.definition->'trigger'->>'type'='website_inquiry'`;
  const {queueRun}=await import('./store');
  let queued=0;
  for(const workflow of workflows) {
    if(Date.now()>=deadline)break;
    try { await authorizeWebsiteInquiryTrigger({id:workflow.owner_id}); }
    catch(error) { if([403,404].includes(error.status))continue;throw error; }
    const inquiries=await sql`SELECT q.id,split_part(trim(q.full_name),' ',1) AS first_name,
      trim(substr(trim(q.full_name),length(split_part(trim(q.full_name),' ',1))+1)) AS last_name,q.email,q.phone,q.address,q.customer_type,q.message,
      q.source,q.origin_path AS page_path,'quote' AS form_type,q.submitted_at,NULL::text AS spam_classification FROM quote_requests q
      WHERE q.submitted_at>=${workflow.enabled_since} AND NOT EXISTS (
        SELECT 1 FROM automation_runs r WHERE r.workflow_id=${workflow.id} AND r.event_key='website-inquiry:' || q.id::text)
      ORDER BY q.submitted_at,q.id LIMIT ${Math.max(1,Math.min(100,limit))}`;
    for(const row of inquiries) {
      if(Date.now()>=deadline)break;
      const result=await queueRun(workflow.id,{id:workflow.owner_id},{mode:'live',version:workflow.published_version,
        input:websiteInquiryInput(row),eventKey:`website-inquiry:${row.id}`});
      if(!result.duplicate)queued++;
    }
  }
  return {queued};
}
