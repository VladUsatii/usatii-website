import 'server-only';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { Agent, fetch } from 'undici';
import { requestContent,responseContent } from './content';
import {responseCost,validateBilling} from './billing';
import {signApiRequest} from './signing';
import { consequentialRequest } from './connectors';
import { problem,hideKnownSecrets } from './definition';
export function publicAddress(address) {
  if (isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && [0, 168].includes(b) || a === 100 && b >= 64 && b <= 127 || a >= 224 || a === 198 && [18, 19].includes(b));
  }
  // Reject mapped addresses and all non-global IPv6 ranges.
  return isIP(address) === 6 && /^2[0-9a-f]{3}:/i.test(address) && !/^2001:(?:db8|0):/i.test(address);
}
export async function requestConnection(connection, config, { operationId, runId, test = false } = {}) {
  validateBilling(config.billing);
  const base = new URL(connection.base_url), url = new URL(config.path || '', base);
  if (url.protocol !== 'https:' || url.origin !== base.origin || url.username || url.password) throw problem('Requests must use this connection’s HTTPS address.');
  for (const [key, value] of Object.entries(config.query || {})) url.searchParams.set(key, String(value));
  const addresses = await lookup(url.hostname, { all: true });
  if (!addresses.length || addresses.some(entry => !publicAddress(entry.address))) throw problem('Use a public API address.');
  const headers = { accept: 'application/json' };
  for (const [key, value] of Object.entries(config.headers || {})) {
    if (/^(host|authorization|cookie|connection|content-length|transfer-encoding|keep-alive|trailer|upgrade|forwarded|proxy-|x-forwarded)/i.test(key)) throw problem('Authentication headers belong in the connection.');
    headers[key.toLowerCase()] = String(value);
  }
  if (connection.auth_type === 'bearer') headers.authorization = `Bearer ${connection.secret}`;
  if (connection.auth_type === 'basic') headers.authorization = `Basic ${Buffer.from(connection.secret).toString('base64')}`;
  if (connection.auth_type === 'basic_encoded') headers.authorization = `Basic ${connection.secret}`;
  if (connection.auth_type === 'api_key') headers[(connection.credential_header || 'X-API-Key').toLowerCase()] = connection.secret;
  if (connection.auth_type === 'query_key') url.searchParams.set(connection.credential_header,connection.secret);
  const method = String(config.method || 'GET').toUpperCase();
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].includes(method)) throw problem('Choose a supported request method.');
  if((config.allowNotFound===true||config.allowForbidden===true)&&!['GET','HEAD'].includes(method))throw problem('Missing-record handling requires a GET or HEAD request.');
  if (config.idempotencyHeader && operationId) {
    if (!/^[a-zA-Z0-9-]{1,80}$/.test(config.idempotencyHeader)||/^(host|authorization|cookie|connection|content-length|content-type|transfer-encoding|keep-alive|trailer|upgrade|forwarded|proxy-|x-forwarded)/i.test(config.idempotencyHeader)) throw problem('Enter a valid idempotency header.');
    headers[config.idempotencyHeader] = `${runId}:${operationId}`;
  }
  if(connection.auth_type==='body_key') {
    if(['GET','HEAD'].includes(method))throw problem('This connection inserts its credential in a request body.');
    const body=structuredClone(config.body || {}),parts=connection.credential_header.split('.');let parent=body;
    for(const part of parts.slice(0,-1)){if(['__proto__','constructor','prototype'].includes(part))throw problem('Choose a safe credential body field.');if(!parent[part]||typeof parent[part]!=='object')parent[part]={};parent=parent[part];}
    if(['__proto__','constructor','prototype'].includes(parts.at(-1)))throw problem('Choose a safe credential body field.');parent[parts.at(-1)]=connection.secret;config={...config,body};
  }
  const content=['GET','HEAD'].includes(method)?{body:undefined}:requestContent({...config,contentType:config.contentType || headers['content-type']});
  if(content.contentType)headers['content-type']=content.contentType;
  const signedHeaders=connection.auth_type==='hmac'?signApiRequest(connection.secret,connection.signing,{method,url,body:content.body}):{};
  Object.assign(headers,signedHeaders);
  // Pin the checked result. A second DNS resolution must not bypass the check.
  const dispatcher = new Agent({ connect: { lookup: (_host, options, callback) => options.all ? callback(null, addresses) : callback(null, addresses[0].address, addresses[0].family) } });
  let accepted=false,observedCost;
  try {
    const response = await fetch(url, { method, headers, body:content.body, redirect: 'error', dispatcher, signal: AbortSignal.timeout(Math.min(Math.max(Number(config.timeoutSeconds) || 30, 1), 60) * 1000) });
    accepted=response.ok;observedCost=responseCost(config,undefined);
    const reader = response.body?.getReader(); let length = 0; const chunks = [];
    if (reader) while (true) { const chunk = await reader.read(); if (chunk.done) break; length += chunk.value.length; if (length > 2_000_000) { await reader.cancel(); throw problem('This response is too large. Request fewer records.'); } chunks.push(Buffer.from(chunk.value)); }
    const bytes=Buffer.concat(chunks);
    let data;try{data=hideKnownSecrets(responseContent(bytes,config.responseType || 'auto',response.headers.get('content-type') || ''),[connection.secret,headers.authorization,headers.authorization?.split(' ').at(-1),encodeURIComponent(connection.secret || ''),signedHeaders[(connection.signing?.signatureHeader || 'X-Signature').toLowerCase()]]);}catch(error){if(response.ok)throw error;}
    observedCost=responseCost(config,data);
    if(response.status===403&&config.allowForbidden===true)return {status:403,requestId:response.headers.get('x-request-id'),data:null,unavailable:true,cost:observedCost,test};
    if(response.status===404&&config.allowNotFound===true)return {status:404,requestId:response.headers.get('x-request-id'),data:null,notFound:true,cost:observedCost,test};
    if (!response.ok) throw Object.assign(new Error('Provider request failed'), { safeMessage: response.status === 403 ? 'The provider denied access to this record. Restore its permissions, then resume the run.' : response.status === 401 ? 'Reconnect this account, then resume the run.' : response.status === 429 ? 'The provider is busy. Wait, then resume this run.' : 'The provider could not complete this request. Check the action settings.', status: response.status, retryAfter:Math.min(3600,Math.max(1,Number(response.headers.get('retry-after')) || 5)),cost:observedCost,retryable:[429,502,503,504].includes(response.status) && (!consequentialRequest(config) || Boolean(config.idempotencyHeader)), uncertain: consequentialRequest(config) && response.status >= 500 && !config.idempotencyHeader });
    if (typeof config.body?.query === 'string' && Array.isArray(data?.errors) && data.errors.length) {
      const partial=Boolean(data.data && Object.values(data.data).some(value=>value!==null));
      throw Object.assign(new Error('GraphQL request failed'),{status:400,providerRejected:!partial,
        safeMessage:partial?'The API returned partial data and errors. Review the provider before continuing.':'The API rejected this GraphQL request. Check the query and field mappings.',
        uncertain:partial && consequentialRequest(config)});
    }
    return { status: response.status, requestId: response.headers.get('x-request-id'), data, cost:observedCost, test };
  } catch (error) {
    if(observedCost)error.cost=observedCost;
    if(accepted&&!error.providerRejected&&consequentialRequest(config)&&!config.idempotencyHeader)throw Object.assign(new Error('Accepted request result is unreadable'),{uncertain:true,cost:observedCost,safeMessage:'The provider accepted this request, but its result could not be read. Review it before continuing.'});
    if (error.safeMessage || error.status === 400) throw error;
    throw Object.assign(new Error('Request interrupted'), { safeMessage: 'The request was interrupted. Check whether it finished before trying again.', uncertain: consequentialRequest(config) && !config.idempotencyHeader,retryable:!consequentialRequest(config)||Boolean(config.idempotencyHeader),retryAfter:5,cost:observedCost });
  } finally { await dispatcher.close().catch(()=>{}); }
}
