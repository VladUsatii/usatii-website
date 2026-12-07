import {validateBoardColumns} from './board-columns-config';
import {validateBoardConfig} from './board-config';
import {validateBilling} from './billing';
import {validateWorkflowContract} from './workflow-contract';
import {validateMigration} from './migration';
import {validateAsyncJob} from './async-jobs';
import {validateCode} from './code-config';
import {validateAi} from './ai';
import {validateWait} from './wait-config';
import {NATIVE_ACTIONS} from './native-actions';
// The executable graph is independent of the editor's layout.
export const ENGINE_VERSION = '1';
export const BLOCKS = {
  trigger: { label: 'Start', group: 'Triggers' },
  transform: { label: 'Change fields', group: 'Data' },
  filter: { label: 'Only continue if', group: 'Logic' },
  branch: { label: 'If / else', group: 'Logic' },
  switch: { label: 'First matching path', group: 'Logic' },
  paths: { label: 'All matching paths', group: 'Logic' },
  loop: { label: 'Repeat for each item', group: 'Logic' },
  join: { label: 'Continue after paths', group: 'Logic' },
  delay: { label: 'Wait', group: 'Logic' },
  approval: { label: 'Ask for review', group: 'Logic' },
  state: { label: 'Saved value', group: 'Data' },
  subworkflow: { label: 'Run another workflow', group: 'Logic' },
  request: { label: 'API request', group: 'Connections' },
  native: { label: 'USATII action', group: 'USATII' },
  ai: { label: 'AI action', group: 'Data' },
  code: { label: 'Code', group: 'Data' },
  unsupported: { label: 'Needs an adapter', group: 'Imports' },
};
export function problem(message, status = 400) { return Object.assign(new Error(message), { status }); }
const unsafe = new Set(['__proto__', 'prototype', 'constructor']);
export function readPath(value, path = '') {
  const parts = String(path).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  for (const part of parts) {
    if (unsafe.has(part) || value == null || !Object.hasOwn(Object(value), part)) return undefined;
    value = value[part];
  }
  return value;
}
export function mapValue(value, context) {
  if (Array.isArray(value)) return value.map(entry => mapValue(entry, context));
  if (value && typeof value === 'object') {
    if (Object.hasOwn(value, '$ref')) {
      const found = readPath(context, value.$ref);
      return found === undefined && Object.hasOwn(value, 'default') ? value.default : found;
    }
    return Object.fromEntries(Object.entries(value).filter(([key]) => !unsafe.has(key)).map(([key, entry]) => [key, mapValue(entry, context)]));
  }
  return value;
}
export function matches(condition, context,valuesResolved=false) {
  if (!condition) return true;
  if(condition.lineItems==='zapier') {
    let count=0,negative=false;
    function resolve(value,index) {
      if(value.not){negative=true;return {not:resolve(value.not,index)};}
      for(const key of ['all','any'])if(value[key])return {[key]:value[key].map(entry=>resolve(entry,index))};
      if(['neq'].includes(value.op))negative=true;
      const left=mapValue(value.left,context),right=mapValue(value.right,context);
      for(const entry of [left,right])if(Array.isArray(entry))count=Math.max(count,entry.length);
      return {...value,lineItems:undefined,left:Array.isArray(left)?left[index]:left,right:Array.isArray(right)?right[index]:right};
    }
    const first=resolve(condition,0);if(!count)return matches(first,context,true);
    if(count>10000)throw problem('Use at most 10,000 filter line items.');
    const results=Array.from({length:count},(_,index)=>matches(resolve(condition,index),context,true));
    return negative?results.every(Boolean):results.some(Boolean);
  }
  if (condition.all) return condition.all.every(entry => matches(entry, context,valuesResolved));
  if (condition.any) return condition.any.some(entry => matches(entry, context,valuesResolved));
  if (condition.not) return !matches(condition.not, context,valuesResolved);
  const actual = valuesResolved?condition.left:mapValue(condition.left, context), expected = valuesResolved?condition.right:mapValue(condition.right, context);
  switch (condition.op || 'eq') {
    case 'eq': return Object.is(actual, expected);
    case 'neq': return !Object.is(actual, expected);
    case 'missing': return actual === undefined;
    case 'null': return actual === null;
    case 'empty': return actual === '' || (Array.isArray(actual) && actual.length === 0);
    case 'contains': return Array.isArray(actual) ? actual.some(value => Object.is(value, expected)) : typeof actual === 'string' && actual.includes(String(expected));
    case 'ieq': return typeof actual==='string'&&typeof expected==='string'&&actual.toLowerCase()===expected.toLowerCase();
    case 'icontains': return typeof actual==='string'&&typeof expected==='string'&&actual.toLowerCase().includes(expected.toLowerCase());
    case 'gt': return typeof actual === 'number' && typeof expected === 'number' && actual > expected;
    case 'gte': return typeof actual === 'number' && typeof expected === 'number' && actual >= expected;
    case 'lt': return typeof actual === 'number' && typeof expected === 'number' && actual < expected;
    case 'lte': return typeof actual === 'number' && typeof expected === 'number' && actual <= expected;
    default: throw problem('Choose a supported condition.');
  }
}
export function newDefinition() {
  return { schemaVersion: 1, trigger: { type: 'manual' }, nodes: [{ id: 'start', type: 'trigger', name: 'Start', config: {} }], edges: [], layout: { start: { x: 80, y: 80 } } };
}
export function validateDefinition(definition, { publish = false,allowUnconfirmedMigration=false } = {}) {
  const issues = [];
  const add = (nodeId, message) => issues.push({ nodeId, message });
  if(definition)try{validateWorkflowContract(definition);}catch(error){add(null,error.message);}
  if(publish&&definition&&!allowUnconfirmedMigration)try{validateMigration(definition);}catch(error){add(null,error.message);}
  if(!['manual','monday_update','schedule','webhook','poll','subworkflow','event','sales_won','website_inquiry','bug_reported'].includes(definition?.trigger?.type))add(null,'Choose a supported trigger.');
  if(definition?.trigger?.type==='monday_update' && publish && (!/^\d+$/.test(definition.trigger.boardId || '') || !String(definition.trigger.phrases || '').trim()))add(null,'Choose a Monday board ID and at least one request phrase.');
  if(definition?.trigger?.type==='event'&&(!definition.trigger.boardId||!definition.trigger.topic))add(null,'Choose a board and event.');
  if(definition?.trigger?.type==='poll'&&(!definition.trigger.connectionId||!String(definition.trigger.request?.path || '').startsWith('/')||!Number.isInteger(Number(definition.trigger.intervalMinutes || 5))||Number(definition.trigger.intervalMinutes || 5)<1||Number(definition.trigger.intervalMinutes || 5)>1440))add(null,'Choose a polling connection, path, and interval between 1 and 1,440 minutes.');
  if(definition?.retentionDays!==undefined&&(!Number.isInteger(definition.retentionDays)||definition.retentionDays<1||definition.retentionDays>365))add(null,'Keep run data for between 1 and 365 days.');
  if (definition?.schemaVersion !== 1) add(null, 'This workflow format is not supported.');
  const nodes = Array.isArray(definition?.nodes) ? definition.nodes : [];
  const edges = Array.isArray(definition?.edges) ? definition.edges : [];
  if (!nodes.length || nodes.length > 200 || edges.length > 600) add(null, 'Use between 1 and 200 blocks and at most 600 connections.');
  const ids = new Set();
  for (const node of nodes) {
    if (!node.id || unsafe.has(node.id) || ids.has(node.id) || !/^[\w-]{1,100}$/.test(node.id)) add(node.id, 'Every block needs a unique ID.');
    ids.add(node.id);
    const position=definition.layout?.[node.id];if(position&&(!Number.isFinite(position.x)||!Number.isFinite(position.y)||position.x<0||position.y<0||position.x>100000||position.y>100000))add(node.id,'Use valid board positions.');
    if (!BLOCKS[node.type]) add(node.id, 'Choose a supported block.');
    if (publish && (node.type === 'unsupported' || node.compatibility && node.compatibility !== 'ready')) add(node.id, 'Resolve this imported block before publishing.');
    if(publish&&node.type==='code')try{validateCode(node.config || {});}catch(error){add(node.id,error.message);}
    if(publish&&node.type==='ai')try{validateAi(node.config || {});}catch(error){add(node.id,error.message);}
    if(publish&&node.type==='native'&&!NATIVE_ACTIONS[node.config?.action]&&!(definition.internalKind==='polling'&&node.config?.action==='poll_events'))add(node.id,'Choose a supported USATII action.');
    if(node.type==='native'&&NATIVE_ACTIONS[node.config?.action]?.internal)add(node.id,'Choose an available board action.');
    if(publish&&node.type==='native'&&node.config?.action==='board_ensure_columns')try{validateBoardColumns(node.config);}catch(error){add(node.id,error.message);}
    if(publish&&node.type==='native'&&['board_import','board_export','board_find'].includes(node.config?.action))try{validateBoardConfig(node.config);}catch(error){add(node.id,error.message);}
    if(node.type==='native'&&node.config?.retentionDays!==undefined&&(!Number.isInteger(node.config.retentionDays)||node.config.retentionDays<0||node.config.retentionDays>365))add(node.id,'Choose source retention between 0 and 365 days.');
    if(publish&&node.type==='native')for(const field of NATIVE_ACTIONS[node.config?.action]?.fields || [])if(field.required&&(node.config[field.name]===undefined||node.config[field.name]===null||node.config[field.name]===''))add(node.id,`Enter ${field.label.toLowerCase()}.`);
    if(publish&&node.type==='state'&&!String(node.config?.key || '').trim())add(node.id,'Name the saved value.');
    if(publish&&['switch','paths'].includes(node.type)&&(!Array.isArray(node.config?.cases)||!node.config.cases.length))add(node.id,'Add at least one path.');
    if(publish&&['switch','paths'].includes(node.type)){const paths=node.config?.cases || [],seen=new Set();for(const path of paths){if(!/^[\w-]{1,100}$/.test(path.id || '')||['default','error'].includes(path.id)||seen.has(path.id))add(node.id,'Give each path a unique name.');seen.add(path.id);}}
    if(publish&&node.type==='loop'&&!edges.some(edge=>edge.source===node.id&&edge.route==='body'))add(node.id,'Connect the steps inside this repeat.');
    if(publish&&['request','ai'].includes(node.type))try{validateAsyncJob(node.config || {});validateBilling(node.config?.billing);}catch(error){add(node.id,error.message);}
    if (publish && ['request','ai'].includes(node.type) && !node.config?.connectionId) add(node.id, 'Choose a connection for this request.');
    if (publish && node.type === 'subworkflow' && (!node.config?.workflowId || !Number.isInteger(node.config.version) || node.config.version < 1)) add(node.id,'Choose a published workflow version.');
    if(node.type==='loop'&&node.config?.concurrency!==undefined&&(!Number.isInteger(node.config.concurrency)||node.config.concurrency<1||node.config.concurrency>20||node.config.mode==='until'&&node.config.concurrency!==1))add(node.id,'Choose between 1 and 20 parallel items. Repeat-until runs one item at a time.');
    if (node.type === 'loop' && (!Number.isInteger(node.config?.maxIterations) || node.config.maxIterations < 1 || node.config.maxIterations > 500)) add(node.id, 'Choose a loop limit between 1 and 500.');
    if(node.type==='loop'&&node.config?.mode==='fields'&&(!Number.isSafeInteger(node.config.iterationStart ?? 1)||Math.abs(node.config.iterationStart ?? 1)>1000000))add(node.id,'Choose a loop counter between -1,000,000 and 1,000,000.');
    if(node.type==='delay')try{validateWait(node.config || {},{allowMappings:true});}catch(error){add(node.id,error.message);}
  }
  if (nodes.filter(node => node.type === 'trigger').length !== 1) add(null, 'Use exactly one Start block.');
  for (const edge of edges) {
    if (!ids.has(edge.source) || !ids.has(edge.target)) add(edge.source, 'A connection points to a missing block.');
    if (edge.source === edge.target) add(edge.source, 'Use a Repeat block to repeat work.');
    if(publish){const node=nodes.find(node=>node.id===edge.source),routes=node?.type==='loop'?['body','done','error']:node?.type==='branch'?['true','false','error']:node?.type==='filter'?['true','error']:['switch','paths'].includes(node?.type)?[...(node.config?.cases || []).map(entry=>entry.id),'default','error']:['success','error',undefined];if(!routes.includes(edge.route))add(edge.source,'Choose a valid path for this connection.');}
  }
  const visited = new Set(), active = new Set();
  function visit(id) {
    if (active.has(id)) { add(id, 'Connections cannot go in a circle. Use a Repeat block.'); return; }
    if (visited.has(id)) return;
    active.add(id);
    for (const edge of edges.filter(entry => entry.source === id)) visit(edge.target);
    active.delete(id); visited.add(id);
  }
  nodes.forEach(node => visit(node.id));
  const trigger = nodes.find(node => node.type === 'trigger');
  const reachable = new Set();
  function reach(id) { if (reachable.has(id)) return; reachable.add(id); edges.filter(edge => edge.source === id).forEach(edge => reach(edge.target)); }
  if (trigger) reach(trigger.id);
  if (publish) for (const node of nodes) if (!reachable.has(node.id)) add(node.id, 'Connect this block to Start.');
  // Optional upstream branches need an explicit fallback; future and sibling
  // outputs are never available to this task.
  const dominators = definitionDominators(definition);
  for (const node of nodes) {
    function scan(value,path='') {
      if (!value || typeof value !== 'object') return;
      if(typeof value.$ref==='string'&&/^(item|index)(\.|$)/.test(value.$ref)&&!mappingLoopScopes(definition,node.id).length&&!(node.type==='loop'&&node.config?.mode==='until'&&path.startsWith('.until')))add(node.id,'Current-item fields are available only inside their repeat.');
      if (typeof value.$ref === 'string' && value.$ref.startsWith('steps.')) {
        const source = value.$ref.split('.')[1];
        const optional=Object.hasOwn(value,'default')&&mappingPredecessors(definition,node.id,{includeOptional:true}).some(entry=>entry.id===source);
        if (source === node.id || !dominators.get(node.id)?.has(source)&&!optional) add(node.id, 'Choose an output from an earlier block on this path.');
        const prior=nodes.find(entry=>entry.id===source),field=value.$ref.split('.')[2];
        if(prior?.type==='loop'&&prior.config?.mode==='fields'&&field&&!['count','items'].includes(field)&&!mappingLoopScopes(definition,node.id).includes(source))add(node.id,'Loop item fields are available only inside their repeat.');
      }
      Object.entries(value).forEach(([key,entry])=>scan(entry,`${path}.${key}`));
    }
    scan(node.config);
  }
  return issues;
}
export function redact(value, secrets = []) {
  if (Array.isArray(value)) return value.map(entry => redact(entry, secrets));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, /password|secret|token|authorization|api.?key|cookie/i.test(key) ? '[hidden]' : redact(entry, secrets)]));
  if (typeof value === 'string') {
    let result = value.replace(/(Bearer|Basic)\s+[A-Za-z0-9+/=._-]+/gi, '$1 [hidden]');
    for (const secret of secrets.filter(entry => typeof entry === 'string' && entry.length > 3)) result = result.split(secret).join('[hidden]');
    return result;
  }
  return value;
}

