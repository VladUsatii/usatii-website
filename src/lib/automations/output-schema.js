import {problem} from './definition';
const TYPES=['object','array','string','number','integer','boolean','null'];
const KEYS=new Set(['type','properties','required','additionalProperties','items','enum','const','minLength','maxLength','minItems','maxItems','minimum','maximum','exclusiveMinimum','exclusiveMaximum','anyOf','oneOf','allOf','not','title','description','default','examples']);
const unsafe=new Set(['__proto__','prototype','constructor']);
export function validateOutputSchema(schema) {
  let count=0;
  function check(value,depth=0) {
    if(++count>1000||depth>20||!value||typeof value!=='object'||Array.isArray(value))throw problem('Use a JSON output schema with at most 1,000 fields and 20 levels.');
    for(const key of Object.keys(value))if(!KEYS.has(key))throw problem(`The output schema setting ${key.slice(0,40)} is not supported.`);
    const types=Array.isArray(value.type)?value.type:[value.type];if(value.type!==undefined&&types.some(type=>!TYPES.includes(type)))throw problem('Choose supported JSON output types.');
    if(value.properties!==undefined){if(!value.properties||typeof value.properties!=='object'||Array.isArray(value.properties))throw problem('Output properties must be named fields.');for(const [key,child]of Object.entries(value.properties)){if(unsafe.has(key))throw problem('Use ordinary output field names.');check(child,depth+1);}}
    if(value.required!==undefined&&(!Array.isArray(value.required)||value.required.some(key=>typeof key!=='string'||unsafe.has(key))))throw problem('Required outputs must be a list of field names.');
    if(value.items!==undefined)check(value.items,depth+1);
    if(value.additionalProperties!==undefined&&typeof value.additionalProperties!=='boolean')check(value.additionalProperties,depth+1);
    for(const key of ['anyOf','oneOf','allOf'])if(value[key]!==undefined){if(!Array.isArray(value[key])||!value[key].length)throw problem('Add at least one output schema choice.');for(const child of value[key])check(child,depth+1);}
    if(value.not!==undefined)check(value.not,depth+1);
    if(value.enum!==undefined&&(!Array.isArray(value.enum)||!value.enum.length||value.enum.length>1000))throw problem('Use between 1 and 1,000 output choices.');
    for(const key of ['minLength','maxLength','minItems','maxItems'])if(value[key]!==undefined&&(!Number.isInteger(value[key])||value[key]<0||value[key]>1000000))throw problem('Choose bounded output sizes.');
    for(const key of ['minimum','maximum','exclusiveMinimum','exclusiveMaximum'])if(value[key]!==undefined&&!Number.isFinite(value[key]))throw problem('Use finite output number limits.');
  }
  if(JSON.stringify(schema).length>100000)throw problem('Use an output schema smaller than 100 KB.');check(schema);return schema;
}
function same(a,b) {
  if(Object.is(a,b))return true;if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  const keys=Object.keys(a);return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&same(a[key],b[key]));
}
export function assertOutputSchema(value,schema) {
  validateOutputSchema(schema);let count=0;
  function accepts(value,schema,depth=0) {
    count+=typeof value==='string'?Math.max(1,Math.ceil(value.length/100)):1;
    if(count>20000||depth>30)throw problem('The structured output is too large or deeply nested.');
    if(value===undefined||['function','symbol','bigint'].includes(typeof value))return false;
    if(schema.type){const types=Array.isArray(schema.type)?schema.type:[schema.type],type=value===null?'null':Array.isArray(value)?'array':typeof value;if(!types.some(expected=>expected===type||(expected==='integer'&&type==='number'&&Number.isInteger(value))))return false;}
    if(typeof value==='number'&&!Number.isFinite(value))return false;
    if(schema.enum&&!schema.enum.some(option=>same(option,value))||Object.hasOwn(schema,'const')&&!same(schema.const,value))return false;
    if(schema.allOf&&!schema.allOf.every(child=>accepts(value,child,depth+1)))return false;
    if(schema.anyOf&&!schema.anyOf.some(child=>accepts(value,child,depth+1)))return false;
    if(schema.oneOf&&schema.oneOf.filter(child=>accepts(value,child,depth+1)).length!==1)return false;
    if(schema.not&&accepts(value,schema.not,depth+1))return false;
    if(typeof value==='string'&&(schema.minLength!==undefined&&[...value].length<schema.minLength||schema.maxLength!==undefined&&[...value].length>schema.maxLength))return false;
    if(typeof value==='number'&&(schema.minimum!==undefined&&value<schema.minimum||schema.maximum!==undefined&&value>schema.maximum||schema.exclusiveMinimum!==undefined&&value<=schema.exclusiveMinimum||schema.exclusiveMaximum!==undefined&&value>=schema.exclusiveMaximum))return false;
    if(Array.isArray(value)){if(schema.minItems!==undefined&&value.length<schema.minItems||schema.maxItems!==undefined&&value.length>schema.maxItems)return false;if(schema.items&&!value.every(item=>accepts(item,schema.items,depth+1)))return false;}
    else if(value&&typeof value==='object') {
      if((schema.required || []).some(key=>!Object.hasOwn(value,key)))return false;
      for(const [key,item]of Object.entries(value)){if(unsafe.has(key))return false;const child=schema.properties?.[key];if(child){if(!accepts(item,child,depth+1))return false;}else if(schema.additionalProperties===false)return false;else if(schema.additionalProperties&&typeof schema.additionalProperties==='object'&&!accepts(item,schema.additionalProperties,depth+1))return false;}
    }
    return true;
  }
  if(!accepts(value,schema))throw problem('The action result does not match its required output fields.');return value;
}
