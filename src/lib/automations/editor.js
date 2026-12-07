export function connectBlocks(definition,edge) {
  const source=definition.nodes.find(node=>node.id===edge.source),target=definition.nodes.find(node=>node.id===edge.target);
  if(!source||!target||source.id===target.id||target.type==='trigger')throw new Error('Choose two different blocks after Start.');
  const seen=new Set();function reaches(id){if(id===source.id)return true;if(seen.has(id))return false;seen.add(id);return definition.edges.filter(entry=>entry.source===id).some(entry=>reaches(entry.target));}
  if(reaches(target.id))throw new Error('This connection would create a cycle. Use a Repeat block.');
  if(definition.edges.some(entry=>entry.source===edge.source&&entry.target===edge.target&&entry.route===edge.route))return definition;
  return {...definition,edges:[...definition.edges,edge]};
}
export function patchBlockConfig(definition,id,patch) {
  const nodes=definition.nodes.map(node=>({...node,config:node.id===id?{...node.config,...patch}:node.config})),selected=nodes.find(node=>node.id===id);
  const importedPath=node=>node?.type==='filter'&&String(node.importSource?.app).split('@')[0]==='BranchingAPI'&&node.importSource.action==='filter';
  if(importedPath(selected)&&Object.hasOwn(patch,'condition')) {
    for(const edge of definition.edges.filter(edge=>edge.target===id)) {
      const parent=nodes.find(node=>node.id===edge.source);
      if(parent?.type==='paths')parent.config={...parent.config,cases:parent.config.cases.map(entry=>entry.id===edge.route?{...entry,condition:patch.condition}:entry)};
    }
  }
  if(selected?.type==='paths'&&Object.hasOwn(patch,'cases')) {
    for(const edge of definition.edges.filter(edge=>edge.source===id)) {
      const child=nodes.find(node=>node.id===edge.target),path=patch.cases.find(entry=>entry.id===edge.route);
      if(importedPath(child)&&path)child.config={...child.config,condition:path.condition};
    }
  }
  return {...definition,nodes};
}
export function removeBlocks(definition,ids) {
  const selected=new Set(ids),removed=new Set(definition.nodes.filter(node=>selected.has(node.id)&&node.type!=='trigger').map(node=>node.id));
  return {...definition,nodes:definition.nodes.filter(node=>!removed.has(node.id)),edges:definition.edges.filter(edge=>!removed.has(edge.source)&&!removed.has(edge.target)),layout:Object.fromEntries(Object.entries(definition.layout || {}).filter(([id])=>!removed.has(id)))};
}
export function copyBlocks(definition,ids) {
  const selected=new Set(ids),nodes=definition.nodes.filter(node=>selected.has(node.id)&&node.type!=='trigger'),kept=new Set(nodes.map(node=>node.id));
  return structuredClone({nodes,edges:definition.edges.filter(edge=>kept.has(edge.source)&&kept.has(edge.target)),layout:Object.fromEntries(nodes.map(node=>[node.id,definition.layout?.[node.id] || {x:80,y:80}]))});
}
export function pasteBlocks(definition,clipboard,idFactory=()=>crypto.randomUUID()) {
  if(!clipboard?.nodes?.length)return {definition,ids:[]};
  const ids=new Map(clipboard.nodes.map(node=>[node.id,idFactory()]));
  function rewrite(value) {
    if(Array.isArray(value))return value.map(rewrite);
    if(!value||typeof value!=='object')return value;
    const result=Object.fromEntries(Object.entries(value).map(([key,entry])=>[key,rewrite(entry)]));
    if(typeof result.$ref==='string'&&result.$ref.startsWith('steps.')){const parts=result.$ref.split('.');if(ids.has(parts[1]))parts[1]=ids.get(parts[1]);result.$ref=parts.join('.');}
    if(ids.has(result.completionId))result.completionId=ids.get(result.completionId);
    return result;
  }
  const nodes=clipboard.nodes.map(node=>{const copy=rewrite(node);delete copy.importSource;return {...copy,id:ids.get(node.id),name:`${node.name} (copy)`};});
  const edges=clipboard.edges.map(edge=>({...edge,source:ids.get(edge.source),target:ids.get(edge.target)}));
  const layout=Object.fromEntries(clipboard.nodes.map(node=>{const position=clipboard.layout[node.id];return [ids.get(node.id),{...position,x:position.x+40,y:position.y+40}];}));
  return {definition:{...definition,nodes:[...definition.nodes,...nodes],edges:[...definition.edges,...edges],layout:{...definition.layout,...layout}},ids:[...ids.values()]};
}
export function insertBlock(definition,node,position,edge) {
  const edges=edge?definition.edges.filter(entry=>entry.source!==edge.source||entry.target!==edge.target||entry.route!==edge.route):[...definition.edges];
  if(edge)edges.push({...edge,target:node.id},{source:node.id,target:edge.target,...(node.type==='branch'?{route:'true'}:node.type==='loop'?{route:'done'}:{})});
  return {...definition,nodes:[...definition.nodes,node],edges,layout:{...definition.layout,[node.id]:position}};
}
export function arrangeBlocks(definition) {
  const parents=new Map(definition.nodes.map(node=>[node.id,[]])),children=new Map(definition.nodes.map(node=>[node.id,[]]));
  for(const edge of definition.edges){parents.get(edge.target)?.push(edge.source);children.get(edge.source)?.push(edge.target);}
  const pending=new Map([...parents].map(([id,values])=>[id,values.length])),queue=definition.nodes.filter(node=>!pending.get(node.id)).map(node=>node.id),depth=new Map();
  while(queue.length){const id=queue.shift();depth.set(id,Math.max(0,...parents.get(id).map(parent=>(depth.get(parent)||0)+1)));for(const child of children.get(id)){pending.set(child,pending.get(child)-1);if(!pending.get(child))queue.push(child);}}
  const counts=new Map(),layout={};
  for(const node of definition.nodes){const level=depth.get(node.id)||0,index=counts.get(level)||0;counts.set(level,index+1);layout[node.id]={...definition.layout?.[node.id],x:80+index*260,y:80+level*150};}
  return {...definition,layout};
}
