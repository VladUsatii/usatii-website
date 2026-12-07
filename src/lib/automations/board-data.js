import 'server-only';
import {normalizeWorkFlowValue} from '@/lib/workflow-platform/field-registry';
import {problem,readPath} from './definition';
import {queryMondayConnection} from './monday-connection';
import {normalizePhoneToE164} from '@/lib/communications/normalizePhone';
import {parsePhoneNumberFromString} from 'libphonenumber-js';
import {parseAutomationDate,formatAutomationDate} from './transforms';
import {validateBoardConfig} from './board-config';
const readOnlyMonday=new Set(['name','file','doc','direct_doc','integration','button','progress','formula','mirror','auto_number','creation_log','last_updated','item_id','subtasks','board_relation','dependency']);
function authorize(acl,provider,write=false){if(!['workflow','monday'].includes(provider))throw problem('Choose Work or Monday.');if(!acl?.pages?.workflow?.[write||provider==='monday'?'write':'view'])throw problem('Work access is required for this board connection.',403);}
async function workContext(acl){const store=await import('@/lib/workflow-platform/store');return {store,context:await store.ensureWorkFlowTenant({user:acl.user})};}
function checkColumns(board,ids,write=false){const columns=new Map(board.columns.map(column=>[column.id,column]));for(const id of ids){const column=columns.get(id);if(!column||write&&column.readOnly)throw problem('A selected field is unavailable on this board.',403);}}
function project(item,columnIds,includeName=true){return {id:String(item.id),...(includeName?{name:item.name}:{}),values:Object.fromEntries(columnIds.filter(id=>Object.hasOwn(item.values || {},id)).map(id=>[id,item.values[id]]))};}
function mondayItem(item,columns=[]){return {id:String(item.id),name:item.name,groupId:item.group?.id,values:Object.fromEntries((item.column_values || []).map(column=>{let value=column.text;try{if(column.value!==null&&column.value!==undefined)value=JSON.parse(column.value);}catch{}const type=column.type || columns.find(entry=>entry.id===column.id)?.type;if(type==='checkbox'&&value&&typeof value==='object')value=value.checked===true||value.checked==='true';else if(['status','dropdown'].includes(type)&&column.text)value=type==='dropdown'?column.text.split(',').map(value=>value.trim()):column.text;else if(type==='long_text'&&value&&typeof value==='object')value=value.text;else if(type==='email'&&value&&typeof value==='object')value=value.email;else if(type==='phone'&&value&&typeof value==='object')value=value.phone;return [column.id,value];}))};}
export async function boardSchema(acl,provider,boardId,config={}){
 authorize(acl,provider);
 if(provider==='workflow'){const {store,context}=await workContext(acl);await store.assertWorkFlowBoardPermission({...context,boardId,permission:'item.read'});const data=await store.getWorkFlowBoard({...context,boardId,includeItems:false});return {id:data.board.id,name:data.board.name,groups:data.groups,columns:data.columns.filter(column=>column.type!=='name'&&!['deny','redact'].includes(column.access?.readEffect)).map(({id,label,type,readOnly,settings})=>({id,label,type,readOnly,settings}))};}
 const {requireMondayId}=await import('@/lib/ai/mondayOperations');requireMondayId(boardId,'board');let data;if(config.connectionId){const result=await queryMondayConnection(acl,config,'query ($ids:[ID!]) {boards(ids:$ids){id name groups{id title} columns{id title type settings_str}}}',{ids:[boardId]});data=result.boards?.[0];if(!data)throw problem('This board is unavailable for the selected account.',404);data={...data,groups:data.groups.map(group=>({...group,state:'active'})),columns:data.columns.map(column=>({...column,settings:JSON.parse(column.settings_str || '{}')}))};}else{const {fetchMondayBoardSchemaForWorkFlow}=await import('@/lib/monday-inventory');data=await fetchMondayBoardSchemaForWorkFlow({boardId});}return {id:data.id,name:data.name,groups:data.groups.map(group=>({...group,name:group.title})),columns:data.columns.filter(column=>column.type!=='name').map(column=>({id:column.id,label:column.title,type:column.type,readOnly:readOnlyMonday.has(column.type),settings:column.settings}))};
}
export async function browseBoardData(acl,{task,provider,boardId,cursor='',columnIds=[],itemIds=[],includeName=true,connectionId}={}) {
 authorize(acl,provider);
 if(task==='boards'){
  if(provider==='workflow'){const {store,context}=await workContext(acl);const result=await store.listWorkFlowBoards({...context,cursor,limit:50});return {boards:result.boards.map(({id,name})=>({id,name})),cursor:result.pageInfo.endCursor};}
  const page=Number(cursor || 1);if(!Number.isInteger(page)||page<1)throw problem('Choose a valid board page.');const {executeMondayQuery}=await import('@/lib/monday-inventory');const data=await (connectionId?((query,variables)=>queryMondayConnection(acl,{connectionId},query,variables)):executeMondayQuery)('query AutomationBoards($page:Int!){boards(page:$page,limit:50){id name state}}',{page});const boards=(data.boards || []).filter(board=>board.state==='active');return {boards:boards.map(({id,name})=>({id:String(id),name})),cursor:data.boards?.length===50?String(page+1):null};
 }
 const board=await boardSchema(acl,provider,boardId,{connectionId});if(task==='schema')return board;checkColumns(board,columnIds);
 if(task==='selection')return importBoardData(acl,{action:'board_import',provider,boardId,itemIds,columnIds,includeName,connectionId},board);
 if(task!=='items')throw problem('Choose a supported board operation.');
 return readBoardPage(acl,{provider,boardId,cursor,columnIds,connectionId},board);
}
async function readBoardPage(acl,{provider,boardId,cursor='',columnIds=[],connectionId},board){
 if(provider==='workflow'){const offset=Number(cursor || 0);if(!Number.isSafeInteger(offset)||offset<0)throw problem('Choose a valid item page.');const {store,context}=await workContext(acl),{hydrateWorkFlowBoardDomainProjections}=await import('@/lib/workflow-platform/domain-projection');const data=await store.getWorkFlowBoard({...context,boardId,limit:50,offset}),hydrated=await hydrateWorkFlowBoardDomainProjections({context,boardData:data,user:acl.user,capabilities:{pages:acl.pages}});return {items:hydrated.items.map(item=>project(item,columnIds)),cursor:data.hasMoreItems?String(data.nextOffset):null};}
 const query=(query,variables)=>queryMondayConnection(acl,{connectionId},query,variables);if(cursor.length>4000)throw problem('Invalid item page.');const fields='id name board{id} group{id} column_values{id text value}';const data=cursor?await query(`query AutomationItemsNext($cursor:String!){next_items_page(cursor:$cursor,limit:50){cursor items{${fields}}}}`,{cursor}):await query(`query AutomationItems($boards:[ID!]){boards(ids:$boards){items_page(limit:50){cursor items{${fields}}}}}`,{boards:[board.id]});const page=cursor?data.next_items_page:data.boards?.[0]?.items_page;if(!Array.isArray(page?.items)||page.items.some(item=>String(item.board?.id)!==board.id))throw problem('The item page does not belong to this board.');return {items:page.items.map(item=>project(mondayItem(item,board.columns),columnIds)),cursor:page.cursor || null};
}
// Read-only matching is shared by every board and workflow. Search narrows the
// candidates; normalized equality decides the match, never a name-only guess.
export async function findBoardData(acl,config,{checkpoint={},incremental=false}={}) {
 validateBoardConfig(config,{resolved:true});
 const board=await boardSchema(acl,config.provider,config.boardId,config);
 checkColumns(board,config.criteria.map(rule=>rule.columnId));
 const scalar=value=>value&&typeof value==='object'?(value.email ?? value.phone ?? value.text ?? ''):value;
 const normalized=(value,comparison)=>{value=scalar(value);if(value==null||value==='')return '';if(typeof value!=='string')throw problem('Choose a text value to find.');return comparison==='phone'?(normalizePhoneToE164(value) || ''):value.trim().toLowerCase();};
 const criteria=config.criteria.map(rule=>({...rule,comparison:rule.comparison || 'text',needle:normalized(rule.value,rule.comparison)})).filter(rule=>rule.needle);
 if(!criteria.length)throw problem('Supply at least one nonempty matching value.');
 if(criteria.some(rule=>!['text','long_text','phone','email'].includes(board.columns.find(column=>column.id===rule.columnId)?.type)))throw problem('Find records using a text, email, or phone field.');
 const selected=[...new Set(criteria.map(rule=>rule.columnId))];
 let position=checkpoint.position || 0,cursor=checkpoint.cursor || '',offset=checkpoint.offset || 0,pages=checkpoint.pages || 0,items=checkpoint.items || [],seenCursors=checkpoint.seenCursors || [];
 if(!Number.isSafeInteger(position)||position<0||position>=criteria.length||!Number.isSafeInteger(offset)||offset<0||typeof cursor!=='string'||cursor.length>4000)throw problem('The saved search position is invalid.');
 while(position<criteria.length) {
  if(++pages>100)throw problem('Too many matching candidates. Use a more specific field before creating a record.');
  const rule=criteria[position],search=rule.comparison==='phone'?rule.needle.replace(/\D/g,'').slice(-4):rule.needle;
  let page,nextCursor='',nextOffset=0,more=false;
  if(config.provider==='workflow') {
   const {store,context}=await workContext(acl),{hydrateWorkFlowBoardDomainProjections}=await import('@/lib/workflow-platform/domain-projection');
   const data=await store.getWorkFlowBoard({...context,boardId:board.id,search,offset,limit:100});
   if(!data)throw problem('This board is unavailable.',404);
   const hydrated=await hydrateWorkFlowBoardDomainProjections({context,boardData:data,user:acl.user,capabilities:{pages:acl.pages}});
   page=hydrated.items;more=Boolean(data.hasMoreItems);nextOffset=Number(data.nextOffset);
   if(more&&(!Number.isSafeInteger(nextOffset)||nextOffset<=offset))throw problem('The board repeated a search page.');
  } else {
   const fields='id name board{id} column_values{id text value type}';
   const data=await queryMondayConnection(acl,config,cursor?`query AutomationFindNext($cursor:String!){next_items_page(cursor:$cursor,limit:100){cursor items{${fields}}}}`:`query AutomationFind($boards:[ID!],$column:String!,$value:CompareValue!){boards(ids:$boards){items_page(limit:100,query_params:{rules:[{column_id:$column,operator:contains_text,compare_value:$value}]}){cursor items{${fields}}}}}`,cursor?{cursor}:{boards:[board.id],column:rule.columnId,value:[search]});
   const result=cursor?data.next_items_page:data.boards?.[0]?.items_page;
   if(!Array.isArray(result?.items)||result.items.some(item=>String(item.board?.id)!==String(board.id)))throw problem('The search response does not belong to this board.');
   page=result.items.map(item=>mondayItem(item,board.columns));nextCursor=result.cursor || '';more=Boolean(nextCursor);
   if(more&&seenCursors.includes(nextCursor))throw problem('The board repeated a search page.');
  }
  for(const item of page) {
   const tests=criteria.map(entry=>{const found=normalized(item.values?.[entry.columnId],entry.comparison);return Boolean(found)&&found===entry.needle;});
   if((config.matchMode==='all'?tests.every(Boolean):tests.some(Boolean))&&!items.some(entry=>entry.id===String(item.id)))items.push(project(item,selected));
  }
  if(items.length>1000)throw problem('Too many exact matches. Review existing records before creating another.');
  if(more){cursor=nextCursor;offset=nextOffset;if(nextCursor)seenCursors.push(nextCursor);}else{position++;cursor='';offset=0;seenCursors=[];}
  if(position<criteria.length&&incremental)return {__automationWait:true,seconds:0,checkpoint:{position,cursor,offset,pages,items,seenCursors},progress:{operation:'find',processed:pages*100}};
 }
 return {board:{id:board.id,name:board.name,provider:config.provider},items,count:items.length,found:items.length>0};
}

