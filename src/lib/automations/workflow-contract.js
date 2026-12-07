import {mapValue,problem} from './definition';
import {assertOutputSchema,validateOutputSchema} from './output-schema';

export function validateWorkflowContract(definition) {
  for(const key of ['inputSchema','returnSchema'])if(definition[key]!==undefined)validateOutputSchema(definition[key]);
  const ids=new Set((definition.nodes || []).map(node=>node.id));
  function check(value) {
    if(!value||typeof value!=='object')return;
    if(Object.hasOwn(value,'$ref')) {
      const parts=String(value.$ref).split('.');
      if(parts[0]!=='input'&&(parts[0]!=='steps'||!ids.has(parts[1])))throw problem('Choose a return field from this workflow’s starting data or blocks.');
    }
    Object.values(value).forEach(check);
  }
  if(Object.hasOwn(definition,'returnValue'))check(definition.returnValue);
}
export function assertWorkflowInput(definition,input) {
  if(definition.inputSchema!==undefined)try{assertOutputSchema(input,definition.inputSchema);}catch{throw problem('The starting data does not match this workflow’s required fields.');}
}
export function workflowResult(definition,state) {
  const result=Object.hasOwn(definition,'returnValue')?mapValue(definition.returnValue,{input:state.input,steps:state.steps}):state.steps;
  function check(value) {
    if(value===undefined)throw problem('The called workflow did not return its required fields.');
    if(value&&typeof value==='object')Object.values(value).forEach(check);
  }
  check(result);
  if(definition.returnSchema!==undefined)try{assertOutputSchema(result,definition.returnSchema);}catch{throw problem('The called workflow’s return value does not match its required fields.');}
  return result;
}
