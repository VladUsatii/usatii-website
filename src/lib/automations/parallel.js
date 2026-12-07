import {advanceExecution} from './interpreter';

// Parallelism is bounded to independent loop items. Each item retains its own
// queue and field scope; the parent completion marker remains outside the batch.
function parallelGroup(definition,task) {
  if(!task?.scope)return null;
  const parts=task.scope.split('/');
  for(let index=1;index+1<parts.length;index+=2) {
    const node=definition.nodes.find(node=>node.id===parts[index]&&(node.type==='loop'||node.type==='code'&&node.config.fanOut));
    if(node&&Number(node.config.concurrency)>1&&node.config.mode!=='until')return {owner:`${parts.slice(0,index).join('/')}:${node.id}`,prefix:parts.slice(0,index+1).join('/')+'/',item:parts.slice(0,index+2).join('/'),limit:Math.min(20,node.config.concurrency),node};
  }
  return null;
}
function changedEntries(before,after) {
  return Object.fromEntries(Object.entries(after || {}).filter(([key,value])=>!Object.hasOwn(before || {},key)||JSON.stringify(before[key])!==JSON.stringify(value)));
}
export async function advanceParallelExecution(definition,state,adapters={},now=Date.now()) {
  if(adapters.simulation||!['queued','running','waiting','retrying'].includes(state.status))return advanceExecution(definition,state,adapters,now);
  const first=parallelGroup(definition,state.queue[0]);
  if(!first)return advanceExecution(definition,state,adapters,now);
  const groups=new Map();
  for(const task of state.queue) {
    const group=parallelGroup(definition,task);
    if(group?.owner===first.owner){if(!groups.has(group.item))groups.set(group.item,[]);groups.get(group.item).push(task);}
  }
  const active=[...groups].slice(0,first.limit);
  const ready=active.filter(([,tasks])=>!tasks[0].notBefore||Date.parse(tasks[0].notBefore)<=now);
  if(!ready.length) {
    const wakeAt=new Date(Math.min(...active.map(([,tasks])=>Date.parse(tasks[0].notBefore)))).toISOString();
    return {...state,status:'waiting',wakeAt};
  }
  const results=await Promise.all(ready.map(async([item,queue])=>{
    const local={...structuredClone(state),status:'running',queue:structuredClone(queue)};delete local.wakeAt;
    for(const task of local.queue)delete task.notBefore;
    const result=await advanceExecution(definition,local,adapters,now);
    if(result.wakeAt)for(const task of result.queue)task.notBefore=result.wakeAt;
    // A terminal delay has no next block to carry its wake time. Keep a durable
    // marker for that item so the parent cannot finish while the delay is active.
    if(!result.queue.length&&result.wakeAt&&Date.parse(result.wakeAt)>now)result.queue=[{scope:item,nodeId:queue[0].nodeId,phase:'parallel_wait_end',notBefore:result.wakeAt}];
    return {item,result};
  }));
  const next=structuredClone(state);delete next.wakeAt;next.status='running';
  const resultMap=new Map(results.map(entry=>[entry.item,entry.result]));
  const emitted=new Set();next.queue=[];
  for(const task of state.queue) {
    const group=parallelGroup(definition,task),result=group&&resultMap.get(group.item);
    if(!result){next.queue.push(task);continue;}
    if(!emitted.has(group.item)){next.queue.push(...result.queue);emitted.add(group.item);}
  }
  let failure;
  for(const {result} of results) {
    Object.assign(next.completed,changedEntries(state.completed,result.completed));
    Object.assign(next.steps,changedEntries(state.steps,result.steps));
    next.history.push(...result.history.slice(state.history.length));
    next.attempts={...next.attempts,...changedEntries(state.attempts,result.attempts)};
    next.decisions={...next.decisions,...changedEntries(state.decisions,result.decisions)};
    next.iterations+=result.iterations-state.iterations;
    next.issueCount=(next.issueCount || 0)+(result.issueCount || 0)-(state.issueCount || 0);
    for(const [owner,items] of Object.entries(result.loopResults || {})) {
      next.loopResults ||= {};next.loopResults[owner] ||= [];
      items.forEach((item,index)=>{if(item)next.loopResults[owner][index]={...next.loopResults[owner][index],...changedEntries(state.loopResults?.[owner]?.[index],item)};});
    }
    if(['failed','awaiting_review'].includes(result.status)) {
      const failedTask=result.queue[0];
      if(result.status==='failed'&&first.node.config.itemError==='continue') {
        const group=parallelGroup(definition,failedTask),iteration=Number(group.item.slice(first.prefix.length));
        next.queue=next.queue.filter(task=>task.scope!==group.item&&!task.scope.startsWith(group.item+'/'));
        next.loopResults ||= {};next.loopResults[first.owner] ||= [];next.loopResults[first.owner][iteration]={error:'This item could not finish.'};next.issueCount=(next.issueCount || 0)+1;
      } else if(!failure||result.status==='awaiting_review')failure=result;
    }
  }
  if(next.iterations>5000){next.status='failed';next.notice='The repeat limit was reached.';return next;}
  if(failure) {
    next.status=failure.status;next.failedOperation=failure.failedOperation;next.journalOperationId=failure.journalOperationId;next.review=failure.review;
    // Put the unresolved item first for resume and reconciliation. Successful
    // siblings have already been merged and will never be replayed.
    const failedScopes=new Set(failure.queue.map(task=>task.scope));next.queue.sort((a,b)=>Number(failedScopes.has(b.scope))-Number(failedScopes.has(a.scope)));
    return next;
  }
  if(next.failedOperation&&Object.hasOwn(next.completed,next.failedOperation)){delete next.failedOperation;delete next.journalOperationId;}
  const pending=[...new Set(next.queue.map(task=>parallelGroup(definition,task)).filter(group=>group?.owner===first.owner).map(group=>group.item))].slice(0,first.limit);
  const pendingTasks=pending.map(item=>next.queue.find(task=>parallelGroup(definition,task)?.item===item));
  if(pendingTasks.length&&pendingTasks.every(task=>task.notBefore&&Date.parse(task.notBefore)>now)) {
    next.status='waiting';next.wakeAt=new Date(Math.min(...pendingTasks.map(task=>Date.parse(task.notBefore)))).toISOString();
  }
  if(!next.queue.length)next.status='succeeded';
  return next;
}
