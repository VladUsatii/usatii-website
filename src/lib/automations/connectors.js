import {validateBilling} from './billing';
import {validateInputOptions} from './input-options';
import {validateAsyncJob} from './async-jobs';
import { problem, redact } from './definition';
// Parse data only. A pasted command is never passed to a shell.
function shellWords(text) {
  const words = []; let word = '', quote = null, active = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (!quote && /\s/.test(char)) { if (active) words.push(word); word = ''; active = false; continue; }
    if (char === '\\' && quote !== "'") { if (text[index+1] === '\n') { index++; continue; } if (index+1 < text.length) { word += text[++index]; active = true; continue; } }
    if (quote) { if (char === quote) quote = null; else word += char; }
    else if (char === '"' || char === "'") quote = char;
    else { if (';|&`'.includes(char) || char === '$' && text[index+1] === '(') throw problem('Paste one cURL request without shell commands or substitutions.'); word += char; }
    active = true;
  }
  if (quote) throw problem('The pasted request has an unfinished quote.');
  if (active) words.push(word); return words;
}
export function parseCurl(text) {
  const words = shellWords(String(text || '').trim());
  if (words.shift() !== 'curl') throw problem('Paste a cURL request beginning with curl.');
  let url = '', method = 'GET', body, rawBody, jsonBody=false, authType = 'none', secret = '', credentialHeader = 'X-API-Key'; const headers = {};
  while (words.length) {
    const word = words.shift();
    if (['-X','--request'].includes(word)) method = String(words.shift() || '').toUpperCase();
    else if (['-H','--header'].includes(word)) {
      const header = words.shift() || '', split = header.indexOf(':'); if (split < 1) throw problem('A request header is incomplete.');
      const key = header.slice(0,split).trim(), value = header.slice(split+1).trim();
      if (/^authorization$/i.test(key)) { if(authType!=='none')throw problem('Configure requests with several credentials in a connection first.'); if (/^Bearer /i.test(value)) { authType='bearer'; secret=value.slice(7); } else if (/^Basic /i.test(value)) { authType='basic_encoded'; secret=value.slice(6); } else throw problem('Choose this authorization type manually.'); }
      else if (/api.?key|token|secret/i.test(key)) { if(authType!=='none')throw problem('Configure requests with several credentials in a connection first.'); authType='api_key'; secret=value; credentialHeader=key; }
      else if (/cookie/i.test(key)) throw problem('Use an API credential instead of a copied browser cookie.');
      else headers[key] = value;
    } else if (['-d','--data','--data-raw','--data-binary','--json'].includes(word)) {
      const value = words.shift() || ''; if (value.startsWith('@')) throw problem('Paste the request body instead of a local file reference.');
      rawBody=value;if(word==='--json')jsonBody=true;
      if (method === 'GET') method = 'POST';
    } else if (['-u','--user'].includes(word)) { if(authType!=='none')throw problem('Configure requests with several credentials in a connection first.'); authType='basic'; secret=words.shift() || ''; }
    else if (['--url'].includes(word)) url = words.shift() || '';
    else if (['-s','--silent','--compressed','--location','-L','--fail','-f','--show-error','-S'].includes(word)) continue;
    else if (word.startsWith('-')) throw problem(`Set the ${word} option manually after importing.`);
    else if (!url) url = word; else throw problem('Paste one request at a time.');
  }
  let parsed; try { parsed = new URL(url); } catch { throw problem('The request needs a valid HTTPS URL.'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw problem('Use an HTTPS API URL without credentials in the address.');
  for (const [key,value] of [...parsed.searchParams]) if (/api.?key|token|secret|password/i.test(key)) { if(authType!=='none')throw problem('Configure requests with several credentials in a connection first.'); authType='query_key'; secret=value; credentialHeader=key; parsed.searchParams.delete(key); }
  const headerType=Object.entries(headers).find(([key])=>key.toLowerCase()==='content-type')?.[1];
  let bodyType='json',contentType;
  if(rawBody!==undefined) {
    if(jsonBody||headerType?.includes('json')){try{body=JSON.parse(rawBody);}catch{throw problem('The JSON request body is invalid.');}}
    else{body=rawBody;bodyType='raw';contentType=headerType || 'application/x-www-form-urlencoded';if(contentType.includes('application/x-www-form-urlencoded')&&/^[^=&]+=[\s\S]*/.test(rawBody)){const form=new URLSearchParams(rawBody);body={};for(const key of new Set(form.keys())){const values=form.getAll(key);body[key]=values.length>1?values:values[0];}bodyType='form';}}
  }
  if(body&&typeof body==='object') {
    const credentials=[];
    const find=(object,path=[])=>{for(const [key,value] of Object.entries(object)){if(['__proto__','constructor','prototype'].includes(key))throw problem('Use ordinary field names in this request.');if(/^(api[_-]?key|access[_-]?token|token|password|secret|client_secret)$/i.test(key)&&typeof value==='string'&&value)credentials.push({path:[...path,key],value});else if(value&&typeof value==='object')find(value,[...path,key]);}};
    find(body);
    if(credentials.length>1||credentials.length&&authType!=='none')throw problem('This request contains several credentials. Configure its authentication in a connection first.');
    if(credentials.length){const credential=credentials[0];authType='body_key';secret=credential.value;credentialHeader=credential.path.join('.');let parent=body;for(const key of credential.path.slice(0,-1))parent=parent[key];delete parent[credential.path.at(-1)];}
  }
  return { bodyType,contentType,name:`${method} ${parsed.pathname}`, method, path:parsed.pathname + parsed.search, headers:redact(headers), body, baseUrl:parsed.origin, authType, secret, credentialHeader };
}
export {parseOpenApi} from './openapi';
export function validateAction(action) {
  validateAsyncJob(action);validateBilling(action.billing);
  if (!String(action.name || '').trim()) throw problem('Name this action.');
  if (!['GET','POST','PUT','PATCH','DELETE','HEAD'].includes(action.method)) throw problem('Choose a request method.');
  if (!String(action.path || '').startsWith('/') || String(action.path).startsWith('//')) throw problem('Enter a path beginning with /.');
  const names=new Set();
  for(const input of action.inputs || []) {if(!/^[\w-]{1,100}$/.test(input.name)||['__proto__','constructor','prototype'].includes(input.name)||names.has(input.name)||!['query','path','body','header'].includes(input.location)||['__proto__','constructor','prototype'].includes(input.targetName))throw problem('Check the action input fields.');validateInputOptions(input.options);names.add(input.name);}
  if ((action.inputs || []).length > 100) throw problem('Use at most 100 input fields.');
  return action;
}
export function actionRequest(action, values = {}) {
  const request = { method:action.method,path:action.path,headers:{ ...action.headers },query:{},body:action.body };
  for (const input of action.inputs || []) {
    const value = values[input.name]===undefined?input.default:values[input.name],target=input.targetName || input.name;
    if (value === undefined && input.required) throw problem(`Enter ${input.name}.`);
    if (value === undefined) continue;
    if(value===null){if(!input.nullable)throw problem(`${input.name} cannot be empty.`);}else {
    if (input.type === 'boolean' && typeof value !== 'boolean') throw problem(`${input.name} needs true or false.`);
    if (['number','integer'].includes(input.type) && (typeof value !== 'number' || !Number.isFinite(value) || input.type === 'integer' && !Number.isInteger(value))) throw problem(`${input.name} needs a number.`);
    if (input.type === 'array' && !Array.isArray(value)) throw problem(`${input.name} needs a list.`);
    if (input.type === 'object' && (!value || typeof value !== 'object' || Array.isArray(value))) throw problem(`${input.name} needs an object.`);
    if(input.type==='string'&&typeof value!=='string')throw problem(`${input.name} needs text.`);
    }
    if(input.enum&&!input.enum.some(option=>Object.is(option,value)))throw problem(`Choose a listed value for ${input.name}.`);
    if (input.location === 'path') request.path = request.path.replaceAll(`{${target}}`,encodeURIComponent(String(value)));
    else if (input.location === 'query') request.query[target] = value;
    else if (input.location === 'header') request.headers[target] = value;
    else if(input.wholeBody)request.body=value;
    else request.body = { ...(request.body && typeof request.body === 'object' ? request.body : {}),[target]:value };
  }
  if(action.bodyRequired&&request.body===undefined){if(action.bodySchema?.type==='object')request.body={};else throw problem('Enter this action’s request body.');}
  if(request.body&&typeof request.body==='object'&&!Array.isArray(request.body))for(const key of action.bodySchema?.required || [])if(!action.bodySchema?.properties?.[key]?.readOnly&&!Object.hasOwn(request.body,key))throw problem(`Enter ${key}.`);
  if (/\{[^}]+\}/.test(request.path)) throw problem('Fill in the address fields for this action.');
  return request;
}
export function consequentialRequest(config) {
  if(config.billing?.mode==='response'||config.billing?.mode==='fixed'&&config.billing.fixedCostCents>0)return true;
  if(Number(config.maxCostCents)>0)return true;
  if (['credits','purchase','message','write'].includes(config.effect)) return true;
  return !['GET','HEAD'].includes(String(config.method || 'GET').toUpperCase());
}
