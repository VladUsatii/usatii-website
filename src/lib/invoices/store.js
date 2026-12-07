import 'server-only';
import { randomUUID } from 'node:crypto';
import { getWorkFlowSql } from '@/lib/workflow-platform/db';
import { ensureWorkFlowTenant, getWorkFlowBoard } from '@/lib/workflow-platform/store';
import { listWorkFlowItemDomainRefs } from '@/lib/workflow-platform/domain-ref-store';
import { getCustomerForActor } from '@/lib/government-project-access';
import { ensureQboSchema, getLatestQboConnection, getQboRawEntity, upsertQboEntityMirror } from '@/lib/qbo/store';
import { executeQboApprovedAction, refreshAuthorizedQboConnection, qboFetchJson } from '@/lib/qbo/client';
import { DEFAULT_INVOICE_TEMPLATE, invoiceDraftSchema, invoiceTemplateSchema, buildQuickBooksInvoice } from './model';
import { playgroundContext } from '@/lib/playground/context';

export const invoiceError=(message,status=400)=>Object.assign(new Error(message),{status});
const schemaPromises=new Map(),catalogCache=new Map();
export async function ensureInvoiceSchema() {
  const key=playgroundContext()?.mode||'company';
  if(schemaPromises.has(key))return schemaPromises.get(key);
  const ready=(async()=>{
    await ensureQboSchema();const sql=getWorkFlowSql();
    await sql`CREATE TABLE IF NOT EXISTS usatii_invoice_templates (id UUID PRIMARY KEY, name TEXT NOT NULL, definition JSONB NOT NULL, source_invoice_id TEXT, revision BIGINT NOT NULL DEFAULT 1, created_by BIGINT, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
    await sql`CREATE TABLE IF NOT EXISTS usatii_invoice_drafts (id UUID PRIMARY KEY, customer_id TEXT, workflow_item_id UUID, realm_id TEXT, definition JSONB NOT NULL, status TEXT NOT NULL DEFAULT 'draft', revision BIGINT NOT NULL DEFAULT 1, approval_id BIGINT, qbo_invoice_id TEXT, error_message TEXT, created_by BIGINT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
    await sql`CREATE INDEX IF NOT EXISTS usatii_invoice_customer_idx ON usatii_invoice_drafts(customer_id,updated_at DESC)`;
    await sql`CREATE INDEX IF NOT EXISTS usatii_invoice_item_idx ON usatii_invoice_drafts(workflow_item_id,updated_at DESC)`;
    await sql`CREATE TABLE IF NOT EXISTS usatii_invoice_customer_links (source_key TEXT NOT NULL, realm_id TEXT NOT NULL, qbo_customer_id TEXT NOT NULL, updated_by BIGINT, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(source_key,realm_id))`;
    await sql`CREATE TABLE IF NOT EXISTS usatii_invoice_customer_creates (source_key TEXT NOT NULL, realm_id TEXT NOT NULL, approval_id BIGINT, display_name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'creating', qbo_customer_id TEXT, PRIMARY KEY(source_key,realm_id))`;
    await sql`INSERT INTO usatii_invoice_templates(id,name,definition,source_invoice_id) VALUES ('1dbba47a-f604-4edb-bc48-70c659af8fb2',${DEFAULT_INVOICE_TEMPLATE.name},${JSON.stringify(DEFAULT_INVOICE_TEMPLATE)}::jsonb,NULL) ON CONFLICT(id) DO NOTHING`;
  })().catch(error=>{schemaPromises.delete(key);throw error;});schemaPromises.set(key,ready);return ready;
}

async function liveInvoiceTermsAndClasses(connection){
  const key=`${playgroundContext()?.mode||'company'}:${connection.realmId}`,cached=catalogCache.get(key);
  if(cached&&cached.expires>Date.now())return cached.promise;
  const promise=(async()=>{
    const authorized=await refreshAuthorizedQboConnection();
    if(authorized.realmId!==connection.realmId)throw invoiceError('The connected QuickBooks company changed. Reload.',409);
    const results=await Promise.all(['Term','Class'].map(async type=>{
      const result=await qboFetchJson(authorized,{path:'query',params:{query:`SELECT * FROM ${type} MAXRESULTS 1000`}});
      return (result.QueryResponse?.[type]||[]).filter(record=>record.Active!==false).map(payload=>({type,id:payload.Id,payload}));
    }));return results.flat();
  })().catch(error=>{catalogCache.delete(key);throw error;});catalogCache.set(key,{expires:Date.now()+300000,promise});return promise;
}

function page(capabilities,name) { if(!capabilities.pages?.[name]?.view)throw invoiceError(`Access to ${name} is required.`,403); }
function scalar(value) { if(value===null||value===undefined)return '';if(typeof value==='object')return String(value.raw||value.normalized||value.text||value.email||value.phone||value.address||value.label||'');return String(value); }
const customerAddress=customer=>[customer.address1,customer.address2,[customer.city,customer.state,customer.postalCode].filter(Boolean).join(', ')].filter(Boolean).join('\n');
export async function resolveInvoiceSource({customerId,workflowItemId},actor,capabilities) {
  let customer=null,item=null,fields=[];
  if(workflowItemId){
    page(capabilities,'workflow');if(!/^[0-9a-f-]{36}$/i.test(workflowItemId))throw invoiceError('Invalid Work Flow row.');
    const context=await ensureWorkFlowTenant({user:actor}),sql=getWorkFlowSql();
    const [record]=await sql`SELECT board_id FROM work_flow.items WHERE id=${workflowItemId} AND organization_id=${context.organizationId} AND state='active'`;
    if(!record)throw invoiceError('Work Flow row not found.',404);
    const board=await getWorkFlowBoard({...context,boardId:record.board_id,itemId:workflowItemId,limit:1});
    item=board?.items.find(row=>row.id===workflowItemId);if(!item)throw invoiceError('Work Flow row not found.',404);
    fields=board.columns.filter(column=>!column.access?.readEffect||column.access.readEffect==='allow').map(column=>({label:column.label,value:scalar(item.values[column.id]),type:column.type})).filter(field=>field.value);
    const refs=await listWorkFlowItemDomainRefs({context,itemId:workflowItemId});
    const customerIds=[...new Set(refs.filter(ref=>ref.domainType==='customer').map(ref=>ref.entityId))];
    if(!customerId&&customerIds.length===1)customerId=customerIds[0];
  }
  if(customerId){
    page(capabilities,'customers');if(!/^\d+$/.test(customerId))throw invoiceError('Invalid customer.');
    customer=await getCustomerForActor(customerId,actor);if(!customer)throw invoiceError('Customer not found or access denied.',404);
  }
  if(!customer&&!item)throw invoiceError('Open invoicing from a customer or Work Flow row.');
  const field=pattern=>fields.find(f=>pattern.test(f.label))?.value||'';
  const billing=customer?(customer.customerSameAddress||!Object.values(customer.customerAddress||{}).some(Boolean)?customerAddress(customer):customerAddress(customer.customerAddress||{})):field(/^(address|job address|location)$/i);
  return {customerId:customer?.id||null,workflowItemId:item?.id||null,sourceKey:customer?`customer:${customer.id}`:`workflow:${item.id}`,
    name:customer?.name||field(/^(customer|client|customer name|client name)$/i)||item?.name||'',projectName:customer?.jobName||item?.name||'',
    email:customer?.email||field(/email/i),billingAddress:billing,shippingAddress:customer?customerAddress(customer):billing,
    fields,estimates:(customer?.entries||[]).filter(entry=>entry.metadata?.estimate&&entry.status!=='Archived').map(entry=>({id:entry.id,title:entry.title,items:entry.metadata?.items||entry.metadata?.lineItems||[],total:entry.metadata?.total||0})),
  };
}

const mapDraft=row=>row?{id:row.id,customerId:row.customer_id,workflowItemId:row.workflow_item_id,realmId:row.realm_id,definition:row.definition,status:row.status,revision:String(row.revision),qboInvoiceId:row.qbo_invoice_id,error:row.error_message,updatedAt:row.updated_at}:null;
export async function getInvoiceDraft(id,actor,capabilities) {
  if(!/^[0-9a-f-]{36}$/i.test(id))throw invoiceError('Invalid invoice draft.');
  await ensureInvoiceSchema();const [row]=await getWorkFlowSql()`SELECT * FROM usatii_invoice_drafts WHERE id=${id}`;
  if(!row)throw invoiceError('Invoice draft not found.',404);
  await resolveInvoiceSource({customerId:row.customer_id,workflowItemId:row.workflow_item_id},actor,capabilities);
  return mapDraft(row);
}

export async function invoiceContext(input,actor,capabilities) {
  const source=await resolveInvoiceSource(input,actor,capabilities);await ensureInvoiceSchema();
  const sql=getWorkFlowSql(),connection=await getLatestQboConnection(),realm=connection?.status==='connected'?connection.realmId:'';
  const [mapping]=realm?await sql`SELECT qbo_customer_id FROM usatii_invoice_customer_links WHERE source_key=${source.sourceKey} AND realm_id=${realm}`:[];
  source.qboCustomerId=mapping?.qbo_customer_id||'';
  const search=String(input.search??source.name).slice(0,150),pattern=`%${search}%`;
  const [templates,drafts,customers,entities,invoices]=await Promise.all([
    sql`SELECT id,name,definition,source_invoice_id AS "sourceInvoiceId",revision FROM usatii_invoice_templates ORDER BY updated_at DESC`,
    sql`SELECT * FROM usatii_invoice_drafts WHERE (${source.customerId||null}::text IS NOT NULL AND customer_id=${source.customerId||null}) OR (${source.workflowItemId||null}::uuid IS NOT NULL AND workflow_item_id=${source.workflowItemId||null}::uuid) ORDER BY updated_at DESC LIMIT 50`,
    realm?sql`SELECT qbo_id AS id,payload_json AS payload FROM qbo_raw_entities WHERE org_id='usatii' AND realm_id=${realm} AND entity_type='Customer' AND deleted=FALSE AND COALESCE(active,TRUE)=TRUE AND (display_name ILIKE ${pattern} OR payload_json->'PrimaryEmailAddr'->>'Address' ILIKE ${pattern} OR qbo_id=${source.qboCustomerId}) ORDER BY display_name LIMIT 80`:[],
    realm?sql`SELECT entity_type AS type,qbo_id AS id,payload_json AS payload FROM qbo_raw_entities WHERE org_id='usatii' AND realm_id=${realm} AND entity_type IN ('Item','Class','Term','Preferences') AND deleted=FALSE AND COALESCE(active,TRUE)=TRUE ORDER BY display_name LIMIT 1500`:[],
    realm&&source.qboCustomerId?sql`SELECT qbo_id AS id,doc_number AS number,txn_date AS date,total_amount AS total,balance,last_synced_at AS "lastSyncedAt" FROM qbo_raw_entities WHERE org_id='usatii' AND realm_id=${realm} AND entity_type='Invoice' AND deleted=FALSE AND payload_json->'CustomerRef'->>'value'=${source.qboCustomerId} ORDER BY txn_date DESC LIMIT 30`:[],
  ]);
  let connectionWarning='';
  try {
  if(realm&&(input.search!==undefined||customers.length===0)){
    const authorized=await refreshAuthorizedQboConnection({actorUserId:actor.id});
    if(authorized.realmId!==realm)throw invoiceError('The connected QuickBooks company changed. Reload.',409);
    const escaped=search.replaceAll('\\','\\\\').replaceAll("'","\\'");
    const result=await qboFetchJson(authorized,{path:'query',params:{query:`SELECT * FROM Customer WHERE DisplayName LIKE '%${escaped}%' MAXRESULTS 80`}});
    for(const payload of result.QueryResponse?.Customer||[]){if(payload.Active!==false&&!customers.some(row=>row.id===payload.Id))customers.push({id:payload.Id,payload});}
  }
  if(realm&&(!entities.some(row=>row.type==='Term')||!entities.some(row=>row.type==='Class'))){const live=await liveInvoiceTermsAndClasses(connection);for(const row of live){if(!entities.some(existing=>existing.type===row.type&&existing.id===row.id))entities.push(row);}}
  } catch (error) {
    if(error?.code!=='QBO_TOKEN_REQUEST_FAILED' && !/incorrect token type|client id|invalid.grant|invalid.client/i.test(error?.message || ''))throw error;
    connectionWarning='QuickBooks rejected its saved authorization. Reconnect the production QuickBooks company in Accounting to restore live invoice data.';
  }
  const visibleDrafts=[];
  for(const row of drafts){try{await resolveInvoiceSource({customerId:row.customer_id,workflowItemId:row.workflow_item_id},actor,capabilities);visibleDrafts.push(mapDraft(row));}catch(error){if(![403,404].includes(error.status))throw error;}}
  return {source,templates,drafts:visibleDrafts,customers:customers.map(row=>({id:row.id,name:row.payload.DisplayName,email:row.payload.PrimaryEmailAddr?.Address||'',billingAddress:Object.entries(row.payload.BillAddr||{}).filter(([key])=>/^Line\d$/.test(key)).map(([,value])=>value).join('\n')})),
    items:entities.filter(row=>row.type==='Item'&&['Service','NonInventory','Inventory'].includes(row.payload.Type)).map(row=>({id:row.id,name:row.payload.FullyQualifiedName||row.payload.Name,rate:row.payload.UnitPrice||0,description:row.payload.Description||''})),
    classes:entities.filter(row=>row.type==='Class').map(row=>({id:row.id,name:row.payload.FullyQualifiedName||row.payload.Name})),terms:entities.filter(row=>row.type==='Term').map(row=>({id:row.id,name:row.payload.Name,days:row.payload.DueDays||0})),
    invoices,connectionWarning,connected:Boolean(realm)&&!connectionWarning,realmId:realm,lastSyncedAt:connection?.lastSuccessfulSync||null,customInvoiceNumbers:Boolean(entities.find(row=>row.type==='Preferences')?.payload?.SalesFormsPrefs?.CustomTxnNumbers),
  };
}

export async function saveInvoiceDraft(input,actor,capabilities) {
  const definition=invoiceDraftSchema.parse(input.definition),source=await resolveInvoiceSource(input,actor,capabilities);
  await ensureInvoiceSchema();const sql=getWorkFlowSql(),connection=await getLatestQboConnection();
  const realm=connection?.status==='connected'?connection.realmId:null;
  if(definition.qboCustomerId){
    if(!realm)throw invoiceError('Connect QuickBooks before linking a customer.');
    let customer=await getQboRawEntity({realmId:realm,entityType:'Customer',qboId:definition.qboCustomerId});
    if(!customer){const authorized=await refreshAuthorizedQboConnection({actorUserId:actor.id});if(authorized.realmId!==realm)throw invoiceError('The connected QuickBooks company changed. Reload.',409);const result=await qboFetchJson(authorized,{path:`customer/${definition.qboCustomerId}`});if(result.Customer?.Id===definition.qboCustomerId){customer={payload:result.Customer};await upsertQboEntityMirror({realmId:realm,entityType:'Customer',payload:result.Customer,source:'invoice_customer_selection'});}}
    if(!customer||customer.payload?.Active===false)throw invoiceError('The selected QuickBooks customer is unavailable.');
  }
  const draftId=input.id||randomUUID();
  const rows=input.id?await sql`UPDATE usatii_invoice_drafts SET definition=${JSON.stringify(definition)}::jsonb,revision=revision+1,updated_at=NOW() WHERE id=${draftId} AND revision=${String(input.revision||'0')}::bigint AND status='draft' AND customer_id IS NOT DISTINCT FROM ${source.customerId} AND workflow_item_id IS NOT DISTINCT FROM ${source.workflowItemId}::uuid AND realm_id IS NOT DISTINCT FROM ${realm} RETURNING *`
    :await sql`INSERT INTO usatii_invoice_drafts(id,customer_id,workflow_item_id,realm_id,definition,created_by) VALUES (${draftId},${source.customerId},${source.workflowItemId}::uuid,${realm},${JSON.stringify(definition)}::jsonb,${actor.id}) RETURNING *`;
  if(!rows[0])throw invoiceError('This draft changed, was already submitted, or belongs to another QuickBooks company. Reload it before editing.',409);
  if(realm&&definition.qboCustomerId)await sql`INSERT INTO usatii_invoice_customer_links(source_key,realm_id,qbo_customer_id,updated_by) VALUES (${source.sourceKey},${realm},${definition.qboCustomerId},${actor.id}) ON CONFLICT(source_key,realm_id) DO UPDATE SET qbo_customer_id=EXCLUDED.qbo_customer_id,updated_by=EXCLUDED.updated_by,updated_at=NOW()`;
  return mapDraft(rows[0]);
}

export async function saveInvoiceTemplate(input,actor) {
  const definition=invoiceTemplateSchema.parse(input.definition);await ensureInvoiceSchema();const sql=getWorkFlowSql();
  const rows=input.id?await sql`UPDATE usatii_invoice_templates SET name=${definition.name},definition=${JSON.stringify(definition)}::jsonb,revision=revision+1,updated_at=NOW() WHERE id=${input.id}::uuid AND revision=${String(input.revision||'0')}::bigint RETURNING *`
    :await sql`INSERT INTO usatii_invoice_templates(id,name,definition,created_by) VALUES (${randomUUID()},${definition.name},${JSON.stringify(definition)}::jsonb,${actor.id}) RETURNING *`;
  if(!rows[0])throw invoiceError('This template changed. Reload before saving.',409);
  return {id:rows[0].id,name:rows[0].name,definition:rows[0].definition,revision:String(rows[0].revision)};
}

export async function createInvoiceCustomer(input,actor,capabilities,{expectedRealmId=null}={}) {
  const source=await resolveInvoiceSource(input,actor,capabilities),definition=invoiceDraftSchema.parse(input.definition);
  if(!definition.billToName||!definition.billingAddress)throw invoiceError('Enter a billing name and address before creating a QuickBooks customer.');
  await ensureInvoiceSchema();const connection=await refreshAuthorizedQboConnection({actorUserId:actor.id}),sql=getWorkFlowSql();
  if(expectedRealmId&&connection.realmId!==expectedRealmId)throw invoiceError('The connected QuickBooks company changed. Review the customer again.',409);
  const [linked]=await sql`SELECT qbo_customer_id FROM usatii_invoice_customer_links WHERE source_key=${source.sourceKey} AND realm_id=${connection.realmId}`;
  if(linked){const record=await getQboRawEntity({realmId:connection.realmId,entityType:'Customer',qboId:linked.qbo_customer_id});if(record?.payload?.Active!==false&&record)return {id:linked.qbo_customer_id,name:record.payload.DisplayName};}
  const displayName=(definition.projectName||definition.billToName).slice(0,100),marker=`USATII source: ${source.sourceKey}`;
  const [existing]=await sql`SELECT * FROM usatii_invoice_customer_creates WHERE source_key=${source.sourceKey} AND realm_id=${connection.realmId}`;
  let qboId=existing?.qbo_customer_id;
  const address=value=>Object.fromEntries(value.split('\n').filter(Boolean).slice(0,5).map((value,i)=>[`Line${i+1}`,value]));
  if(existing&&!qboId){
    const escaped=existing.display_name.replaceAll('\\','\\\\').replaceAll("'","\\'");
    const result=await qboFetchJson(connection,{path:'query',params:{query:`SELECT * FROM Customer WHERE DisplayName = '${escaped}' MAXRESULTS 10`}});
    const matches=(result.QueryResponse?.Customer||[]).filter(customer=>String(customer.Notes||'').includes(marker));
    if(matches.length!==1)throw invoiceError('An earlier customer creation needs review. Search QuickBooks for the project name and link its record; another customer will not be created.',409);
    qboId=matches[0].Id;await upsertQboEntityMirror({realmId:connection.realmId,entityType:'Customer',payload:matches[0],source:'invoice_customer_reconciliation'});
  }else if(!existing){
    const proposed={DisplayName:displayName,BillAddr:address(definition.billingAddress),ShipAddr:address(definition.shippingAddress),Notes:marker,...(definition.email?{PrimaryEmailAddr:{Address:definition.email}}:{})};
    // Transactional reservation makes repeated clicks and ambiguous network
    // outcomes reconcile the same customer instead of creating another one.
    const [claim]=await sql`INSERT INTO usatii_invoice_customer_creates(source_key,realm_id,display_name,approval_id) VALUES (${source.sourceKey},${connection.realmId},${displayName},0) ON CONFLICT DO NOTHING RETURNING *`;
    if(!claim)throw invoiceError('Customer creation is already in progress. Search or check the existing result.',409);
    try{const [approval]=await sql`INSERT INTO qbo_approval_actions(org_id,realm_id,entity_type,action_type,risk_level,summary,requested_by_user_id,reviewed_by_user_id,status,reviewed_at,request_payload_json) VALUES ('usatii',${connection.realmId},'Customer','create','normal',${`Create invoice customer ${displayName}`},${actor.id},${actor.id},'approved',NOW(),${JSON.stringify({proposed,sourceKey:source.sourceKey})}::jsonb) RETURNING id`;
      await sql`UPDATE usatii_invoice_customer_creates SET approval_id=${approval.id} WHERE source_key=${source.sourceKey} AND realm_id=${connection.realmId}`;
      const result=await executeQboApprovedAction({approvalId:String(approval.id),actorUserId:actor.id});qboId=result.createdEntity?.Id;if(!qboId)throw new Error('Missing customer confirmation');}
    catch{await sql`UPDATE usatii_invoice_customer_creates SET status='needs_review' WHERE source_key=${source.sourceKey} AND realm_id=${connection.realmId}`;throw invoiceError('Customer creation could not be confirmed. Check the existing result before proceeding.',409);}
  }
  await sql.transaction([
    sql`UPDATE usatii_invoice_customer_creates SET status='created',qbo_customer_id=${String(qboId)} WHERE source_key=${source.sourceKey} AND realm_id=${connection.realmId}`,
    sql`INSERT INTO usatii_invoice_customer_links(source_key,realm_id,qbo_customer_id,updated_by) VALUES (${source.sourceKey},${connection.realmId},${String(qboId)},${actor.id}) ON CONFLICT(source_key,realm_id) DO UPDATE SET qbo_customer_id=EXCLUDED.qbo_customer_id,updated_by=EXCLUDED.updated_by,updated_at=NOW()`,
  ]);
  return {id:String(qboId),name:existing?.display_name||displayName};
}

export async function postInvoiceDraft(id,revision,actor,capabilities) {
  const draft=await getInvoiceDraft(id,actor,capabilities);
  if(draft.status==='posted')return draft;
  if(draft.status!=='draft')throw invoiceError('This invoice was already submitted. Check its result before creating another.',409);
  const connection=await getLatestQboConnection();
  if(!connection||connection.status!=='connected'||draft.realmId!==connection.realmId)throw invoiceError('Reconnect the original QuickBooks company before creating this invoice.',409);
  let proposed;try{proposed=buildQuickBooksInvoice(draft.definition);}catch(error){throw invoiceError(error.message);}
  proposed.PrivateNote=[proposed.PrivateNote,`Rebuildit draft: ${draft.id}`].filter(Boolean).join('\n');
  if(proposed.PrivateNote.length>4000)throw invoiceError('The project name and internal note must fit within 3,900 characters.');
  const preferences=await getQboRawEntity({realmId:connection.realmId,entityType:'Preferences',qboId:'1'});
  if(preferences?.payload?.SalesFormsPrefs?.CustomTxnNumbers===false&&proposed.DocNumber)throw invoiceError('QuickBooks assigns numbers for this company. Leave the invoice number blank.');
  if(preferences?.payload?.SalesFormsPrefs?.CustomTxnNumbers&&!proposed.DocNumber)proposed.DocNumber=`RI-${draft.id.replaceAll('-','').slice(0,12)}`;
  proposed.CurrencyRef={value:'USD'};
  if(draft.definition.lines.some(line=>line.taxCode==='TAX')){const company=await getQboRawEntity({realmId:connection.realmId,entityType:'CompanyInfo',qboId:'1'});if(company?.payload?.CompanyAddr)proposed.ShipFromAddr=Object.fromEntries(Object.entries(company.payload.CompanyAddr).filter(([key])=>key!=='Id'));}
  if(draft.definition.template.footer)proposed.CustomerMemo={value:[draft.definition.memo,draft.definition.template.footer].filter(Boolean).join('\n').slice(0,4000)};
  // Verify active foreign references server-side; never trust arbitrary browser IDs.
  const refs=[['Customer',draft.definition.qboCustomerId],...draft.definition.lines.flatMap(line=>[['Item',line.itemId],...(line.classId?[['Class',line.classId]]:[])]),...(draft.definition.termId?[['Term',draft.definition.termId]]:[])];
  for(const [type,ref] of [...new Map(refs.map(pair=>[pair.join(':'),pair])).values()]){
    let record=await getQboRawEntity({realmId:connection.realmId,entityType:type,qboId:ref});
    if(!record){const authorized=await refreshAuthorizedQboConnection({actorUserId:actor.id});if(authorized.realmId!==connection.realmId)throw invoiceError('The connected QuickBooks company changed. Reload.',409);const live=await qboFetchJson(authorized,{path:`${type.toLowerCase()}/${ref}`});if(live[type]?.Id===ref)record={payload:live[type]};}
    if(!record||record.payload?.Active===false)throw invoiceError(`The selected QuickBooks ${type.toLowerCase()} is unavailable.`);
    if(type==='Customer'&&record.payload?.CurrencyRef?.value&&record.payload.CurrencyRef.value!=='USD')throw invoiceError('This builder currently supports USD customers.');
  }
  const sql=getWorkFlowSql();
  // One atomic claim + approval ledger entry. Retries and double clicks cannot
  // reserve another financial create, including after a provider timeout.
  const [claimed]=await sql`WITH candidate AS (SELECT id FROM usatii_invoice_drafts WHERE id=${id} AND revision=${String(revision)}::bigint AND status='draft' FOR UPDATE), action AS (INSERT INTO qbo_approval_actions(org_id,realm_id,entity_type,action_type,risk_level,summary,requested_by_user_id,reviewed_by_user_id,status,reviewed_at,request_payload_json) SELECT 'usatii',${connection.realmId},'Invoice','create','normal',${`Create invoice for ${draft.definition.projectName}`},${actor.id},${actor.id},'approved',NOW(),${JSON.stringify({proposed,draftId:id})}::jsonb FROM candidate RETURNING id) UPDATE usatii_invoice_drafts SET status='creating',approval_id=action.id,revision=revision+1,updated_at=NOW() FROM action WHERE usatii_invoice_drafts.id=${id} RETURNING usatii_invoice_drafts.*`;
  if(!claimed)throw invoiceError('This draft changed or was already submitted. Reload its status.',409);
  try{
    const result=await executeQboApprovedAction({approvalId:String(claimed.approval_id),actorUserId:actor.id});
    const qboId=result.createdEntity?.Id||result.action?.resultPayload?.qboId;
    if(!qboId)throw new Error('QuickBooks did not confirm the invoice ID.');
    const [posted]=await sql`UPDATE usatii_invoice_drafts SET status='posted',qbo_invoice_id=${String(qboId)},error_message=NULL,revision=revision+1,updated_at=NOW() WHERE id=${id} RETURNING *`;
    return mapDraft(posted);
  }catch(error){
    if(error.status===400&&error.quickBooksPayload?.Fault?.type==='ValidationFault'){
      const message=String(error.message||'QuickBooks rejected the invoice.').slice(0,500);
      await sql`UPDATE usatii_invoice_drafts SET status='draft',error_message=${message},revision=revision+1,updated_at=NOW() WHERE id=${id}`;
      throw invoiceError(`QuickBooks rejected this invoice without creating it: ${message}`,400);
    }
    await sql`UPDATE usatii_invoice_drafts SET status='needs_review',error_message='QuickBooks creation could not be confirmed. Check QuickBooks before creating another invoice.',revision=revision+1,updated_at=NOW() WHERE id=${id}`;
    console.error('Invoice creation needs reconciliation',{draftId:id,code:error?.code});
    throw invoiceError('Creation could not be confirmed. Use Check QuickBooks to reconcile this draft; do not create a duplicate.',409);
  }
}

export async function reconcileInvoiceDraft(id,actor,capabilities) {
  const draft=await getInvoiceDraft(id,actor,capabilities);if(draft.status==='posted')return draft;
  if(!['creating','needs_review'].includes(draft.status))throw invoiceError('This draft has not been submitted.');
  const connection=await refreshAuthorizedQboConnection({actorUserId:actor.id});
  if(connection.realmId!==draft.realmId)throw invoiceError('Reconnect the original QuickBooks company.',409);
  const payload=await qboFetchJson(connection,{path:'query',params:{query:`SELECT * FROM Invoice WHERE CustomerRef = '${draft.definition.qboCustomerId}' ORDERBY MetaData.CreateTime DESC MAXRESULTS 100`}});
  const matches=(payload.QueryResponse?.Invoice||[]).filter(record=>String(record.PrivateNote||'').split('\n').includes(`Rebuildit draft: ${id}`));
  if(matches.length!==1)throw invoiceError('No single matching invoice was confirmed. Review this draft in QuickBooks before proceeding.',409);
  const record=matches[0];await upsertQboEntityMirror({realmId:connection.realmId,entityType:'Invoice',payload:record,source:'invoice_reconciliation'});
  const [row]=await getWorkFlowSql()`UPDATE usatii_invoice_drafts SET status='posted',qbo_invoice_id=${record.Id},error_message=NULL,revision=revision+1,updated_at=NOW() WHERE id=${id} RETURNING *`;
  return mapDraft(row);
}
