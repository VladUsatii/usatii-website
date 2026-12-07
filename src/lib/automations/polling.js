import {problem,readPath} from './definition';
export function pollingDefinition(trigger) {
  if(!trigger.connectionId||!String(trigger.request?.path || '').startsWith('/'))throw problem('Choose a connection and a polling path.');
  return {schemaVersion:1,internalKind:'polling',trigger:{type:'manual'},nodes:[{id:'poll_start',type:'trigger',name:'Start',config:{}},{id:'poll_request',type:'request',name:'Check for new records',config:{...trigger.request,connectionId:trigger.connectionId}},{id:'poll_emit',type:'native',name:'Queue new records',config:{action:'poll_events',data:{$ref:'steps.poll_request.data'},itemsPath:trigger.itemsPath || 'items',identityPath:trigger.identityPath || 'id',revisionPath:trigger.revisionPath || ''}}],edges:[{source:'poll_start',target:'poll_request'},{source:'poll_request',target:'poll_emit'}],layout:{}};
}
export function pollingEvents(config) {
  const items=Array.isArray(config.data)?config.data:config.itemsPath?readPath(config.data,config.itemsPath):config.data;
  if(!Array.isArray(items)||items.length>10000)throw problem('Choose a polling results field containing at most 10,000 records.');
  return items.map(item=>{
    const id=readPath(item,config.identityPath || 'id'),revision=config.revisionPath?readPath(item,config.revisionPath):undefined;
    if(!['string','number'].includes(typeof id)||id==='')throw problem('Every polled record needs a stable ID.');
    return {identity:JSON.stringify([id,revision ?? null]),input:item};
  });
}
