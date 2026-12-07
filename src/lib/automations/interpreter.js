import {CODE_RUNTIMES} from './code-config.js';
import {assertWorkflowInput} from './workflow-contract.js';
import {loopFieldItems} from './loop-fields.js';
import { parseAutomationDate } from './transforms.js';
import { transform } from './transforms.js';
export { transform } from './transforms.js';
import { changeSavedValue } from './state.js';
import { ENGINE_VERSION, mapValue, matches, problem, validateDefinition } from './definition.js';

// Each call advances one persisted boundary. The worker saves this state before
// moving on, including the position of every loop iteration.
export function startExecution(definition, input = {}) {
  const issues = validateDefinition(definition, { publish: true,allowUnconfirmedMigration:true });
  if (issues.length) throw problem(issues[0].message);
  assertWorkflowInput(definition,input);
  const start = definition.nodes.find(node => node.type === 'trigger');
  return { engineVersion: ENGINE_VERSION, runtimeVersions:Object.fromEntries(definition.nodes.filter(node=>node.type==='code').map(node=>[node.id,node.config.runtimeVersion || CODE_RUNTIMES[node.config.language || 'javascript']])), status: 'queued', input, steps: {}, queue: [{ nodeId: start.id, scope: 'root', steps: {} }], completed: {}, history: [], iterations: 0 };
}
export async function advanceExecution(definition, state, adapters = {}, now = Date.now()) {
  if(state.engineVersion!==ENGINE_VERSION)throw problem('This run needs its original interpreter version.');
  const next = structuredClone(state);
  if (['succeeded', 'cancelled', 'failed', 'awaiting_review','paused'].includes(next.status)) return next;
  if (next.wakeAt && Date.parse(next.wakeAt) > now) return next;
  delete next.wakeAt;
  if (!next.queue.length) { next.status = 'succeeded'; return next; }
  const task = next.queue.shift();
  const node = definition.nodes.find(entry => entry.id === task.nodeId);
  if (!node) throw problem('A saved block is missing.');
  if(task.phase==='parallel_wait_end'){if(!next.queue.length)next.status='succeeded';else next.status='running';return next;}
  const operationId = `${task.scope}:${node.id}`;
  const context = { input: next.input, steps: task.steps || {}, item: task.item, index: task.index };
  if(task.phase==='fanout_done') {
    const items=Array.from({length:task.count},(_,index)=>next.loopResults?.[operationId]?.[index] || null);
    if(task.loopOwner){next.loopResults ||= {};next.loopResults[task.loopOwner] ||= [];next.loopResults[task.loopOwner][task.loopIndex] ||= {};next.loopResults[task.loopOwner][task.loopIndex][node.id]={count:task.count,items};}
    next.status=next.queue.length?'running':'succeeded';return next;
  }
  if(task.phase==='loop_done') {
    const results=Array.from({length:task.count},(_,index)=>next.loopResults?.[operationId]?.[index] || null);
    if(node.config.mode==='until') {
      const previous=results.at(-1),item=previous?Object.values(previous).at(-1):null;
      const checkContext={...context,item,index:task.count-1,steps:{...context.steps,...previous}};
      if(!matches(node.config.until,checkContext)) {
        if(task.count>=node.config.maxIterations||next.iterations>=5000) {
          next.queue.unshift(task);next.status='failed';next.failedOperation=operationId;
          next.history.push({nodeId:node.id,name:node.name,operationId,status:'failed',error:'The repeat limit was reached.',attempt:1,startedAt:new Date(now).toISOString(),finishedAt:new Date(now).toISOString()});return next;
        }
        const bodies=definition.edges.filter(edge=>edge.source===node.id&&edge.route==='body');
        next.iterations++;
        next.queue.unshift(...bodies.map(edge=>({...task,phase:undefined,count:undefined,nodeId:edge.target,steps:checkContext.steps,item,index:task.count,scope:`${task.scope}/${node.id}/${task.count}`,loopOwner:operationId,loopIndex:task.count,stopAt:node.config.completionId || null})),{...task,count:task.count+1});
        next.status='running';return next;
      }
    }
    const output={count:task.count,items:results};
    next.completed[operationId]=output;next.steps[node.id]=output;
    const after=definition.edges.filter(edge=>edge.source===node.id&&edge.route==='done');
    const queued=after.map(edge=>({...task,phase:undefined,count:undefined,nodeId:edge.target,steps:{...context.steps,[node.id]:output}}));
    if(!queued.length&&task.loopOwner){next.loopResults ||= {};next.loopResults[task.loopOwner] ||= [];next.loopResults[task.loopOwner][task.loopIndex] ||= {};next.loopResults[task.loopOwner][task.loopIndex][node.id]=output;}
    next.queue.unshift(...queued);next.status=next.queue.length?'running':'succeeded';return next;
  }
  if (Object.hasOwn(next.completed, operationId)) {
    if (!next.queue.length) next.status = 'succeeded';
    return next;
  }
  if (node.type === 'join') {
    const reaches = (from, target, seen = new Set()) => {
      if (from === target) return true;
      if (seen.has(from)) return false;
      seen.add(from);
      return definition.edges.filter(edge => edge.source === from).some(edge => reaches(edge.target, target, seen));
    };
    const pending = next.queue.filter(entry => entry.scope === task.scope && entry.nodeId !== node.id && reaches(entry.nodeId, node.id));
    if (pending.length) { next.queue.push(task); return next; }
    const joins = next.queue.filter(entry => entry.scope === task.scope && entry.nodeId === node.id);
    context.steps = Object.assign({}, context.steps, ...joins.map(entry => entry.steps));
    next.queue = next.queue.filter(entry => entry.scope !== task.scope || entry.nodeId !== node.id);
  }
  const config = mapValue(node.config || {}, context);
  let output, selected = null;
  next.status = 'running';
  const record = { operationId, nodeId: node.id, name: node.name, startedAt: new Date(now).toISOString(), attempt: (next.attempts?.[operationId] || 0) + 1 };
  const outgoing = definition.edges.filter(edge => edge.source === node.id);
  const enqueue = (edges, overrides = {}) => edges.map(edge => ({ ...task, checkpoint:undefined, nodeId: edge.target, steps: { ...context.steps, [node.id]: output }, ...overrides }));
  try {
    if (Object.hasOwn(next.completed, operationId)) output = next.completed[operationId];
    else switch (node.type) {
      case 'trigger': output = next.input; break;
      case 'transform': output = transform(config); break;
      case 'filter': selected = matches(node.config.condition, context) ? 'true' : 'stop'; output = { passed: selected === 'true' }; break;
      case 'branch': selected = matches(node.config.condition, context) ? 'true' : 'false'; output = { path: selected }; break;
      case 'switch': {
        selected = (node.config.cases || []).find(entry => matches(entry.condition, context))?.id || 'default';
        output = { path: selected }; break;
      }
      case 'paths': selected = (node.config.cases || []).filter(entry => matches(entry.condition, context)).map(entry => entry.id); if(!selected.length)selected=['default']; output = { paths: selected }; break;
      case 'loop': {
        let items = config.mode==='until'?[config.initialValue ?? null]:config.items;
        if(config.mode==='fields')items=loopFieldItems(config);
        if (config.mode === 'range') items = Array.from({ length: Math.max(0, Math.min(config.maxIterations + 1, Number(config.end) - Number(config.start) + 1)) }, (_, index) => Number(config.start) + index);
        if (!Array.isArray(items)) throw problem('Choose a list of items to repeat.');
        if (items.length > config.maxIterations || next.iterations + items.length > 5000) throw problem('The repeat limit was reached.');
        next.iterations += items.length;
        output = { count: items.length };
        // An explicit body boundary prevents the completion path from running
        // once per item. Depth-first scheduling finishes each body before the next.
        const bodies = outgoing.filter(edge => edge.route === 'body');
        next.loopResults ||= {};next.loopResults[operationId]=[];
        const work = items.flatMap((item, index) => enqueue(bodies, { item, index, ...(config.mode==='fields'?{steps:{...context.steps,[node.id]:{...item,loop_iteration:index+(config.iterationStart ?? 1),loop_iteration_is_last:index===items.length-1,loop_total_iterations:items.length}}}:{}),scope: `${task.scope}/${node.id}/${index}`,loopOwner:operationId,loopIndex:index, stopAt: config.completionId || null }));
        next.queue.unshift(...work,{...task,nodeId:node.id,phase:'loop_done',count:items.length});
        selected = 'loop'; break;
      }
      case 'join': output = { ...context.steps }; break;
      case 'delay': {
        if(['event','queue'].includes(config.mode)) {
          if(adapters.simulation) { output=config.fixture ?? {simulated:true};break; }
          if(!adapters.wait)throw problem('This wait needs a configured execution service.');
          output=await adapters.wait(config,{operationId,context,node});
          if(output?.__automationWait) {
            next.queue.unshift(task);next.status='waiting';next.wakeAt=new Date(now+Math.max(1,output.seconds)*1000).toISOString();return next;
          }
          break;
        }
        const epoch=config.mode==='date'?parseAutomationDate(config.value,config):now+config.seconds*1000;
        output={resumeAt:new Date(epoch).toISOString()};
        if(epoch>now){next.wakeAt=output.resumeAt;next.status='waiting';}break;
      }

      case 'approval':
        output = { message: config.message || 'Review this run before continuing.' };
        next.status = 'awaiting_review'; next.review = {kind:'approval',message:output.message,nodeId: node.id, operationId }; break;
      case 'state': {
        if(!adapters.simulation) {
          if(!adapters.state)throw problem('Saved values are not configured.');
          output=await adapters.state(config,{operationId,context,node});break;
        }
        const key=`${config.scope || 'workflow'}:${String(config.key || '')}`;
        const values=next.simulationValues || {};
        const result=changeSavedValue(config.action,values[key],config.value,Object.hasOwn(values,key));
        if(result.write){next.simulationValues={...values};if(result.remove)delete next.simulationValues[key];else next.simulationValues[key]=result.value;}
        output={value:result.output};break;
      }
      case 'request':
      case 'code':
      case 'ai':
      case 'native':
      case 'subworkflow': {
        const adapter = adapters[node.type];
        if (!adapter) throw problem('This action needs a configured connection or adapter.');
        output = await adapter(node.type==='code'?{...config,runtimeVersion:config.runtimeVersion || next.runtimeVersions?.[node.id]}:config, { operationId, context, node, checkpoint:task.checkpoint,decision:next.decisions?.[operationId] });
        if(output?.__automationReview){if(next.progress?.nodeId===node.id)delete next.progress;if(output.__automationReview.checkpoint)task.checkpoint=output.__automationReview.checkpoint;delete next.failedOperation;delete next.journalOperationId;next.queue.unshift(task);next.status='awaiting_review';next.review={...output.__automationReview,nodeId:node.id,operationId};return next;}
        if (output?.__automationWait === true) {
          if (output.checkpoint !== undefined) task.checkpoint = output.checkpoint;
          if(output.progress)next.progress={nodeId:node.id,...output.progress};
          next.queue.unshift(task); next.status = output.seconds === 0 ? 'running' : 'waiting';
          if (output.seconds !== 0) next.wakeAt = new Date(now + Math.max(1,output.seconds || 10)*1000).toISOString();
          return next;
        }
        break;
      }
      default: throw problem('This block needs an execution adapter.');
    }
    if(node.type==='code'&&config.fanOut&&(config.fanOut!=='auto'||Array.isArray(output))) {
      if(!Array.isArray(output))throw problem('Return a list when running next steps for each code result.');
      if(output.length>500||next.iterations+output.length>5000)throw problem('The code result repeat limit was reached.');
      next.iterations+=output.length;next.loopResults ||= {};next.loopResults[operationId]=[];
      const edges=outgoing.filter(edge=>edge.route!=='error');
      const children=output.flatMap((value,index)=>edges.map(edge=>({...task,nodeId:edge.target,checkpoint:undefined,steps:{...context.steps,[node.id]:value},scope:`${task.scope}/${node.id}/${index}`,loopOwner:operationId,loopIndex:index})));
      next.queue.unshift(...children,{...task,phase:'fanout_done',count:output.length});selected='fanout';
    }
    if(next.progress?.nodeId===node.id)delete next.progress;
    if (next.failedOperation === operationId) delete next.failedOperation;
    next.completed[operationId] = output ?? null;
    next.steps[node.id] = output ?? null;
    record.status = 'succeeded'; record.output = output ?? null; record.route = selected;
    const terminal=selected==='stop'||node.id===task.stopAt||!outgoing.some(edge=>edge.route!=='error');
    if(task.loopOwner&&terminal&&!['loop','fanout'].includes(selected)) {
      next.loopResults ||= {};next.loopResults[task.loopOwner] ||= [];next.loopResults[task.loopOwner][task.loopIndex] ||= {};
      next.loopResults[task.loopOwner][task.loopIndex][node.id]=output ?? null;
    }
    // A body stops at the configured join; the loop's done edge owns continuation.
    if (!['loop','fanout'].includes(selected) && node.id !== task.stopAt) {
      let edges = outgoing.filter(edge => edge.route !== 'error');
      if (selected === 'stop') edges = [];
      else if (Array.isArray(selected)) edges = outgoing.filter(edge => selected.includes(edge.route));
      else if (selected !== null) edges = outgoing.filter(edge => edge.route === selected);
      // A join runs once per execution scope even when multiple paths reach it.
      next.queue.unshift(...enqueue(edges).filter(entry => !Object.hasOwn(next.completed, `${entry.scope}:${entry.nodeId}`)));
    }
    if (next.status === 'running' && !next.queue.length) next.status = 'succeeded';
  } catch (error) {
    record.status = 'failed';
    // Do not put provider responses, stack traces, or arbitrary exception text
    // into run records. Detailed diagnostics stay server-side.
    record.error = error?.safeMessage || (error?.status === 400 ? error.message : 'This step could not finish. Check its settings and connection.');
    next.attempts = { ...next.attempts, [operationId]: record.attempt };
    next.queue.unshift(task);
    const retries = Math.min(10, Math.max(0,Number(node.config?.retry?.attempts || 0)));
    const errorRoute = outgoing.filter(edge => edge.route === 'error');
    if (error.uncertain) next.status = 'awaiting_review';
    else if (error.retryable && record.attempt <= retries) {
      next.status = 'retrying';
      next.wakeAt = new Date(now + Math.min(3600,Math.max(1,Number(error.retryAfter || node.config?.retry?.delaySeconds || 5))*2**(record.attempt-1))*1000).toISOString();
    } else if (node.config?.onError === 'continue' || node.config?.onError === 'route' && errorRoute.length) {
      next.queue.shift();
      output = {error:record.error}; next.completed[operationId]=output; next.steps[node.id]=output;
      next.queue.unshift(...enqueue(node.config.onError === 'route' ? errorRoute : outgoing.filter(edge => edge.route !== 'error')));
      next.issueCount = (next.issueCount || 0)+1;
      next.status = next.queue.length ? 'running' : 'succeeded';
    } else {
      const loopId=task.loopOwner?.split(':').at(-1),loop=definition.nodes.find(entry=>entry.id===loopId&&(entry.type==='loop'||entry.type==='code'&&entry.config.fanOut));
      if(loop?.config.itemError==='continue') {
        const prefix=task.scope.split('/').slice(0,task.scope.split('/').lastIndexOf(loopId)+2).join('/');
        next.queue=next.queue.filter(entry=>entry.scope!==prefix&&!entry.scope.startsWith(prefix+'/'));
        next.loopResults ||= {};next.loopResults[task.loopOwner] ||= [];next.loopResults[task.loopOwner][task.loopIndex]={error:record.error};
        next.issueCount=(next.issueCount || 0)+1;next.status=next.queue.length?'running':'succeeded';
      } else next.status='failed';
    }
    if(['failed','awaiting_review','retrying'].includes(next.status)){next.failedOperation=operationId;if(error.operationId)next.journalOperationId=error.operationId;}else{delete next.failedOperation;delete next.journalOperationId;}
  }
  record.finishedAt = new Date().toISOString();
  next.history.push(record);
  return next;
}
export function resumeExecution(state, { approved = false } = {}) {
  if (!['failed', 'awaiting_review','paused'].includes(state.status)) throw problem('Only a paused or failed run, or a run waiting for review, can continue.');
  if (state.status === 'awaiting_review' && !approved) throw problem('Review this run before continuing.');
  return { ...state, status: 'queued', review: null };
}
