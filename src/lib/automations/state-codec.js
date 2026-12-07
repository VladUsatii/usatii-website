const FORMAT='automation.state.references.v1';
// Loop queues share earlier outputs. Preserve those references in storage so a
// 500-item queue does not serialize the whole API response 500 times.
export function serializeRunState(state) {
  const nodes=[],seen=new WeakMap(),ancestors=new WeakSet();
  function encode(value) {
    if(value instanceof Date)return value.toJSON();
    if(value===null||typeof value==='string'||typeof value==='boolean')return value;
    if(typeof value==='number')return Number.isFinite(value)?value:null;
    if(typeof value==='bigint')throw new Error('Run data must contain JSON values.');
    if(typeof value!=='object')return null;
    if(ancestors.has(value))throw new Error('Run data cannot contain circular values.');
    if(seen.has(value))return {r:seen.get(value)};
    const id=nodes.length;seen.set(value,id);nodes.push(null);ancestors.add(value);
    nodes[id]=Array.isArray(value)?{a:Array.from(value,encode)}:{o:Object.entries(value).filter(([,entry])=>entry!==undefined&&typeof entry!=='function'&&typeof entry!=='symbol').map(([key,entry])=>[key,encode(entry)])};
    ancestors.delete(value);return {r:id};
  }
  const root=encode(state);return JSON.stringify({format:FORMAT,root,nodes});
}
export function deserializeRunState(text) {
  const source=JSON.parse(text);if(source?.format!==FORMAT)return source;
  const invalid=()=>{throw new Error('This saved run could not be read.');};
  if(!Array.isArray(source.nodes))invalid();
  const values=source.nodes.map(node=>Array.isArray(node?.a)?[]:Array.isArray(node?.o)?{}:invalid());
  function decode(value) {
    if(value&&typeof value==='object') {
      if(Object.keys(value).length!==1||!Number.isInteger(value.r)||value.r<0||value.r>=values.length)invalid();
      return values[value.r];
    }
    return value;
  }
  source.nodes.forEach((node,index)=>{
    if(node.a)for(const entry of node.a)values[index].push(decode(entry));
    else for(const entry of node.o){if(!Array.isArray(entry)||entry.length!==2||typeof entry[0]!=='string')invalid();Object.defineProperty(values[index],entry[0],{value:decode(entry[1]),enumerable:true,writable:true,configurable:true});}
  });
  return decode(source.root);
}
