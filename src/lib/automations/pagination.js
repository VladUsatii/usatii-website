import { problem, readPath } from './definition';
export function pageRequest(config, checkpoint) {
  const pagination = config.pagination;
  if (!pagination?.mode || pagination.mode === 'none') return { request:config, operationSuffix:'', page:0 };
  if (!['cursor','page','offset','next_link'].includes(pagination.mode)) throw problem('Choose a supported pagination type.');
  const maxPages = Number(pagination.maxPages || 20);
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 100) throw problem('Choose a page limit between 1 and 100.');
  const page = checkpoint?.page || 0;
  if (page >= maxPages) throw problem('The page limit was reached before all records were retrieved.');
  if(pagination.location && !['query','body'].includes(pagination.location))throw problem('Choose query or body pagination.');
  const request = { ...config, query:{ ...config.query } };
  const target=pagination.location==='body'?'body':'query';
  if(target==='body') {
    if(['GET','HEAD'].includes(String(config.method || 'GET').toUpperCase())||config.bodyType&&config.bodyType!=='json'||config.body&&(! (typeof config.body==='object')||Array.isArray(config.body)))throw problem('Body pagination needs a JSON request body.');
    request.body=structuredClone(config.body || {});
  }
  const put=(name,value)=>{
    const parts=String(name).split('.');
    if(parts.some(part=>!part||['__proto__','constructor','prototype'].includes(part)))throw problem('Choose a safe pagination field.');
    let object=request[target];
    if(target==='query'){object[name]=value;return;}
    for(const part of parts.slice(0,-1)){if(object[part]===undefined)object[part]={};if(!object[part]||typeof object[part]!=='object'||Array.isArray(object[part]))throw problem('Choose an object field for pagination.');object=object[part];}
    object[parts.at(-1)]=value;
  };
  if (pagination.mode === 'next_link' && checkpoint?.cursor) request.path = checkpoint.cursor;
  else if (pagination.mode === 'cursor' && checkpoint?.cursor != null) put(pagination.parameter || 'cursor',checkpoint.cursor);
  else if (pagination.mode === 'page') put(pagination.parameter || 'page',Number(pagination.startPage ?? 1) + page);
  else if (pagination.mode === 'offset') { put(pagination.parameter || 'offset',page * Number(pagination.pageSize || 100)); put(pagination.limitParameter || 'limit',Number(pagination.pageSize || 100)); }
  return {request,operationSuffix:`:page:${page}`,page};
}
export function pageResult(config, response, checkpoint = {}) {
  const pagination = config.pagination;
  if (!pagination?.mode || pagination.mode === 'none') return response;
  if(response.notFound===true||response.unavailable===true)return {...response,data:checkpoint.items || [],pages:checkpoint.page || 0};
  const items = readPath(response.data,pagination.itemsPath || 'items');
  if (!Array.isArray(items)) throw problem('The selected results field is not a list.');
  const fields=pagination.keepFields;
  if(fields!==undefined&&(!Array.isArray(fields)||fields.length>100||fields.some(field=>typeof field!=='string'||!/^\w+$/.test(field)||['__proto__','constructor','prototype'].includes(field))))throw problem('Choose up to 100 safe record field names to keep.');
  const records=fields?.length?items.map(item=>{
    if(!item||typeof item!=='object'||Array.isArray(item))throw problem('Keeping fields needs a list of records.');
    return Object.fromEntries(fields.filter(field=>Object.hasOwn(item,field)).map(field=>[field,item[field]]));
  }):items;
  const output = [...(checkpoint.items || []),...records];
  const maxItems=Number(pagination.maxItems || 10000);
  if(!Number.isInteger(maxItems)||maxItems<1||maxItems>100000)throw problem('Choose a result limit between 1 and 100,000.');
  if (output.length > maxItems || JSON.stringify(output).length > (maxItems>10000?20_000_000:4_000_000)) throw problem('The results are too large. Narrow the search criteria.');
  let cursor = ['cursor','next_link'].includes(pagination.mode) ? readPath(response.data,pagination.nextPath || 'next_cursor') : null;
  const hasNext = ['cursor','next_link'].includes(pagination.mode) ? cursor !== undefined && cursor !== null && cursor !== '' : pagination.hasMorePath ? readPath(response.data,pagination.hasMorePath) === true : items.length >= Number(pagination.pageSize || 100);
  const page = (checkpoint.page || 0)+1;
  if (hasNext && (checkpoint.seen || []).some(value => JSON.stringify(value)===JSON.stringify(cursor)) && cursor !== null) throw problem('The API returned the same next page twice. Check the pagination settings.');
  if (hasNext && page >= Number(pagination.maxPages || 20)) throw problem('The page limit was reached. Increase it or narrow the search.');
  if (hasNext) return {__automationWait:true,seconds:0,checkpoint:{page,items:output,cursor,seen:[...(checkpoint.seen || []),cursor]}};
  return {...response,data:output,pages:page};
}
