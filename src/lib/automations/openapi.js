import {problem} from './definition';
const unsafe=new Set(['__proto__','constructor','prototype']);
function resolver(document) {
  let visited=0;
  return function resolve(value,stack=[],depth=0) {
    if(++visited>50000||depth>30)throw problem('This API schema is too complex. Import a smaller document.');
    if(Array.isArray(value))return value.map(entry=>resolve(entry,stack,depth+1));
    if(!value||typeof value!=='object')return value;
    let resolved=value;
    if(value.$ref) {
      if(typeof value.$ref!=='string'||!value.$ref.startsWith('#/'))throw problem('Inline external schema references before importing this API.');
      if(stack.includes(value.$ref))throw problem('This API contains a recursive schema. Import a non-recursive action schema.');
      const parts=value.$ref.slice(2).split('/').map(part=>part.replaceAll('~1','/').replaceAll('~0','~'));
      let target=document;
      for(const part of parts){if(unsafe.has(part)||!target||!Object.hasOwn(target,part))throw problem('An API schema reference could not be found.');target=target[part];}
      const {$ref,...siblings}=value;
      return {...resolve(target,[...stack,$ref],depth+1),...resolve(siblings,stack,depth+1)};
    }
    return Object.fromEntries(Object.entries(resolved).filter(([key])=>!unsafe.has(key)).map(([key,entry])=>[key,resolve(entry,stack,depth+1)]));
  };
}
function shape(schema={}) {
  if(!schema.allOf)return schema;
  const parts=[...schema.allOf.map(shape),schema];
  return {...Object.assign({},...parts),properties:Object.assign({},...parts.map(entry=>entry.properties || {})),required:[...new Set(parts.flatMap(entry=>entry.required || []))]};
}
function inputType(schema={}) {return Array.isArray(schema.type)?schema.type.find(type=>type!=='null') || 'string':schema.type || (schema.properties?'object':'string');}
function authentication(document,security,resolve) {
  return (security || []).map(requirement=>({schemes:Object.entries(requirement).map(([id,scopes])=>{
    const scheme=resolve(document.components?.securitySchemes?.[id] || {});
    return {id,type:scheme.type,scheme:scheme.scheme,location:scheme.in,field:scheme.name,flows:scheme.flows,scopes};
  })}));
}
export function parseOpenApi(document) {
  if(!document||!/^3\./.test(String(document.openapi || '')))throw problem('Choose an OpenAPI 3 JSON document.');
  const resolve=resolver(document),actions=[];
  for(const [path,rawMethods] of Object.entries(document.paths || {})) {
    const methods=resolve(rawMethods);
    for(const [method,operation]of Object.entries(methods)) {
      if(!['get','post','put','patch','delete','head'].includes(method))continue;
      const authenticationOptions=authentication(document,operation.security ?? document.security,resolve);
      const credentialFields=new Set(authenticationOptions.flatMap(option=>option.schemes.filter(scheme=>scheme.type==='apiKey').map(scheme=>`${scheme.location}:${scheme.field}`)));
      const parameters=new Map();
      for(const parameter of [...(methods.parameters || []),...(operation.parameters || [])])parameters.set(`${parameter.in}:${parameter.name}`,parameter);
      const inputs=[],usedNames=new Set();
      function addInput(field,location,schema,required,extra={}) {
        if(unsafe.has(field))throw problem('Use ordinary API field names.');
        const clean=String(field).replace(/[^\w-]/g,'_').slice(0,80) || 'value';let name=clean;
        if(usedNames.has(name))name=`${location}_${clean}`;
        let suffix=2;while(usedNames.has(name))name=`${location}_${clean}_${suffix++}`;
        usedNames.add(name);inputs.push({name,targetName:field,location,type:inputType(schema),required,nullable:schema.nullable===true||(Array.isArray(schema.type)&&schema.type.includes('null')),schema,...(Object.hasOwn(schema,'default')?{default:schema.default}:{}),...(Array.isArray(schema.enum)?{enum:schema.enum}:{}),...extra});
      }
      for(const parameter of parameters.values()) {
        if(credentialFields.has(`${parameter.in}:${parameter.name}`))continue;
        if(!['query','path','header'].includes(parameter.in))throw problem('Configure cookie parameters manually using an API connection.');
        if(parameter.in==='header'&&/^(authorization|cookie)$/i.test(parameter.name))continue;
        const schema=shape(parameter.schema || {});
        if(['object','array'].includes(inputType(schema))&&parameter.in!=='body')throw problem('Import array and object URL parameters as an explicitly configured saved action.');
        addInput(parameter.name,parameter.in,schema,parameter.in==='path'||parameter.required===true);
      }
      const requestBody=operation.requestBody,content=requestBody?.content || {};
      const contentType=['application/json','application/x-www-form-urlencoded','text/plain'].find(type=>content[type]);
      if(requestBody&&!contentType)throw problem('This operation uses a request body that needs manual configuration.');
      const schema=contentType?shape(content[contentType].schema || {}):null;
      if(schema) {
        if(inputType(schema)==='object'&&schema.properties)for(const [key,property]of Object.entries(schema.properties)) {
          if(property.readOnly)continue;
          addInput(key,'body',property,requestBody.required===true&&(schema.required || []).includes(key));
        } else addInput('body','body',schema,requestBody.required===true,{wholeBody:true});
      }
      const success=Object.entries(operation.responses || {}).find(([code])=>/^2\d\d$/.test(code))?.[1];
      actions.push({name:operation.summary || operation.operationId || `${method.toUpperCase()} ${path}`,method:method.toUpperCase(),path,inputs,
        bodyType:contentType==='application/x-www-form-urlencoded'?'form':contentType==='text/plain'?'raw':'json',contentType,
        bodySchema:schema,bodyRequired:requestBody?.required===true,outputSchema:success?.content?.['application/json']?.schema || null,
        authenticationOptions,description:operation.description || '',needsReview:true});
      if(actions.length>500)throw problem('Choose an API document with at most 500 actions.');
    }
  }
  if(!actions.length)throw problem('Choose an API document with at least one action.');
  const server=document.servers?.[0];let baseUrl=server?.url || '';
  for(const [name,variable]of Object.entries(server?.variables || {}))baseUrl=baseUrl.replaceAll(`{${name}}`,String(variable.default ?? ''));
  return {name:document.info?.title || 'Custom API',apiVersion:document.info?.version || '',baseUrl,actions};
}
