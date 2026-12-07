import 'server-only';
import {createHash,randomBytes} from 'node:crypto';
import {getWorkFlowSql} from '@/lib/workflow-platform/db';
import {getConnection,encryptSecret,decryptSecret} from './store';
import {requestConnection} from './network';
import {oauthTokenRequest,mergeOAuthToken} from './oauth-config';
import {problem} from './definition';
function owner(connection,actor) {if(String(connection.owner_id)!==String(actor.id)&&!actor.isOwner)throw problem('Only this account’s owner can reconnect it.',403);}
async function exchange(config,grant) {
  const request=oauthTokenRequest(config,grant);
  const result=await requestConnection(request.connection,request.request);
  return mergeOAuthToken(config,result.data);
}
export async function resolveOAuthConnection(connection) {
  if(connection.auth_type!=='oauth2')return connection;
  const config=JSON.parse(connection.secret),sql=getWorkFlowSql();
  if(!config.tokenHeader&&connection.credential_header&&connection.credential_header!=='X-API-Key')config.tokenHeader=connection.credential_header;
  if(config.accessToken&&(!config.expiresAt||config.expiresAt>Date.now()+30000))return {...connection,auth_type:config.tokenHeader?'api_key':'bearer',credential_header:config.tokenHeader || connection.credential_header,secret:config.accessToken};
  if(config.grantType==='authorization_code'&&!config.refreshToken)throw problem('Reconnect this account before continuing.');
  const [claimed]=await sql`UPDATE automation_connections SET oauth_refresh_until=now()+interval '30 seconds' WHERE id=${connection.id} AND secret_encrypted=${connection.secret_encrypted} AND (oauth_refresh_until IS NULL OR oauth_refresh_until<now()) RETURNING id`;
  if(!claimed){
    const [latest]=await sql`SELECT secret_encrypted FROM automation_connections WHERE id=${connection.id}`;
    const token=latest?JSON.parse(decryptSecret(latest.secret_encrypted)):null;
    if(token?.accessToken&&(!token.expiresAt||token.expiresAt>Date.now()+30000))return {...connection,auth_type:token.tokenHeader||config.tokenHeader?'api_key':'bearer',credential_header:token.tokenHeader || config.tokenHeader || connection.credential_header,secret:token.accessToken};
    return {waiting:true};
  }
  try {
    const grant=config.refreshToken?{grant_type:'refresh_token',refresh_token:config.refreshToken}:{grant_type:'client_credentials',...(config.scope?{scope:config.scope}:{})};
    const token=await exchange(config,grant);
    const rows=await sql`UPDATE automation_connections SET secret_encrypted=${encryptSecret(JSON.stringify(token))},status='connected',oauth_refresh_until=NULL WHERE id=${connection.id} AND secret_encrypted=${connection.secret_encrypted} RETURNING id`;
    if(!rows.length)return {waiting:true};
    return {...connection,auth_type:token.tokenHeader||config.tokenHeader?'api_key':'bearer',credential_header:token.tokenHeader || config.tokenHeader || connection.credential_header,secret:token.accessToken};
  } catch {
    await sql`UPDATE automation_connections SET status='needs_reconnect',oauth_refresh_until=NULL WHERE id=${connection.id} AND secret_encrypted=${connection.secret_encrypted}`;
    throw problem('This account could not refresh its access. Reconnect it before resuming.');
  }
}
export async function beginOAuth(id,actor,origin) {
  const connection=await getConnection(id,actor);owner(connection,actor);
  if(connection.auth_type!=='oauth2')throw problem('Choose an OAuth connection.');
  const config=JSON.parse(connection.secret);
  if(config.grantType!=='authorization_code') {const resolved=await resolveOAuthConnection(connection);if(resolved.waiting)throw problem('This connection is refreshing. Try again shortly.',409);return {connected:true};}
  const verifier=randomBytes(48).toString('base64url'),state=randomBytes(32).toString('base64url'),redirectUri=new URL('/api/dashboard/automations/oauth/callback/',origin).toString();
  const url=new URL(config.authorizationUrl);url.searchParams.set('response_type','code');url.searchParams.set('client_id',config.clientId);url.searchParams.set('redirect_uri',redirectUri);url.searchParams.set('state',state);url.searchParams.set('code_challenge_method','S256');url.searchParams.set('code_challenge',createHash('sha256').update(verifier).digest('base64url'));if(config.scope)url.searchParams.set('scope',config.scope);
  await getWorkFlowSql()`UPDATE automation_connections SET oauth_state_hash=${createHash('sha256').update(state).digest('hex')},oauth_state_expires=now()+interval '10 minutes',oauth_state_actor=${String(actor.id)},oauth_pending_encrypted=${encryptSecret(JSON.stringify({verifier,redirectUri}))} WHERE id=${id}`;
  return {url:url.toString()};
}
export async function finishOAuth(actor,{state,code}) {
  if(!state||!code||state.length>200||code.length>4000)throw problem('The connection response is incomplete.');
  const sql=getWorkFlowSql();
  const [row]=await sql`UPDATE automation_connections SET oauth_state_hash=NULL,oauth_state_expires=NULL WHERE oauth_state_hash=${createHash('sha256').update(state).digest('hex')} AND oauth_state_actor=${String(actor.id)} AND oauth_state_expires>now() RETURNING *`;
  if(!row)throw problem('This connection request expired. Start it again.');
  owner(row,actor);
  const config=JSON.parse(decryptSecret(row.secret_encrypted)),pending=JSON.parse(decryptSecret(row.oauth_pending_encrypted));
  try {
    const token=await exchange(config,{grant_type:'authorization_code',code,redirect_uri:pending.redirectUri,code_verifier:pending.verifier});
    const rows=await sql`UPDATE automation_connections SET secret_encrypted=${encryptSecret(JSON.stringify(token))},status='connected',oauth_pending_encrypted=NULL WHERE id=${row.id} AND secret_encrypted=${row.secret_encrypted} RETURNING id`;
    if(!rows.length)throw problem('The account settings changed. Connect it again.');
    return {id:row.id};
  } catch {
    await sql`UPDATE automation_connections SET status='needs_reconnect',oauth_pending_encrypted=NULL WHERE id=${row.id}`;
    throw problem('This account could not be connected. Check its OAuth settings.');
  }
}
