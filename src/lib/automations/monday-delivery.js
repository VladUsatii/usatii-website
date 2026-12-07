import 'server-only';
import {createHash} from 'node:crypto';
import {getLibraryFile} from '@/lib/library-store';
import {readCustomerObject} from '@/lib/customer-r2';
import {problem} from './definition';

function id(value){
  if(!/^\d+$/.test(String(value)))throw problem('Map a valid Monday or Library ID.');
  return String(value);
}

export async function deliverMondayAction(config,{acl,run,operationId}){
  const headers={Authorization:process.env.USATII_MONDAY_API_TOKEN,'API-Version':process.env.MONDAY_API_VERSION || '2026-04',
    'Idempotency-Key':createHash('sha256').update(run.id+':'+operationId).digest('hex')};
  let body,endpoint='https://api.monday.com/v2',field;
  if(config.action==='monday_thread_reply'){
    field='create_update';
    headers['Content-Type']='application/json';
    body=JSON.stringify({query:'mutation($item:ID!,$parent:ID!,$body:String!){create_update(item_id:$item,parent_id:$parent,body:$body){id}}',
      variables:{item:id(config.itemId),parent:id(config.threadId),body:String(config.message).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')}});
  }else{
    if(!acl.pages.library?.view)throw problem('Library access is required.',403);
    const file=await getLibraryFile(id(config.fileId),{actor:acl.user});
    if(!file)throw problem('The selected Library file is unavailable.',404);
    const updateId=id(config.updateId);
    const bytes=await readCustomerObject(file.storageKey);
    endpoint+='/file';
    field='add_file_to_update';
    body=new FormData();
    body.append('query','mutation($file:File!){add_file_to_update(update_id:'+updateId+',file:$file){id}}');
    body.append('variables[file]',new Blob([bytes],{type:file.mimeType}),file.name);
  }
  const response=await fetch(endpoint,{method:'POST',headers,body,signal:AbortSignal.timeout(30000)});
  const result=await response.json();
  const confirmed=result.data?.[field]?.id;
  if(!response.ok || !confirmed || result.errors?.length)throw new Error('Monday did not confirm delivery.');
  return field==='create_update'?{updateId:String(confirmed)}:{assetId:String(confirmed)};
}
