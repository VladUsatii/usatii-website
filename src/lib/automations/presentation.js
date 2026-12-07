// Count outstanding iteration scopes, including work nested below an iteration.
function loopProgress(state) {
  const pending = new Map(), markers = new Map();
  for (const task of state.queue || []) {
    if (['loop_done','fanout_done'].includes(task.phase)) markers.set(task.scope + ':' + task.nodeId, task);
    const path = (task.scope || '').split('/');
    let scope = path[0];
    for (let i=1; i+1<path.length; i+=2) {
      const owner = scope + ':' + path[i];
      if (!pending.has(owner)) pending.set(owner,new Set());
      pending.get(owner).add(path[i+1]);
      scope += '/' + path[i] + '/' + path[i+1];
    }
  }
  const loops = new Map();
  for (const [operation, results] of Object.entries(state.loopResults || {})) {
    const id = operation.split(':').at(-1), marker = markers.get(operation);
    const output = state.completed?.[operation];
    const total = marker?.count ?? (Array.isArray(output) ? output.length : output?.count) ?? results.length;
    const summary = loops.get(id) || {done:0,total:0,errors:0,open:0,finished:0};
    summary.total += total;
    summary.done += Math.max(0,total-(pending.get(operation)?.size || 0));
    summary.errors += results.filter(item=>typeof item?.error==='string').length;
    if (marker) summary.open++;
    else summary.finished++;
    loops.set(id,summary);
  }
  return Object.fromEntries(loops);
}
export function publicRunState(state) {
  let fields=0;
  function shape(value,depth=0) {
    if(depth>4||++fields>10000||value===null||typeof value!=='object')return null;
    if(Array.isArray(value))return value.length?[shape(value[0],depth+1)]:[];
    return Object.fromEntries(Object.keys(value).slice(0,200).filter(key=>!/password|secret|token|authorization|api.?key|cookie/i.test(key)).map(key=>[key,shape(value[key],depth+1)]));
  }
  let review;
  if(state.review) {
    const source=state.review;review={kind:source.kind,nodeId:source.nodeId,operationId:source.operationId};
    if(source.kind==='social')Object.assign(review,{files:source.files,caption:source.caption,account:source.account,username:source.username,deliveryNotice:source.deliveryNotice});
    if(source.kind==='approval')review.message=source.message;
    if(source.kind==='async_job'){review.message=source.message;review.jobId=source.jobId;}
    if(source.kind==='lead_match')review.options=(source.options || []).map(option=>({id:option.id,name:option.name,address:option.address}));
  }
  return {automaticReviewNodeId:state.queue?.find(task=>task.checkpoint?.automaticReview)?.nodeId,currentNodeId:state.queue?.[0]?.nodeId,loops:loopProgress(state),workflowName:state.workflowName,progress:state.progress?.operation==="social"?{operation:"social",message:state.progress.message,needsLogin:state.progress.needsLogin===true}:state.progress&&['import','export','sheets','review'].includes(state.progress.operation)?{nodeId:state.progress.nodeId,operation:state.progress.operation,processed:state.progress.processed,total:state.progress.total,...(state.progress.operation==='sheets'?{file:state.progress.file,files:state.progress.files}:{})}:undefined,history:(state.history || []).map(entry=>({nodeId:entry.nodeId,status:entry.status})),steps:Object.fromEntries(Object.entries(state.steps || {}).map(([id,value])=>[id,shape(value)])),failedOperation:state.failedOperation,review,issueCount:state.issueCount || 0,message:state.status==='failed'?([...state.history || []].reverse().find(entry=>entry.status==='failed')?.error || 'This run could not finish. Check its settings and access.'):undefined};
}

// Explicit, bounded previews for an authorized run owner. Internal queues and
// journals are never returned, even when the author opens step data.
export function runDataPreview(state) {
  let remaining=20000;
  function preview(value,depth=0) {
    if(--remaining<0||depth>8)return '[more data]';
    if(typeof value==='string')return value.length>10000?value.slice(0,10000)+'…':value;
    if(value===null||typeof value!=='object')return value;
    if(Array.isArray(value))return value.slice(0,20).map(entry=>preview(entry,depth+1));
    return Object.fromEntries(Object.entries(value).slice(0,200).filter(([key])=>!/password|secret|token|authorization|api.?key|cookie/i.test(key)).map(([key,value])=>[key,preview(value,depth+1)]));
  }
  return {input:preview(state.input),steps:preview(state.steps || {})};
}
