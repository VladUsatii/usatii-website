import {problem} from './definition';
export const SIGNING_DEFAULTS={version:1,algorithm:'sha256',encoding:'hex',keyEncoding:'utf8',signatureHeader:'X-Signature',timestampHeader:'X-Timestamp',timestampFormat:'seconds',template:'{method}\n{pathAndQuery}\n{timestamp}\n{bodySha256}',prefix:'',keyId:'',keyIdHeader:'',bodyHashHeader:'',sortQuery:false};
const blocked=/^(host|cookie|content-length|content-type|connection|transfer-encoding|keep-alive|trailer|upgrade|forwarded|proxy-|x-forwarded)/i;
export function validateSigning(settings={}) {
  const config={...SIGNING_DEFAULTS,...settings};
  if(config.version!==1||!['sha256','sha512'].includes(config.algorithm)||!['hex','base64'].includes(config.encoding)||!['utf8','hex','base64'].includes(config.keyEncoding)||!['seconds','milliseconds','iso','http'].includes(config.timestampFormat))throw problem('Choose supported request signing settings.');
  const names=new Set();
  for(const name of ['signatureHeader','timestampHeader','keyIdHeader','bodyHashHeader']) {
    const header=config[name];if(!header&&name!=='signatureHeader')continue;
    if(typeof header!=='string'||!/^[A-Za-z][A-Za-z0-9-]{0,79}$/.test(header)||blocked.test(header)||names.has(header.toLowerCase()))throw problem('Choose distinct signing headers that do not change network routing.');names.add(header.toLowerCase());
  }
  if(typeof config.template!=='string'||!config.template||config.template.length>4000||/\{([^{}]+)\}/g.test(config.template.replace(/\{(method|path|query|pathAndQuery|body|bodySha256|timestamp|keyId)\}/g,'')))throw problem('Choose supported signing fields in the signing template.');
  for(const name of ['prefix','keyId'])if(typeof config[name]!=='string'||config[name].length>200||/[\r\n]/.test(config[name]))throw problem('Enter a short signing prefix and account ID without line breaks.');
  return config;
}
