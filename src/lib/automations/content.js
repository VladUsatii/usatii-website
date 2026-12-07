import { XMLParser,XMLValidator } from 'fast-xml-parser';
import {problem} from './definition';
export function requestContent(config) {
  if(config.body===undefined&&!config.files?.length)return {body:undefined};
  switch(config.bodyType || 'json') {
    case 'json':return {body:JSON.stringify(config.body),contentType:'application/json'};
    case 'raw':if(typeof config.body!=='string')throw problem('Enter text for the raw request body.');return {body:config.body,contentType:config.contentType || 'text/plain'};
    case 'form': {
      if(!config.body||typeof config.body!=='object'||Array.isArray(config.body))throw problem('Use named fields for a form body.');
      const body=new URLSearchParams();for(const [key,value] of Object.entries(config.body))for(const entry of Array.isArray(value)?value:[value])body.append(key,entry&&typeof entry==='object'?JSON.stringify(entry):String(entry));
      return {body:body.toString(),contentType:'application/x-www-form-urlencoded'};
    }
    case 'multipart': {
      const body=new FormData();
      for(const [key,value] of Object.entries(config.body || {}))for(const entry of Array.isArray(value)?value:[value])body.append(key,entry&&typeof entry==='object'?JSON.stringify(entry):String(entry));
      if((config.files || []).length>10)throw problem('Send at most ten files in a request.');
      for(const file of config.files || []) {
        if(!file.field||!/^[A-Za-z0-9+/]*={0,2}$/.test(String(file.base64 || ''))||String(file.base64).length>1_400_000)throw problem('Choose a valid file smaller than 1 MB.');
        const name=String(file.name || 'file').replace(/[\\/\r\n]/g,'_').slice(0,150);
        body.append(file.field,new Blob([Buffer.from(file.base64,'base64')],{type:file.mimeType || 'application/octet-stream'}),name);
      }
      return {body};
    }
    default:throw problem('Choose a supported request body type.');
  }
}
export function parseCsv(text) {
  const rows=[];let row=[],cell='',quoted=false,started=false;
  for(let index=0;index<text.length;index++) {
    const char=text[index];if(char!=='\r'&&char!=='\n')started=true;
    if(char==='"') {if(quoted&&text[index+1]==='"'){cell+='"';index++;}else if(quoted||cell==='')quoted=!quoted;else throw problem('The API returned invalid CSV.');}
    else if(char===','&&!quoted){row.push(cell);cell='';}
    else if((char==='\n'||char==='\r')&&!quoted){if(char==='\r'&&text[index+1]==='\n')index++;if(started||row.length){row.push(cell);rows.push(row);}row=[];cell='';started=false;}
    else cell+=char;
  }
  if(quoted)throw problem('The API returned an unfinished CSV field.');
  if(started||cell!==''||row.length){row.push(cell);rows.push(row);}
  if(!rows.length)return [];
  const headers=rows.shift().map((value,index)=>index===0?value.replace(/^\uFEFF/,''):value);
  if(new Set(headers).size!==headers.length||headers.some(value=>['__proto__','constructor','prototype'].includes(value)))throw problem('The CSV field names must be unique.');
  return rows.map(row=>{if(row.length!==headers.length)throw problem('The CSV columns do not match the header.');return Object.fromEntries(headers.map((header,index)=>[header,row[index]]));});
}
export function responseContent(bytes,format='auto',contentType='') {
  if(format==='auto')format=contentType.includes('json')?'json':contentType.includes('xml')?'xml':contentType.includes('csv')?'csv':contentType.startsWith('text/')?'text':'file';
  if(format==='file')return {base64:Buffer.from(bytes).toString('base64'),mimeType:contentType || 'application/octet-stream',size:bytes.length};
  const text=Buffer.from(bytes).toString('utf8');
  if(format==='text')return text;
  if(format==='csv')return parseCsv(text);
  if(format==='json'){if(!text.trim())return null;try{return JSON.parse(text);}catch{throw problem('The API returned invalid JSON.');}}
  if(format==='xml') {
    if(/<!DOCTYPE|<!ENTITY/i.test(text)||XMLValidator.validate(text)!==true)throw problem('The API returned unsupported or invalid XML.');
    return new XMLParser({ignoreAttributes:false,parseTagValue:false,parseAttributeValue:false,processEntities:false}).parse(text);
  }
  throw problem('Choose a supported response format.');
}
