import {problem} from './definition';
export function zapierSteps(workflow) {
  const raw=workflow.steps || workflow.nodes;
  const entries=Array.isArray(raw)?raw.map((step,index)=>[String(index),step]):raw&&typeof raw==='object'?Object.entries(raw):[];
  if(!entries.length||entries.length>200)throw problem('Choose an export containing between 1 and 200 steps.');
  const steps=entries.map(([key,step])=>({...step,id:String(step.id ?? key),app:step.selected_api || step.app || step.app_id || step.type || '',title:step.title || step.meta?.stepTitle || step.name}));
  const ids=new Set(steps.map(step=>step.id));if(ids.size!==steps.length)throw problem('This export contains repeated step IDs.');
  const linked=steps.some(step=>Object.hasOwn(step,'parent_id'));
  if(!linked)return {steps,linked:false};
  const roots=steps.filter(step=>step.parent_id==null);
  if(roots.length!==1)throw problem('Choose a complete workflow export with one starting step.');
  for(const step of steps)if(step.parent_id!=null&&!ids.has(String(step.parent_id)))throw problem('This export is missing a parent step. Choose a complete workflow export.');
  const ordered=[],seen=new Set();
  function visit(step) {
    if(seen.has(step.id))throw problem('This export contains a circular path.');
    seen.add(step.id);ordered.push(step);
    const children=steps.filter(child=>child.parent_id!=null&&String(child.parent_id)===step.id).sort((a,b)=>(a.params?.path_eval_index ?? 0)-(b.params?.path_eval_index ?? 0));
    children.forEach(visit);
  }
  visit(roots[0]);if(ordered.length!==steps.length)throw problem('This export contains disconnected or circular paths.');
  return {steps:ordered,linked:true};
}
