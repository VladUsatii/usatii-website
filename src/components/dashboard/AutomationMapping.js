'use client';
import {createContext,useContext,useMemo} from 'react';
import {PROVIDER_INPUT_FIELDS} from '@/lib/automations/provider-leads';
import {TRIGGER_FIELDS} from '@/lib/automations/trigger-fields';
import {mappingPredecessors,mappingLoopScopes} from '@/lib/automations/definition';
const MappingContext=createContext({provided:false,loopScopes:[],nodes:[],actions:[],sample:{},outputs:{},itemAvailable:false});
export function AutomationMappingProvider({definition,selected,actions=[],sample='{}',run,children}) {
  const value=useMemo(()=>{
    let input={};try{input=JSON.parse(sample);}catch{}
    const node=definition.nodes.find(entry=>entry.id===selected);
    return {provided:true,loopScopes:mappingLoopScopes(definition,selected),nodes:mappingPredecessors(definition,selected),optionalNodes:mappingPredecessors(definition,selected,{includeOptional:true}),actions,inputFields:definition.trigger?.leadProvider ? PROVIDER_INPUT_FIELDS : TRIGGER_FIELDS[definition.trigger?.type] || {},sample:input,outputs:run?.state?.steps || {},itemAvailable:mappingLoopScopes(definition,selected).length>0||node?.type==='loop'&&node.config?.mode==='until'};
  },[definition,selected,actions,sample,run]);
  return <MappingContext.Provider value={value}>{children}</MappingContext.Provider>;
}
function paths(value,prefix='',depth=0) {
  if(depth>3||value===null||typeof value!=='object')return [];
  const entries=Array.isArray(value)?value.length?[[0,value[0]]]:[]:Object.entries(value);
  return entries.flatMap(([key,entry])=>{const path=Array.isArray(value)?`${prefix}[${key}]`:prefix?`${prefix}.${key}`:String(key);return [path,...paths(entry,path,depth+1)];});
}
function schemaPaths(schema,prefix='',depth=0) {
  if(depth>3||!schema)return [];
  if(schema.type==='array'&&schema.items)return [`${prefix}[0]`,...schemaPaths(schema.items,`${prefix}[0]`,depth+1)];
  return Object.entries(schema.properties || {}).flatMap(([key,value])=>{const path=prefix?`${prefix}.${key}`:key;return [path,...schemaPaths(value,path,depth+1)];});
}
export function useAutomationMapping(root,nodes=[],allOutputs=false,includeOptional=false) {
  const context=useContext(MappingContext);
  const available=includeOptional?context.optionalNodes || context.nodes:context.nodes;
  const id=root.startsWith('steps.')?root.slice(6):null,node=(context.provided&&!allOutputs?available:nodes).find(entry=>entry.id===id);
  let fields=[];
  if(root==='input')fields=[...Object.keys(context.inputFields || {}),...paths(context.sample)];
  else if(root==='item')fields=['id','name','email','phone','done','value'];
  else if(node) {
    fields=paths(context.outputs[id]);
    if(node.type==='transform'&&(!node.config.operation||node.config.operation==='fields'))fields.push(...Object.keys(node.config.fields || {}));
    if(node.type==='transform'&&node.config.outputField==='output')fields.push('output');
    if(node.type==='request') {
      fields.push('data','status','requestId','cost');
      const action=context.actions.find(entry=>entry.id===node.config.actionId&&entry.version===node.config.actionVersion);
      fields.push(...schemaPaths(action?.definition.outputSchema,'data'),...paths(node.config.fixture),...paths(action?.definition.sampleOutput,'data'));
    }
    if(['ai','code'].includes(node.type)){const fanOut=node.type==='code'&&node.config.fanOut;if(fanOut)fields=paths(context.outputs[id]?.[0]);fields.push(...schemaPaths(fanOut?(node.config.outputSchema?.items || node.config.outputSchema):node.config.outputSchema),...paths(fanOut?node.config.fixture?.[0]:node.config.fixture));}
    if(node.type==='state')fields.push('value');
    if(node.type==='loop'){if(node.config.mode==='fields'&&context.loopScopes.includes(node.id))fields.push(...Object.keys(node.config.lineItemFields || {}).filter(key=>key!=='$ref'),'loop_iteration','loop_iteration_is_last','loop_total_iterations');else fields.push('count','items');}
    if(node.type==='branch'||node.type==='switch')fields.push('path');
    if(node.type==='paths')fields.push('paths');
    if(node.type==='native'&&node.config.action==='monday_thread_reply')fields.push('updateId');
    else if(node.type==='native'&&node.config.action==='monday_attach_library_file')fields.push('assetId');
    else if(node.type==='native'&&node.config.action==='monday_materials')fields.push('project','products');
    else if(node.type==='native'&&node.config.action==='vision_board_pdf')fields.push('project','fileId','url');
    else if(node.type==='native'&&node.config.action==='notify_phone')fields.push('recipient','url');
    else if(node.type==='native'){fields.push('id','name','email','phone','status','source','leads');if(node.config.action==='board_ensure_columns')fields.push('boardId','provider','created','columns','columnIds',...(node.config.columns || []).filter(column=>column.key).map(column=>`columnIds.${column.key}`));if(['board_import','board_export'].includes(node.config.action))fields.push('items','items[0].id','items[0].name',...(node.config.columnIds || []).map(id=>`items[0].values.${id}`));}
  }
  return {nodes:context.provided&&!allOutputs?available:nodes,fields:[...new Set(fields)].sort(),fieldLabels:root==='input'?context.inputFields || {}:{},itemAvailable:!allOutputs&&context.itemAvailable};
}