export function actionTestDefinition(definition,nodeId,sample={}) {
  const selected=definition.nodes.find(node=>node.id===nodeId);
  if(!selected||selected.type==='trigger')throw problem('Select an action block to test.');
  const resolved={...selected,id:'selected_action',config:mapValue(selected.config || {},{input:sample.input ?? sample,steps:sample.steps || {},item:sample.item,index:sample.index})};
  return {schemaVersion:1,trigger:{type:'manual'},nodes:[{id:'action_start',type:'trigger',name:'Start',config:{}},resolved],edges:[{source:'action_start',target:'selected_action'}],layout:{}};
}
export function hideKnownSecrets(value,secrets=[]) {
  if(Array.isArray(value))return value.map(entry=>hideKnownSecrets(entry,secrets));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,entry])=>[key,hideKnownSecrets(entry,secrets)]));
  if(typeof value==='string')for(const secret of secrets.filter(entry=>typeof entry==='string'&&entry.length>=4))value=value.split(secret).join('[hidden]');
  return value;
}
function definitionDominators(definition) {
  const nodes=definition.nodes || [],edges=definition.edges || [],parents=new Map(nodes.map(node=>[node.id,[]])),children=new Map(nodes.map(node=>[node.id,[]]));
  for(const edge of edges)if(parents.has(edge.target)&&children.has(edge.source)){parents.get(edge.target).push(edge.source);children.get(edge.source).push(edge.target);}
  const pending=new Map([...parents].map(([id,values])=>[id,values.length])),queue=nodes.filter(node=>!pending.get(node.id)).map(node=>node.id),dominators=new Map();
  while(queue.length){const id=queue.shift(),sources=parents.get(id).map(parent=>dominators.get(parent)||new Set());const common=new Set(sources.length?[...sources[0]].filter(value=>sources.every(set=>set.has(value))):[]);common.add(id);dominators.set(id,common);for(const child of children.get(id)){pending.set(child,pending.get(child)-1);if(!pending.get(child))queue.push(child);}}
  return dominators;
}
export function mappingPredecessors(definition,nodeId,{includeOptional=false}={}) {
  if(includeOptional) {
    const ancestors=new Set(),pending=[nodeId];
    while(pending.length){const current=pending.pop();for(const edge of definition.edges || [])if(edge.target===current&&!ancestors.has(edge.source)){ancestors.add(edge.source);pending.push(edge.source);}}
    return (definition.nodes || []).filter(node=>node.id!==nodeId&&ancestors.has(node.id));
  }
  const dominators=definitionDominators(definition);
  return (definition.nodes || []).filter(node=>node.id!==nodeId&&dominators.get(nodeId)?.has(node.id));
}
export function mappingLoopScopes(definition,nodeId) {
  const edges=definition.edges || [],children=new Map();
  for(const edge of edges){if(!children.has(edge.source))children.set(edge.source,[]);children.get(edge.source).push(edge.target);}
  function reached(starts,stop) {const found=new Set();function visit(id){if(found.has(id))return;found.add(id);if(id===stop)return;for(const target of children.get(id) || [])visit(target);}starts.forEach(visit);return found;}
  return (definition.nodes || []).filter(node=>{
    if(node.type!=='loop')return false;
    const body=reached(edges.filter(edge=>edge.source===node.id&&edge.route==='body').map(edge=>edge.target),node.config?.completionId);
    const after=reached(edges.filter(edge=>edge.source===node.id&&edge.route==='done').map(edge=>edge.target));
    return body.has(nodeId)&&!after.has(nodeId);
  }).map(node=>node.id);
}
