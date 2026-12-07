import {problem} from './definition';
export function oauthConfig(input) {
  const config={grantType:input.grantType || 'client_credentials',clientId:String(input.clientId || '').trim(),clientSecret:String(input.clientSecret || ''),tokenUrl:String(input.tokenUrl || ''),authorizationUrl:String(input.authorizationUrl || ''),scope:String(input.scope || '').trim(),clientAuthentication:input.clientAuthentication || 'basic'};
  if(!['client_credentials','authorization_code'].includes(config.grantType)||!config.clientId||!config.clientSecret)throw problem('Enter an OAuth client ID and client secret.');
  if(input.tokenHeader) {
    if(!/^[A-Za-z][A-Za-z0-9-]{0,79}$/.test(input.tokenHeader)||/^(host|cookie|content-length|connection|transfer-encoding|proxy-|x-forwarded)/i.test(input.tokenHeader))throw problem('Choose a safe access token header.');
    config.tokenHeader=input.tokenHeader;
  }
  if(!['basic','body'].includes(config.clientAuthentication))throw problem('Choose client authentication.');
  for(const endpoint of [config.tokenUrl,...(config.grantType==='authorization_code'?[config.authorizationUrl]:[])]) {
    let url;try{url=new URL(endpoint);}catch{throw problem('Enter valid OAuth endpoint addresses.');}
    if(url.protocol!=='https:'||url.username||url.password||url.hash)throw problem('Use HTTPS OAuth endpoints without embedded credentials.');
  }
  return config;
}
export function oauthTokenRequest(config,grant) {
  const url=new URL(config.tokenUrl),body={...grant};
  let authType='none',secret='';
  if(config.clientAuthentication==='body'){body.client_id=config.clientId;body.client_secret=config.clientSecret;}
  else {const encoded=value=>new URLSearchParams({v:value}).toString().slice(2);authType='basic';secret=`${encoded(config.clientId)}:${encoded(config.clientSecret)}`;}
  return {connection:{base_url:url.origin,auth_type:authType,secret},request:{path:url.pathname+url.search,method:'POST',bodyType:'form',body,responseType:'json',timeoutSeconds:20}};
}
export function mergeOAuthToken(config,response,now=Date.now()) {
  if(!response||typeof response.access_token!=='string'||!response.access_token.trim()||response.token_type&&String(response.token_type).toLowerCase()!=='bearer')throw problem('The OAuth service did not return a valid bearer token.');
  const lifetime=Number(response.expires_in);
  return {...config,accessToken:response.access_token,refreshToken:response.refresh_token || config.refreshToken || null,expiresAt:Number.isFinite(lifetime)&&lifetime>0?now+lifetime*1000:null};
}
