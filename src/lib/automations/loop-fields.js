import {problem} from './definition';
export function loopFieldItems(config) {
  const fields=config.lineItemFields;
  if(!fields||typeof fields!=='object'||Array.isArray(fields)||!Object.keys(fields).length)throw problem('Choose named lists to repeat together.');
  if(Object.keys(fields).some(key=>['__proto__','prototype','constructor','loop_iteration','loop_iteration_is_last','loop_total_iterations'].includes(key)))throw problem('Use ordinary loop field names.');
  const lengths=Object.values(fields).filter(Array.isArray).map(value=>value.length),count=lengths.length?Math.max(...lengths):1;
  if(count>500||lengths.some(length=>length!==count))throw problem('Loop lists must have the same length and contain at most 500 items.');
  if(Object.values(fields).some(value=>value===undefined))throw problem('Choose a value for every loop field.');
  return Array.from({length:count},(_,index)=>Object.fromEntries(Object.entries(fields).map(([key,value])=>{const item=Array.isArray(value)?value[index]:value;return [key,config.trimWhitespace&&typeof item==='string'?item.trim():item];})));
}
