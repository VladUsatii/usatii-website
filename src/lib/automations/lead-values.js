import {problem,matches} from './definition';
import {normalizePhoneToE164} from '@/lib/communications/normalizePhone';
export const LEAD_FIELDS=['name','email','phone','phoneType','description','jobName','jobType','organization','assignee','source','address1','address2','city','state','postalCode','country','customerSameAddress','customerAddress'];
export function normalizeLead(input={}) {
  if(!input||typeof input!=='object'||Array.isArray(input))throw problem('Choose an object containing lead fields.');
  const result={};
  for(const key of LEAD_FIELDS)if(Object.hasOwn(input,key)) {
    let value=input[key];
    if(typeof value==='string')value=value.trim();
    if(key==='email'&&typeof value==='string')value=value.toLowerCase();
    if(key==='phone'&&value)value=normalizePhoneToE164(value);
    result[key]=value;
  }
  return result;
}
function identityValue(field,value) {
  if(value===undefined||value===null||value==='')return null;
  if(field==='phone')return normalizePhoneToE164(value) || null;
  return String(value).trim().toLowerCase().replace(/\s+/g,' ');
}
export function evaluateLeadMatches(lead,candidates,{fields=['email','phone','address1']}={}) {
  if(!Array.isArray(candidates)||candidates.some(candidate=>!candidate||typeof candidate!=='object'||Array.isArray(candidate))||!Array.isArray(fields)||!fields.length||fields.some(field=>!LEAD_FIELDS.includes(field)))throw problem('Choose valid identity fields and candidate records.');
  const values=Object.fromEntries(fields.map(field=>[field,identityValue(field,lead[field])]));
  if(fields.some(field=>values[field]===null))return {decision:'review',reason:'missing_identity',candidates};
  const scored=candidates.map(candidate=>({candidate,matches:fields.filter(field=>identityValue(field,candidate[field])===values[field])}));
  const exact=scored.filter(entry=>entry.matches.length===fields.length);
  if(exact.length===1)return {decision:'update',record:exact[0].candidate,candidates:exact.map(entry=>entry.candidate)};
  if(exact.length>1)return {decision:'review',reason:'multiple_matches',candidates:exact.map(entry=>entry.candidate)};
  const partial=scored.filter(entry=>entry.matches.length);
  return partial.length?{decision:'review',reason:'partial_match',candidates:partial.map(entry=>entry.candidate)}:{decision:'create',candidates:[]};
}
export function leadPatch(current,input,{allowedFields=LEAD_FIELDS,policy='fill_missing',allowEmpty=false}={}) {
  if(!Array.isArray(allowedFields))throw problem('Choose fields this action may update.');
  const normalized=normalizeLead(input),patch={};
  for(const field of allowedFields.filter(field=>LEAD_FIELDS.includes(field))) {
    if(!Object.hasOwn(normalized,field))continue;
    const value=normalized[field];
    if(!allowEmpty&&(value===null||value===''))continue;
    if(policy==='replace'||current[field]===undefined||current[field]===null||current[field]==='')patch[field]=value;
  }
  return patch;
}
export function qualifyLead(lead,rules) {return {qualified:matches(rules,{input:lead,lead}),lead};}
