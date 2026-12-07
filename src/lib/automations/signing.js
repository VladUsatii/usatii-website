import 'server-only';
import {createHmac,createHash} from 'node:crypto';
import {validateSigning} from './signing-config';
import {problem} from './definition';
export function signApiRequest(secret,settings,{method,url,body},now=Date.now()) {
  const config=validateSigning(settings);
  if(body!==undefined&&typeof body!=='string')throw problem('Signed requests support JSON, text, and form bodies.');
  if(config.sortQuery)url.searchParams.sort();
  let key=secret;
  if(config.keyEncoding==='hex') {if(!/^(?:[a-f0-9]{2})+$/i.test(secret))throw problem('Enter a valid hexadecimal signing key.');key=Buffer.from(secret,'hex');}
  if(config.keyEncoding==='base64') {if(!/^[A-Za-z0-9+/]+={0,2}$/.test(secret)||Buffer.from(secret,'base64').toString('base64').replace(/=+$/,'')!==secret.replace(/=+$/,''))throw problem('Enter a valid base64 signing key.');key=Buffer.from(secret,'base64');}
  const timestamp=config.timestampFormat==='milliseconds'?String(now):config.timestampFormat==='iso'?new Date(now).toISOString():config.timestampFormat==='http'?new Date(now).toUTCString():String(Math.floor(now/1000));
  const values={method,path:url.pathname,query:url.search.slice(1),pathAndQuery:url.pathname+url.search,body:body ?? '',bodySha256:createHash('sha256').update(body ?? '').digest('hex'),timestamp,keyId:config.keyId};
  const canonical=config.template.replace(/\{(method|path|query|pathAndQuery|body|bodySha256|timestamp|keyId)\}/g,(_,name)=>values[name]);
  const signature=config.prefix+createHmac(config.algorithm,key).update(canonical).digest(config.encoding);
  const headers={[config.signatureHeader.toLowerCase()]:signature};
  if(config.timestampHeader)headers[config.timestampHeader.toLowerCase()]=timestamp;
  if(config.keyIdHeader)headers[config.keyIdHeader.toLowerCase()]=config.keyId;
  if(config.bodyHashHeader)headers[config.bodyHashHeader.toLowerCase()]=values.bodySha256;
  return headers;
}
