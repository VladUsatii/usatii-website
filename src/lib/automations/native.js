import 'server-only';
import {runWithDashboardAcl} from '@/lib/dashboard-acl-context';
import {NATIVE_ACTIONS} from './native-actions';
import {normalizeLead,evaluateLeadMatches,leadPatch,qualifyLead,LEAD_FIELDS} from './lead-values';
import {problem} from './definition';
import {validateBoardColumns} from './board-columns-config';
const publicRecord=record=>record?Object.fromEntries(['id','status','labels',...LEAD_FIELDS].filter(key=>Object.hasOwn(record,key)).map(key=>[key,record[key]])):null;
export function executeNativeAction(config,context={}) {return runWithDashboardAcl(context.acl,()=>execute(config,context));}
async function execute(config,{acl,run,operationId,simulation=false,decision,checkpoint,incremental=false}={}) {
  const action=NATIVE_ACTIONS[config.action];if(!action)throw problem('Choose a supported USATII action.');
  if(config.action==='normalize_lead')return normalizeLead(config.lead);
  if(config.action==='evaluate_matches')return evaluateLeadMatches(normalizeLead(config.lead),config.candidates,config.matchPolicy);
  if(config.action==='qualify_lead')return qualifyLead(config.lead,config.rules);
  if(simulation&&config.action==='board_ensure_columns') {
    if(Object.hasOwn(config,'fixture'))return config.fixture;
    const columns=validateBoardColumns(config).map(column=>({...column,id:`simulated_${column.key}`}));
    return {boardId:config.boardId,provider:config.provider,columns,columnIds:Object.fromEntries(columns.map(column=>[column.key,column.id])),created:0,simulated:true};
  }
  if(simulation)return Object.hasOwn(config,'fixture')?config.fixture:(config.action==='board_find'?{items:[],count:0,found:false,simulated:true}:config.action.startsWith('board_')?{items:[],simulated:true}:(config.action.startsWith('customer_')?{id:'simulated-lead',...normalizeLead(config.lead || {}),simulated:true}:{simulated:true}));
  if(action.page&&!acl.pages[action.page]?.[action.write?'write':'view'])throw problem('This action requires access to its USATII page.',403);
  if(config.action==='google_review_bonus'){const {recordReview}=await import('@/lib/review-bonuses/store');return recordReview(config.reviewName);}
  if(config.action==='list_time_reimbursements'){const {listClaims}=await import('@/lib/reimbursements/store');return {claims:await listClaims()};}
  if(config.action==='monday_invoice_preview'){const {generateMondayInvoice}=await import('./monday-invoice');return generateMondayInvoice(config,acl,run.id);}
  if(['monday_thread_reply','monday_attach_library_file'].includes(config.action)){
    const {deliverMondayAction}=await import('./monday-delivery');
    return deliverMondayAction(config,{acl,run,operationId});
  }
  if(config.action.startsWith('social_')) {
    const {executeSocial}=await import('./social/service');
    return executeSocial(config,{actor:acl.user,decision,run,operationId});
  }
  if(config.action==='attach_bug_files'){const {attachBugFiles}=await import('./bug-reports');return attachBugFiles(config,{acl,run});}
  if(config.action==='sales_import_recording'){const {importSalesRecording}=await import('@/lib/sales/import-recording');try{return await importSalesRecording(config,{acl});}catch(error){if(error.code==='SOURCE_AUDIO_MISSING')throw Object.assign(problem(error.message,424),{safeMessage:error.message});if([400,403].includes(error.status))throw error;throw Object.assign(problem('Recording import interrupted. Retry to resume without duplicating the recording.',503),{retryable:true,safeMessage:'Recording import interrupted. Retry to resume without duplicating the recording.'});}}
  if(config.action==='board_ensure_columns'){const {ensureBoardColumns}=await import('./board-columns');return ensureBoardColumns(acl,config);}
  if(['board_import','board_export','board_export_item','board_find'].includes(config.action)){const board=await import('./board-data');if(config.action==='board_find')return board.findBoardData(acl,config,{checkpoint,incremental});if(config.action==='board_import')return board.importBoardData(acl,config,undefined,{checkpoint,incremental});if(config.action==='board_export')return board.exportBoardData(config,{acl,run,operationId,decision,checkpoint,incremental});return board.exportBoardItem(config,{acl,run,operationId});}
  if(['find_lead','get_lead','set_lead_status'].includes(config.action)) {
    const leads=await import('@/lib/app-leads-store');
    if(config.action==='find_lead')return {leads:await leads.listAppLeads({query:String(config.query || ''),limit:20})};
    if(config.action==='get_lead')return leads.getAppLead(config.leadId);
    return leads.updateAppLeadStatus(config.leadId,config.status);
  }
  if(config.action==='check_suppression') {const {isCommunicationNumberBlocked}=await import('@/lib/communications/store');return {restricted:await isCommunicationNumberBlocked(config.phone)};}
  if(config.action==='create_follow_up') {
    const {ensureWorkFlowTenant,createWorkFlowItem}=await import('@/lib/workflow-platform/store');const context=await ensureWorkFlowTenant({user:acl.user});
    const result=await createWorkFlowItem({context,boardId:config.boardId,input:{name:config.title,values:config.values || {},...(config.groupId?{groupId:config.groupId}:{})},idempotencyKey:`automation:${run.id}:${operationId}`,domainActor:acl.user});
    return {item:result.item};
  }
  const customers=await import('@/lib/customers-store'),access=await import('@/lib/government-project-access');
  const canViewGovernment=await access.canViewGovernmentProjects(acl.user);
  if(config.action==='customer_find')return {leads:(await customers.listCustomers({q:String(config.query || ''),limit:100,includeGovernmentProjects:canViewGovernment})).map(publicRecord)};
  async function get(id,write=false) {const record=await access.getCustomerForActor(id,acl.user,{write});if(!record)throw problem('This customer lead is not available.',404);return record;}
  async function create(lead) {
    const normalized=normalizeLead(lead);const record=await customers.createCustomer({...normalized,status:'Lead',jobType:normalized.jobType || 'Other',jobName:normalized.jobName || normalized.name,source:normalized.source || config.provider || 'Automation'},acl.user.id);return {...publicRecord(record),changedFields:[...Object.keys(normalized),'status']};
  }
  if(config.action==='customer_create')return create(config.lead);
  if(config.action==='customer_upsert') {
    const lead=normalizeLead(config.lead),queries=[['email',lead.email],['phone',lead.phone?.replace(/\D/g,'').slice(-10)],['name',lead.name]].filter(([,value])=>value);
    const lists=await Promise.all(queries.map(([field,value])=>customers.searchSalesCustomers({[field]:value,limit:50})));
    const candidates=[...new Map(lists.flat().filter(record=>canViewGovernment||!access.isGovernmentProject(record)).map(record=>[record.id,publicRecord(record)])).values()];
    const match=evaluateLeadMatches(lead,candidates,config.matchPolicy);
    if(match.decision==='review'&&!decision?.recordId&&!decision?.createNew)return {__automationReview:{kind:'lead_match',message:'Choose how to handle this lead.',options:match.candidates.map(record=>({id:record.id,name:record.name,address:record.address1}))}};
    if(decision?.createNew||match.decision==='create')return {...await create(lead),decision:'created'};
    const id=decision?.recordId || match.record?.id;if(decision?.recordId&&!match.candidates.some(record=>record.id===id))throw problem('Choose one of the matching records.');
    const current=await get(id,true),patch=leadPatch(current,lead,config.updatePolicy);if(!Object.keys(patch).length)return {...publicRecord(current),decision:'unchanged',changedFields:[]};const record=await customers.updateCustomer(id,patch,acl.user.id);return {...publicRecord(record),decision:'updated',changedFields:Object.keys(patch)};
  }
  const current=await get(config.recordId,Boolean(action.write));
  if(config.action==='customer_get')return publicRecord(current);
  if(['customer_update','customer_enrich'].includes(config.action)){const policy=config.action==='customer_enrich'?{policy:'fill_missing',allowEmpty:false,allowedFields:LEAD_FIELDS.filter(field=>!['assignee','source','organization'].includes(field))}:config.updatePolicy;const patch=leadPatch(current,config.lead,policy);if(!Object.keys(patch).length)return {...publicRecord(current),decision:'unchanged',changedFields:[]};return {...publicRecord(await customers.updateCustomer(current.id,patch,acl.user.id)),changedFields:Object.keys(patch)};}
  if(config.action==='customer_assign') {
    const {replaceCustomerAssignments}=await import('@/lib/customer-assignments');const ids=(Array.isArray(config.assignee)?config.assignee:[config.assignee]).map(String);const {listActiveStaffUsers}=await import('@/lib/staff-users');const staff=await listActiveStaffUsers();if(!ids.length||ids.some(id=>!staff.some(user=>String(user.id)===id)))throw problem('Choose an active staff member.');
    const assignments=await replaceCustomerAssignments({customer:current,assignedUserIds:ids,actorUserId:acl.user.id});return {...publicRecord(current),assignedUserIds:assignments.assignedUserIds};
  }
  if(config.action==='customer_opportunity')return publicRecord(await customers.updateCustomer(current.id,{status:config.status},acl.user.id));
  if(config.action==='customer_attribution')return publicRecord(await customers.updateCustomer(current.id,{source:config.source},acl.user.id));
  if(['customer_activity','customer_outcome'].includes(config.action)) {
    const note=await customers.createEntry(current.id,{type:'note',title:config.title || (config.action==='customer_outcome'?'Outcome':'Activity'),body:config.body || '',metadata:{automation:{workflowId:run.workflow_id,runId:run.id,stepId:operationId,provider:config.provider || null,providerRecordId:config.providerRecordId || null}}},acl.user.id);
    return {id:note.id,customerId:current.id};
  }
  throw problem('Choose a supported USATII action.');
}
