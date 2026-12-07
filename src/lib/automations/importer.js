import { BLOCKS,newDefinition, redact, validateDefinition, problem } from './definition';
import {translateZapierStep} from './zapier-translation';
import {zapierSteps} from './zapier-graph';
export const TRANSLATOR_VERSION = '5';
// Only translate shapes with known semantics. Unknown steps remain visible and
// prevent publication instead of silently vanishing during migration.
export function sourceWorkflows(source) {
  const workflows=Array.isArray(source?.zaps) ? source.zaps : Array.isArray(source?.workflows) ? source.workflows : Array.isArray(source) ? source : [source];
  if(!workflows.length||workflows.length>500)throw problem('Choose an export containing between 1 and 500 workflows.');
  return workflows;
}
export function importChoices(source) { return sourceWorkflows(source).map((workflow,index)=>({index,name:workflow.title || workflow.name || `Workflow ${index+1}`})); }
export function importWorkflow(source, index) {
  const workflows=sourceWorkflows(source);
  if(workflows.length>1 && index===undefined)throw problem('Choose which workflow to import.');
  if(index!==undefined&&(!Number.isInteger(index)||index<0))throw problem('Choose a workflow from this export.');
  const workflow=workflows[index ?? 0];
  if(!workflow)throw problem('Choose a workflow from this export.');
  if (workflow?.schemaVersion === 1 && Array.isArray(workflow.nodes)) {
    const definition = redact(workflow), issues = validateDefinition(definition);
    return { name: workflow.name || 'Imported workflow', definition, report: { format: 'USATII', issues, blocks: definition.nodes.map(node => ({ id: node.id, name: node.name, status: node.type === 'unsupported' ? 'unsupported' : node.compatibility || 'ready' })) } };
  }
  const {steps,linked}=zapierSteps(workflow);
  const definition = newDefinition(); definition.nodes = []; definition.edges = []; definition.layout = {};
  definition.migration={source:'zapier',pendingPolicy:'none',confirmed:false,sourceHandledIds:[]};
  const blocks = [];
  const ids=new Map(steps.map((step,index)=>[String(step.id ?? index),`import_${index}`]));
  steps.forEach((step, index) => {
    const id = `import_${index}`, app = String(step.app || step.app_id || step.type || ''), action = String(step.action || step.action_id || step.event || '');
    let type = 'unsupported', config = {}, status = 'needs_adapter';
    if (index === 0) { type = 'trigger'; status = 'needs_configuration'; config = { sourceApp: app, sourceAction: action }; }
    const translated=index?translateZapierStep(step,ids,ids.get(steps[0].id)):null;
    if(translated){type=translated.type;config=redact(translated.config);status=translated.status;}
    const node = { id, type, name: step.title || step.name || ((translated||index===0)?BLOCKS[type].label:`${app || 'Unknown app'}${action ? `: ${action}` : ''}`), config, compatibility: status === 'ready' ? 'ready' : status, importSource: { id: String(step.id ?? index), app, action, settings: redact(step.params || step.inputs || step.config || {}) } };
    definition.nodes.push(node); definition.layout[id] = { x: 80, y: 80 + index * 140 };
    if (index) definition.edges.push({ source: linked?ids.get(String(step.parent_id)):`import_${index - 1}`, target: id });
    blocks.push({ id, name: node.name, status, message: translated?.message || (status==='ready'?'':index === 0 ? 'Choose a new trigger and reconnect its source. Existing Zapier events and pending runs are not transferred.' : 'Choose a tested action adapter and verify the original field mappings.') });
  });
  for(const node of definition.nodes) {
    if(node.type==='paths') {
      if(!linked)node.compatibility='needs_configuration';
      const children=definition.edges.filter(edge=>edge.source===node.id);
      node.config.cases=children.map(edge=>{const child=definition.nodes.find(entry=>entry.id===edge.target);edge.route=`path_${child.id}`;if(child.type!=='filter'||child.compatibility!=='ready')node.compatibility='needs_configuration';return {id:edge.route,condition:child.config.condition || {left:false,right:true}};});
      if(!children.length)node.compatibility='needs_configuration';
      blocks.find(block=>block.id===node.id).status=node.compatibility;
    }
    if(node.type==='filter')for(const edge of definition.edges.filter(edge=>edge.source===node.id))edge.route='true';
    if(node.type==='loop')for(const edge of definition.edges.filter(edge=>edge.source===node.id))edge.route='body';
  }
  const issues=validateDefinition(definition);
  for(const issue of issues)if(issue.nodeId){const node=definition.nodes.find(entry=>entry.id===issue.nodeId),block=blocks.find(entry=>entry.id===issue.nodeId);if(node)node.compatibility='needs_configuration';if(block)block.status='needs_configuration';}
  return { name: workflow.title || workflow.name || 'Imported Zapier workflow', definition, report: { format: 'Zapier', translatorVersion: TRANSLATOR_VERSION, blocks, issues, notes: ['Connections must be selected again.', 'Saved values, polling positions, and pending waits are not transferred.', 'Test representative inputs before switching off the original workflow.'] } };
}
export function diffDefinitions(before, after) {
  const changes = [];
  const prior = new Map((before.nodes || []).map(node => [node.importSource?.id || node.id, node]));
  for (const node of after.nodes || []) {
    const key = node.importSource?.id || node.id, previous = prior.get(key);
    if (!previous) changes.push({ type: 'added', name: node.name, id: node.id });
    else if (JSON.stringify({ ...previous, position: undefined }) !== JSON.stringify({ ...node, position: undefined })) changes.push({ type: 'changed', name: node.name, id: node.id });
    prior.delete(key);
  }
  for (const node of prior.values()) changes.push({ type: 'removed', name: node.name, id: node.id });
  if (JSON.stringify(before.edges) !== JSON.stringify(after.edges)) changes.push({ type: 'routes', name: 'Path connections changed' });
  for(const [key,name] of Object.entries({trigger:'Start settings',inputSchema:'Starting data fields',returnValue:'Return value',returnSchema:'Required return fields',retentionDays:'Saved data retention',migration:'Source switch settings'}))if(!equal(before[key],after[key]))changes.push({type:'settings',name});
  return changes;
}
function stable(value) {
  if(Array.isArray(value))return value.map(stable);
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().filter(key=>value[key]!==undefined).map(key=>[key,stable(value[key])]));
  return value;
}
function equal(a,b) {return JSON.stringify(stable(a))===JSON.stringify(stable(b));}
function sourceKey(node) {return node.importSource?.id || node.id;}
function semanticNode(node) {return node ? {...node,id:undefined} : undefined;}
function semanticEdges(definition) {
  const keys=new Map((definition.nodes || []).map(node=>[node.id,sourceKey(node)]));
  return (definition.edges || []).map(edge=>({...edge,source:keys.get(edge.source),target:keys.get(edge.target)})).sort((a,b)=>JSON.stringify(stable(a)).localeCompare(JSON.stringify(stable(b))));
}
export function mergeReimport(baseline,local,incoming,resolutions={}) {
  const conflicts=[], chosen=[];
  const maps=[baseline,local,incoming].map(definition=>new Map((definition.nodes || []).map(node=>[sourceKey(node),node])));
  function choose(key,name,base,current,imported) {
    if(equal(current,base))return 'imported';
    if(equal(imported,base)||equal(current,imported))return 'local';
    const resolution=resolutions[key];
    if(!['local','imported'].includes(resolution))conflicts.push({key,name});
    return resolution==='imported'?'imported':'local';
  }
  for(const key of new Set(maps.flatMap(map=>[...map.keys()]))) {
    const [base,current,imported]=maps.map(map=>map.get(key));
    const side=choose(`node:${key}`,current?.name || imported?.name || base?.name || 'Block',semanticNode(base),semanticNode(current),semanticNode(imported));
    const node=side==='local'?current:imported;
    if(node)chosen.push({key,node:structuredClone(node),side});
  }
  const ids=new Map(),used=new Set();
  for(const entry of chosen) {
    let id=maps[1].get(entry.key)?.id || entry.node.id;
    while(used.has(id))id=`${id.slice(0,85)}_new`;
    used.add(id);ids.set(entry.key,id);
  }
  function rewrite(value,map) {
    if(Array.isArray(value))return value.map(entry=>rewrite(entry,map));
    if(!value||typeof value!=='object')return value;
    const result=Object.fromEntries(Object.entries(value).map(([key,entry])=>[key,rewrite(entry,map)]));
    if(typeof result.$ref==='string'&&result.$ref.startsWith('steps.')) {const parts=result.$ref.split('.');if(map.has(parts[1]))parts[1]=map.get(parts[1]);result.$ref=parts.join('.');}
    if(typeof result.completionId==='string'&&map.has(result.completionId))result.completionId=map.get(result.completionId);
    return result;
  }
  const localIds=new Map(local.nodes.map(node=>[node.id,ids.get(sourceKey(node))])),incomingIds=new Map(incoming.nodes.map(node=>[node.id,ids.get(sourceKey(node))]));
  const nodes=chosen.map(entry=>({...rewrite(entry.node,entry.side==='local'?localIds:incomingIds),id:ids.get(entry.key)}));
  const edgeSide=choose('routes','Path connections',semanticEdges(baseline),semanticEdges(local),semanticEdges(incoming));
  const edges=(edgeSide==='local'?semanticEdges(local):semanticEdges(incoming)).filter(edge=>ids.has(edge.source)&&ids.has(edge.target)).map(edge=>({...edge,source:ids.get(edge.source),target:ids.get(edge.target)}));
  const triggerSide=choose('trigger','Start settings',baseline.trigger,local.trigger,incoming.trigger);
  const settings={};
  for(const [key,name] of Object.entries({inputSchema:'Starting data fields',returnValue:'Return value',returnSchema:'Required return fields',retentionDays:'Saved data retention',migration:'Source switch settings'})) {
    const side=choose(key,name,baseline[key],local[key],incoming[key]);
    settings[key]=rewrite(side==='local'?local[key]:incoming[key],side==='local'?localIds:incomingIds);
  }
  const layout=Object.fromEntries(chosen.map(entry=>[ids.get(entry.key),local.layout?.[maps[1].get(entry.key)?.id] || incoming.layout?.[entry.node.id] || {x:80,y:80}]));
  return {definition:{...local,...settings,nodes,edges,trigger:triggerSide==='local'?local.trigger:incoming.trigger,layout},conflicts};
}
