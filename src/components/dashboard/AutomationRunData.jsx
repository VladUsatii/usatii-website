'use client';
import {TRIGGER_FIELDS} from '@/lib/automations/trigger-fields';
const title=key=>String(key).replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[_-]/g,' ').replace(/^./,letter=>letter.toUpperCase());
function rows(value,prefix='',depth=0,labels={}) {
 if(depth>8)return [];
 if(value!==null&&typeof value==='object')return Object.entries(value).flatMap(([key,entry])=>rows(entry,prefix?`${prefix} · ${Array.isArray(value)?Number(key)+1:title(key)}`:labels[key] || title(key),depth+1));
 return [[prefix,value]];
}
function DataTable({name,value,labels}) {
 return <table aria-label={name}><thead><tr><th>Field</th><th>Value</th></tr></thead><tbody>{rows(value,'',0,labels).map(([key,value],index)=><tr key={`${key}:${index}`}><td>{key}</td><td style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{typeof value==='string'&&/^https?:\/\//.test(value)?<a href={value} target="_blank" rel="noreferrer">{value}</a>:value===null||value===undefined?'—':String(value)}</td></tr>)}</tbody></table>;
}
export default function AutomationRunData({definition,values}) {
 return <><h4>Starting data</h4><DataTable name="Starting data" value={values?.input} labels={TRIGGER_FIELDS[definition?.trigger?.type]}/>{Object.entries(values?.steps || {}).map(([id,value])=><section key={id}><h4>{definition?.nodes?.find(node=>node.id===id)?.name || title(id)}</h4><DataTable name={`Step data: ${id}`} value={value}/></section>)}</>;
}
