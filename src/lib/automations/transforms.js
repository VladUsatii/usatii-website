import { problem, readPath } from './definition.js';

export const TRANSFORMS = [
  ['fields','Set fields'],['template','Compose text'],['record_text','Format a record as text'],['json_encode','Convert to JSON text'],['json_decode','Read JSON text'],['trim','Remove extra spaces'],['lowercase','Lowercase'],['uppercase','Uppercase'],
  ['replace','Replace text'],['number','Convert to number'],['boolean','Convert to true / false'],
  ['default','Use a default for missing data'],['lookup','Look up a value'],['split','Split text'],['join','Join a list'],
  ['pick','Keep object fields'],['omit','Remove object fields'],['merge','Combine objects'],
  ['pluck','Get a field from each item'],['unique','Remove repeated items'],['sort','Sort a list'],['slice','Take part of a list'],['flatten','Flatten a list'],
  ['math','Calculate a number'],['date','Convert a date'],['date_add','Add time to a date'],
];
export const DATE_OUTPUT_FORMATS = ['MMMM','MMM','yyyy','MM','dd'];
export const DATE_FORMATS = ['iso','unix_seconds','unix_milliseconds','yyyy-MM-dd','MM/dd/yyyy','dd/MM/yyyy','yyyy-MM-dd HH:mm:ss','MM/dd/yyyy HH:mm:ss','dd/MM/yyyy HH:mm:ss'];
const MAX_ITEMS = 10000;
const safeKey = key => !['__proto__','constructor','prototype'].includes(key);
function list(value) { if(!Array.isArray(value)||value.length>MAX_ITEMS)throw problem('Choose a list with at most 10,000 items.');return value; }
function object(value) { if(!value||typeof value!=='object'||Array.isArray(value))throw problem('Choose an object.');return value; }
function numeric(value) {
  if(typeof value==='number'&&Number.isFinite(value))return value;
  if(typeof value==='string'&&/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) { const result=Number(value);if(Number.isFinite(result))return result; }
  throw problem('This value is not a number.');
}
function zoneParts(epoch,timezone) {
  let parts;
  try { parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date(epoch)).map(part=>[part.type,part.value])); }
  catch {throw problem('Choose a valid date and time zone.');}
  return {year:Number(parts.year),month:Number(parts.month),day:Number(parts.day),hour:Number(parts.hour),minute:Number(parts.minute),second:Number(parts.second)};
}
function civilEpoch(parts) {
  const result=new Date(0);result.setUTCFullYear(parts.year,parts.month-1,parts.day);result.setUTCHours(parts.hour,parts.minute,parts.second,0);
  if(result.getUTCFullYear()!==parts.year||result.getUTCMonth()!==parts.month-1||result.getUTCDate()!==parts.day||result.getUTCHours()!==parts.hour||result.getUTCMinutes()!==parts.minute||result.getUTCSeconds()!==parts.second)throw problem('Enter a real calendar date and time.');
  return result.getTime();
}
function localEpoch(parts,timezone,ambiguity='earlier') {
  const naive=civilEpoch(parts),offsets=new Set();
  for(const delta of [-86400000,0,86400000]) {const sample=naive+delta;offsets.add(civilEpoch(zoneParts(sample,timezone))-sample);}
  const candidates=[...offsets].map(offset=>naive-offset).filter(epoch=>Object.entries(parts).every(([key,value])=>zoneParts(epoch,timezone)[key]===value)).sort((a,b)=>a-b);
  if(!candidates.length)throw problem('This local time does not exist because the clock changes. Choose another time.');
  if(ambiguity==='reject'&&candidates.length>1)throw problem('This time happens twice when the clock changes. Choose the earlier or later time.');
  return ambiguity==='later'?candidates.at(-1):candidates[0];
}
export function parseAutomationDate(value,{inputFormat='iso',timezone='UTC',ambiguity='earlier'}={}) {
  if(!DATE_FORMATS.includes(inputFormat))throw problem('Choose a supported date format.');
  zoneParts(0,timezone);
  if(inputFormat==='unix_seconds'||inputFormat==='unix_milliseconds') {const epoch=numeric(value)*(inputFormat==='unix_seconds'?1000:1);if(!Number.isFinite(epoch)||Math.abs(epoch)>8640000000000000)throw problem('Enter a valid timestamp.');return epoch;}
  if(typeof value!=='string')throw problem('Choose a date value.');
  if(inputFormat==='iso') {
    const found=value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/);
    if(!found)throw problem('Use an ISO date with seconds and a time zone, or choose its input format.');
    const [,year,month,day,hour,minute,second,,offset]=found;civilEpoch({year:+year,month:+month,day:+day,hour:+hour,minute:+minute,second:+second});
    if(offset!=='Z'&&(Number(offset.slice(1,3))>23||Number(offset.slice(4))>59))throw problem('Enter a valid time-zone offset.');
    const epoch=Date.parse(value);if(!Number.isFinite(epoch))throw problem('Enter a valid ISO date.');return epoch;
  }
  const dateTime=inputFormat.includes('HH'),format=inputFormat.split(' ')[0],separator=format.includes('/')?'/':'-',order=format.split(separator);
  const found=value.match(dateTime?/^(\d{1,4})[-/](\d{1,2})[-/](\d{1,4}) (\d{2}):(\d{2}):(\d{2})$/:/^(\d{1,4})[-/](\d{1,2})[-/](\d{1,4})$/);
  if(!found||value.split(' ')[0]!==[found[1],found[2],found[3]].join(separator))throw problem('The date does not match its selected format.');
  const values=Object.fromEntries(order.map((token,index)=>[token,found[index+1]]));
  if(values.yyyy.length!==4||values.MM.length!==2||values.dd.length!==2)throw problem('Use four digits for the year and two for the month and day.');
  return localEpoch({year:+values.yyyy,month:+values.MM,day:+values.dd,hour:+(found[4] || 0),minute:+(found[5] || 0),second:+(found[6] || 0)},timezone,ambiguity);
}
export function formatAutomationDate(epoch,{outputFormat='iso',outputTimezone='UTC'}={}) {
  if(![...DATE_FORMATS,...DATE_OUTPUT_FORMATS].includes(outputFormat)||!Number.isFinite(epoch))throw problem('Choose a valid date and output format.');
  if(outputFormat==='iso')return new Date(epoch).toISOString();
  if(outputFormat==='unix_seconds')return epoch/1000;
  if(outputFormat==='unix_milliseconds')return epoch;
  if(['MMMM','MMM'].includes(outputFormat))return new Intl.DateTimeFormat('en-US',{month:outputFormat==='MMMM'?'long':'short',timeZone:outputTimezone}).format(new Date(epoch));
  const parts=zoneParts(epoch,outputTimezone),values={yyyy:String(parts.year).padStart(4,'0'),MM:String(parts.month).padStart(2,'0'),dd:String(parts.day).padStart(2,'0'),HH:String(parts.hour).padStart(2,'0'),mm:String(parts.minute).padStart(2,'0'),ss:String(parts.second).padStart(2,'0')};
  return outputFormat.replace(/yyyy|MM|dd|HH|mm|ss/g,token=>values[token]);
}
export function transform(config) {
  const apply=value=>{
    let result=transformValue({...config,value});
    if(config.operation==='split') {
      if(result.length>MAX_ITEMS)throw problem('Use at most 10,000 split results.');
      if(config.splitResult==='fields')result=Object.fromEntries(result.map((entry,index)=>[`Item ${index+1}`,entry]));
      else if(config.splitResult==='first')result=result[0] ?? '';
      else if(config.splitResult==='last')result=result.at(-1) ?? '';
    }
    return result;
  };
  if(config.eachItem&&Array.isArray(config.value)&&config.value.length>MAX_ITEMS)throw problem('Use at most 10,000 transform items.');
  const result=config.eachItem&&Array.isArray(config.value)?config.value.map(apply):apply(config.value);
  return config.outputField==='output'?{output:result}:result;
}
function transformValue(config) {
  const value=config.value;
  if(config.operation==='record_text') {
    if(!value||typeof value!=='object'||Array.isArray(value))throw problem('Choose a record to format.');
    let count=0;const lines=[];
    const label=key=>String(key).replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[_-]/g,' ').replace(/^./,letter=>letter.toUpperCase());
    function visit(record,prefix='',depth=0) {
      if(depth>8)throw problem('Choose a record with at most eight levels.');
      for(const [key,item] of Object.entries(record)) {
        if(++count>1000)throw problem('Choose a record with at most 1,000 fields.');
        if(!safeKey(key)||/password|secret|token|authorization|api.?key|cookie/i.test(key))continue;
        if(config.skipEmpty!==false&&(item===null||item===undefined||item===''))continue;
        const name=prefix?prefix+' · '+label(key):label(key);
        if(item&&typeof item==='object')visit(item,name,depth+1);
        else lines.push(name+': '+(item==null?'':String(item)));
      }
    }
    visit(value);const result=lines.join('\n');if(result.length>50000)throw problem('Choose a smaller record to format.');return result;
  }
  if(config.operation==='template') {
    if(typeof config.template!=='string'||config.template.length>50000)throw problem('Enter text shorter than 50,000 characters.');
    const variables=config.variables || {};
    return config.template.replace(/\{\{([A-Za-z][A-Za-z0-9_]*)\}\}/g,(_match,key)=>{
      if(!safeKey(key)||!Object.hasOwn(variables,key)||variables[key]===undefined)throw problem('Choose a value for every text field.');
      if(variables[key]!==null&&typeof variables[key]==='object')throw problem('Choose a text, number, or date field for this text.');
      return variables[key]===null?'':String(variables[key]);
    });
  }
  if(config.operation==='json_encode') {const result=JSON.stringify(value);if(result===undefined||result.length>1000000)throw problem('Choose data smaller than 1 MB.');return result;}
  if(config.operation==='json_decode') {if(typeof value!=='string'||value.length>1000000)throw problem('Choose JSON text smaller than 1 MB.');try{return JSON.parse(value, (key,value)=>{if(!safeKey(key))throw new Error();return value;});}catch{throw problem('This text is not valid JSON.');}}

  switch(config.operation || 'fields') {
    case 'fields': return config.fields || {};
    case 'trim': return String(value ?? '').trim();
    case 'lowercase': return String(value ?? '').toLowerCase();
    case 'uppercase': return String(value ?? '').toUpperCase();
    case 'replace': if(!String(config.find ?? ''))throw problem('Enter the text to replace.');return String(value ?? '').split(String(config.find)).join(String(config.replacement ?? ''));
    case 'number': {
      let normalized=value;
      if(typeof normalized==='string') {normalized=normalized.trim();if(config.groupSeparator){if(![',','.',' '].includes(config.groupSeparator)||config.groupSeparator===(config.decimalSeparator || '.'))throw problem('Choose different decimal and thousands separators.');const escaped=config.groupSeparator.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),decimal=(config.decimalSeparator || '.').replace('.','\\.');if(!new RegExp(`^[+-]?\\d{1,3}(?:${escaped}\\d{3})*(?:${decimal}\\d+)?$`).test(normalized))throw problem('The number does not match its selected separators.');normalized=normalized.split(config.groupSeparator).join('');}if(config.decimalSeparator===',')normalized=normalized.replace(',','.');}
      return numeric(normalized);
    }
    case 'boolean': if([true,false].includes(value))return value;if(['true','false'].includes(value))return value==='true';throw problem('Choose true or false.');
    case 'default': return value===undefined?config.default:value;
    case 'lookup': return Object.hasOwn(config.table || {},String(value))?config.table[String(value)]:config.default;
    case 'split': return String(value ?? '').split(config.separator ?? ',');
    case 'join': return list(value).join(config.separator ?? ',');
    case 'pick': return Object.fromEntries((config.keys || []).filter(key=>safeKey(key)&&Object.hasOwn(object(value),key)).map(key=>[key,value[key]]));
    case 'omit': return Object.fromEntries(Object.entries(object(value)).filter(([key])=>safeKey(key)&&!(config.keys || []).includes(key)));
    case 'merge': return Object.fromEntries([value,...list(config.objects || [])].flatMap(entry=>Object.entries(object(entry))).filter(([key])=>safeKey(key)));
    case 'pluck': return list(value).map(item=>readPath(item,config.path));
    case 'unique': {const seen=new Set();return list(value).filter(item=>{const key=JSON.stringify(config.path?readPath(item,config.path):item);if(seen.has(key))return false;seen.add(key);return true;});}
    case 'sort': {
      const items=[...list(value)];items.sort((a,b)=>{const x=config.path?readPath(a,config.path):a,y=config.path?readPath(b,config.path):b;if(x==null||y==null)return x==null?(y==null?0:1):-1;const compared=config.sortType==='number'?numeric(x)-numeric(y):String(x)<String(y)?-1:String(x)>String(y)?1:0;return config.direction==='descending'?-compared:compared;});return items;
    }
    case 'slice': if(!Number.isInteger(config.start ?? 0)||config.end!==undefined&&!Number.isInteger(config.end))throw problem('Choose whole-number list positions.');return list(value).slice(config.start ?? 0,config.end);
    case 'flatten': {const items=list(value).flat(1);return list(items);}
    case 'math': {
      const number=numeric(value),amount=numeric(config.amount ?? 0);let result;
      switch(config.calculation || 'add'){case 'add':result=number+amount;break;case 'subtract':result=number-amount;break;case 'multiply':result=number*amount;break;case 'divide':if(amount===0)throw problem('Cannot divide by zero.');result=number/amount;break;case 'round':if(!Number.isInteger(amount)||amount<0||amount>12)throw problem('Choose between zero and twelve decimal places.');result=Number(number.toFixed(amount));break;default:throw problem('Choose a calculation.');}
      if(!Number.isFinite(result))throw problem('The calculation is too large.');return result;
    }
    case 'date': return formatAutomationDate(parseAutomationDate(value,config),config);
    case 'date_add': {
      const units={seconds:1000,minutes:60000,hours:3600000,days:86400000},unit=units[config.unit || 'days'];if(!unit)throw problem('Choose a supported time unit.');
      return formatAutomationDate(parseAutomationDate(value,config)+numeric(config.amount ?? 0)*unit,config);
    }
    default:throw problem('Choose a supported change.');
  }
}