async function selectedBoardItems(acl,config,ids,board){
 const items=[];
 if(config.provider==='workflow'){
  const {store,context}=await workContext(acl),{hydrateWorkFlowBoardDomainProjections}=await import('@/lib/workflow-platform/domain-projection');
  for(const id of ids){const data=await store.getWorkFlowBoard({...context,boardId:config.boardId,itemId:id,limit:1});if(!data)throw problem('A selected item is no longer available.',404);const hydrated=await hydrateWorkFlowBoardDomainProjections({context,boardData:data,user:acl.user,capabilities:{pages:acl.pages}});const item=hydrated.items.find(item=>String(item.id)===id);if(!item)throw problem('A selected item is no longer available.',404);items.push(project(item,config.columnIds,config.includeName!==false));}
 }else{
  const {requireMondayId}=await import('@/lib/ai/mondayOperations');ids.forEach(id=>requireMondayId(id,'item'));
  const data=await queryMondayConnection(acl,config,'query AutomationSelectedItems($ids:[ID!]){items(ids:$ids){id name board{id} column_values{id text value}}}',{ids});
  for(const id of ids){const item=data.items?.find(item=>String(item.id)===id&&String(item.board?.id)===board.id);if(!item)throw problem('A selected Monday item is no longer on this board.',404);items.push(project(mondayItem(item,board.columns),config.columnIds,config.includeName!==false));}
 }
 return items;
}
async function importBoardPage(acl,config,board,checkpoint={}){
 if(config.selectionMode==='all'){
  const data=await readBoardPage(acl,{provider:config.provider,connectionId:config.connectionId,boardId:config.boardId,cursor:checkpoint.cursor || '',columnIds:config.columnIds},board),excluded=new Set(config.excludedItemIds || []);
  return {items:data.items.filter(item=>!excluded.has(item.id)).map(item=>project(item,config.columnIds,config.includeName!==false)),next:data.cursor?{cursor:data.cursor}:null};
 }
 const ids=[...new Set(config.itemIds)],offset=checkpoint.offset || 0;if(!Number.isSafeInteger(offset)||offset<0)throw problem('Choose a valid preview page.');const batch=ids.slice(offset,offset+50);
 return {items:await selectedBoardItems(acl,config,batch,board),next:offset+batch.length<ids.length?{offset:offset+batch.length}:null};
}
export async function previewBoardData(acl,config,checkpoint={}){
 validateBoardConfig(config);const board=await boardSchema(acl,config.provider,config.boardId,config);checkColumns(board,config.columnIds);
 const page=await importBoardPage(acl,config,board,checkpoint);return {board:{id:board.id,name:board.name,provider:config.provider},items:page.items,next:page.next};
}
export async function importBoardData(acl,config,knownBoard,{checkpoint={},incremental=false}={}){
 validateBoardConfig(config);authorize(acl,config.provider);const board=knownBoard || await boardSchema(acl,config.provider,config.boardId,config);checkColumns(board,config.columnIds);
 let position=checkpoint.position || {},items=checkpoint.items || [],seen=new Set(items.map(item=>item.id)),cursors=new Set(checkpoint.cursors || []);
 do{
  const page=await importBoardPage(acl,config,board,position);items=[...items,...page.items.filter(item=>{if(seen.has(item.id))return false;seen.add(item.id);return true;})];
  if(!page.next)return {board:{id:board.id,name:board.name,provider:config.provider},items};
  const key=JSON.stringify(page.next);if(cursors.has(key))throw problem('The board repeated an item page. Retry the import.');cursors.add(key);position=page.next;
  if(incremental)return {__automationWait:true,seconds:0,checkpoint:{position,items,cursors:[...cursors]},progress:{operation:'import',processed:items.length}};
 }while(true);
}

