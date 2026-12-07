import 'server-only';
import {ensureWorkFlowTenant,assertWorkFlowBoardPermission,getWorkFlowBoard} from '@/lib/workflow-platform/store';
import {createWorkFlowSchemaDraft,addWorkFlowDraftColumn,publishWorkFlowSchemaDraft} from '@/lib/workflow-platform/schema-store';
import {boardSchema} from './board-data';
import {queryMondayConnection} from './monday-connection';
import {validateBoardColumns,MONDAY_COLUMN_TYPES} from './board-columns-config';
import {problem} from './definition';

// Add missing columns only. Existing definitions and row values are preserved.
export async function ensureBoardColumns(acl,config) {
  const requested=validateBoardColumns(config);
  if(!acl?.pages?.workflow?.write)throw problem('Work write access is required to configure board columns.',403);
  let context,data,columns;
  if(config.provider==='workflow') {
    context=await ensureWorkFlowTenant({user:acl.user});
    await assertWorkFlowBoardPermission({...context,boardId:config.boardId,permission:'board.configure'});
    data=await getWorkFlowBoard({...context,boardId:config.boardId,includeItems:false});
    if(!data)throw problem('This board is unavailable.',404);
    columns=data.columns;
  } else columns=(await boardSchema(acl,'monday',config.boardId,config)).columns;
  const matched=[],missing=[];
  for(const column of requested) {
    const existing=columns.find(entry=>(config.provider==='workflow'?entry.stableKey:entry.id)===column.key);
    const expected=config.provider==='monday'?MONDAY_COLUMN_TYPES[column.type]:column.type;
    if(existing) {
      if(existing.type!==expected||existing.readOnly||['deny','redact'].includes(existing.access?.readEffect))throw problem(`The existing column ${column.key} is unavailable or has a different type. Choose another key.`,409);
      matched.push({...column,id:existing.id});
    } else {
      if(columns.some(entry=>entry.label?.trim().toLowerCase()===column.label.toLowerCase()))throw problem(`A column named ${column.label} already exists with another key. Use its existing key.`,409);
      missing.push(column);
    }
  }
  if(missing.length&&config.provider==='workflow') {
    const draft=await createWorkFlowSchemaDraft({context,boardId:config.boardId,changeSummary:'Automation: ensure board columns'});
    // Never publish a draft that another editor or interrupted run owns.
    if(draft.replayed)throw problem('This board has an unpublished schema draft. Review it before adding columns through this workflow.',409);
    for(const column of missing) {
      const result=await addWorkFlowDraftColumn({context,boardId:config.boardId,schemaVersionId:draft.schemaVersion.id,input:{stableKey:column.key,label:column.label,type:column.type,required:false,readOnly:false}});
      if(result.column.stableKey!==column.key)throw problem('A column key changed while configuring this board. Review its schema draft.',409);
      matched.push({...column,id:result.column.id});
    }
    await publishWorkFlowSchemaDraft({context,schemaVersionId:draft.schemaVersion.id,expectedBoardRevision:data.board.revision});
  } else for(const column of missing) {
    const result=await queryMondayConnection(acl,config,'mutation AutomationEnsureColumn($board:ID!,$key:String!,$title:String!,$type:ColumnType!){create_column(board_id:$board,id:$key,title:$title,column_type:$type){id title type}}',{board:config.boardId,key:column.key,title:column.label,type:MONDAY_COLUMN_TYPES[column.type]});
    if(!result.create_column?.id)throw Object.assign(problem('Monday did not confirm the column. Review the board before retrying.'),{uncertain:true});
    matched.push({...column,id:result.create_column.id});
  }
  const ordered=requested.map(column=>matched.find(entry=>entry.key===column.key));
  return {boardId:config.boardId,provider:config.provider,columns:ordered,columnIds:Object.fromEntries(ordered.map(column=>[column.key,column.id])),created:missing.length};
}