function mondayValue(column,value){
 if(value===null||typeof value==='object')return value;
 if(['text','numbers'].includes(column.type))return String(value);
 if(column.type==='long_text')return {text:String(value)};
 if(column.type==='status')return {label:String(value)};
 if(column.type==='dropdown')return {labels:[String(value)]};
 if(column.type==='checkbox'){if(![true,false,'true','false'].includes(value))throw problem(`Map true or false for ${column.label}.`);return {checked:value===true||value==='true'?'true':'false'};}
 if(column.type==='date')return {date:formatAutomationDate(parseAutomationDate(/^\d{4}-\d{2}-\d{2}$/.test(String(value))?String(value)+'T00:00:00Z':value),{outputFormat:'yyyy-MM-dd'})};
 if(column.type==='email')return {email:String(value),text:String(value)};
 if(column.type==='phone'){const phone=normalizePhoneToE164(value);if(!phone)throw problem(`Choose a valid phone number for ${column.label}.`);const country=parsePhoneNumberFromString(phone)?.country;return {phone,...(country?{countryShortName:country}:{})};}
 throw problem(`Map a structured value for ${column.label}.`);
}
function workFlowValue(column,value){
 if(column.type==='date'&&value&&typeof value==='object')value=value.date;
 if(['status','multi_select'].includes(column.type)&&column.settings?.options?.length){const option=value=>{const found=column.settings.options.find(option=>String(option.id)===String(value)||option.label===value);if(!found)throw problem(`The value for ${column.label} does not match a destination option.`);return found.id;};value=Array.isArray(value)?value.map(option):option(value);}
 try{return normalizeWorkFlowValue(column.type,value,column.settings || {});}catch{throw problem(`The source value does not match the destination field ${column.label}.`);}
}
export async function exportBoardData(config,context){
 if(context.run?.definition?.trigger?.leadProvider && config.provider==='monday')throw problem('Provider leads must be exported to Work.');
 validateBoardConfig(config,{resolved:true});authorize(context.acl,config.provider,true);const board=await boardSchema(context.acl,config.provider,config.boardId,config);checkColumns(board,Object.keys(config.inputMode==='single'?config.fieldValues:config.mappings),true);
 if(config.groupMode==='name'){const group=board.groups.find(group=>group.state==='active'&&String(group.name || group.title).trim().toLowerCase()===String(config.groupName).trim().toLowerCase());if(!group)throw problem('No destination group matches the selected name.');config={...config,groupId:group.id};}
 if(config.mode==='create'&&!board.groups.some(group=>group.id===config.groupId&&group.state==='active'))throw problem('Choose an active destination group.');
 // Resolve and validate every selected value before the first write.
 const rows=context.checkpoint?.rows || (config.inputMode==='single'?[{}]:config.items).map(item=>{const values={};for(const [columnId,path]of Object.entries(config.inputMode==='single'?config.fieldValues:config.mappings)){const value=config.inputMode==='single'?path:readPath(item,path);if(config.omitEmptyFields===true&&[undefined,null,''].includes(value))continue;if(value===undefined)throw problem(`The source field ${path} is missing. No fields were exported.`);values[columnId]=config.provider==='monday'?mondayValue(board.columns.find(column=>column.id===columnId),value):workFlowValue(board.columns.find(column=>column.id===columnId),value);}const name=config.inputMode==='single'?config.itemName:config.nameField?readPath(item,config.nameField):undefined,itemId=config.mode==='update'?(config.targetMode==='selected'?config.targetItemId:readPath(item,config.itemIdField)):undefined;if(config.mode==='create'&&(typeof name!=='string'||!name.trim()))throw problem('Every exported item needs a name.');if(config.mode==='update'&&(itemId==null||!String(itemId)))throw problem('Every update needs a destination item ID.');return {name,itemId:itemId==null?undefined:String(itemId),values};});
 const {runNativeAction}=await import('./native-journal'),results=[...(context.checkpoint?.items || [])],start=context.checkpoint?.index || 0,end=context.incremental?Math.min(rows.length,start+5):rows.length;
 for(let index=start;index<end;index++)results.push(await runNativeAction({...config,action:'board_export_item',row:rows[index],items:undefined},{...context,operationId:`${context.operationId}:board:${index}`}));
 if(end<rows.length)return {__automationWait:true,seconds:0,checkpoint:{index:end,items:results,rows},progress:{operation:'export',processed:end,total:rows.length}};
 return {board:{id:board.id,name:board.name,provider:config.provider},items:results.map(result=>result.item),count:results.length};
}
export async function exportBoardItem(config,{acl,run,operationId}){
 authorize(acl,config.provider,true);const {row}=config;
 if(config.provider==='workflow'){
  const {store,context}=await workContext(acl),idempotencyKey=`automation:${run.id}:${operationId}`;
  if(config.mode==='create')return store.createWorkFlowItem({context,boardId:config.boardId,input:{name:row.name,groupId:config.groupId,values:row.values},idempotencyKey,domainActor:acl.user});
  const data=await store.getWorkFlowBoard({...context,boardId:config.boardId,itemId:row.itemId,limit:1}),current=data.items.find(item=>String(item.id)===row.itemId);if(!current)throw problem('The destination item is not on this board.',404);
  return store.updateWorkFlowItem({context,boardId:config.boardId,itemId:row.itemId,input:{...(row.name!==undefined?{name:row.name}:{}),values:row.values},expectedRevision:current.revision,idempotencyKey,domainActor:acl.user});
 }
 if(config.connectionId){
  if(config.mode==='create'){const data=await queryMondayConnection(acl,config,'mutation ($boardId:ID!,$groupId:String!,$name:String!,$values:JSON!){create_item(board_id:$boardId,group_id:$groupId,item_name:$name,column_values:$values,create_labels_if_missing:false){id name url}}',{boardId:config.boardId,groupId:config.groupId,name:row.name,values:JSON.stringify(row.values)});if(!data.create_item?.id)throw Object.assign(problem('Monday did not confirm the new item.'),{uncertain:true});return {item:data.create_item};}
  const existing=await queryMondayConnection(acl,config,'query ($ids:[ID!]){items(ids:$ids){id board{id}}}',{ids:[row.itemId]});if(!existing.items?.some(item=>String(item.board.id)===config.boardId))throw problem('The destination item is not on this board.',404);
  if(row.name!==undefined)throw problem('Item-name changes are not supported for this destination.');
  const data=await queryMondayConnection(acl,config,'mutation ($boardId:ID!,$itemId:ID!,$values:JSON!){change_multiple_column_values(board_id:$boardId,item_id:$itemId,column_values:$values){id name url}}',{boardId:config.boardId,itemId:row.itemId,values:JSON.stringify(row.values)});return {item:data.change_multiple_column_values};
 }
 const monday=await import('@/lib/ai/mondayOperations'),board=await monday.validateMondayItemCreateValues({boardId:config.boardId,values:row.values});
 if(config.mode==='create'){monday.validateMondayItemCreate({board,groupId:config.groupId,name:row.name});return {item:await monday.createMondayItem({boardId:config.boardId,groupId:config.groupId,name:row.name,values:row.values})};}
 await monday.readMondayItemForWrite({boardId:config.boardId,itemId:row.itemId});
 // Monday's existing column-write API preserves the item's name and every unmapped field.
 if(row.name!==undefined)throw problem('Use a field mapping to update Monday values; item-name changes are not supported here.');
 return {item:await monday.updateMondayItemValues({boardId:config.boardId,itemId:row.itemId,values:row.values})};
}
