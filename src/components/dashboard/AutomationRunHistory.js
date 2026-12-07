'use client';
import React,{useEffect,useState} from 'react';
import {ArrowUpRight,LoaderCircle} from 'lucide-react';
import styles from './AutomationRunHistory.module.css';

export function RunStatus({status}){
  return <span className={styles.status} data-status={status}>
    {status==='running'?<LoaderCircle aria-hidden="true" size={13} className={styles.spin}/>:<i aria-hidden="true"/>}
    {status.replaceAll('_',' ')}
  </span>;
}

export default function AutomationRunHistory({workflowId,load,onOpen}){
  const [rows,setRows]=useState(null),[error,setError]=useState('');
  useEffect(()=>{
    let closed=false,timer;
    async function refresh(){
      try {
        const result=await load(null,'?runHistory='+encodeURIComponent(workflowId || ''));
        if(!closed){setRows(result);setError('');}
      }catch(err){if(!closed)setError(err.message);}
      if(!closed)timer=setTimeout(refresh,5000);
    }
    refresh();
    return ()=>{closed=true;clearTimeout(timer);};
  },[workflowId,load]);
  return <div className={styles.log}>
    {error&&<p role="alert">{error}</p>}
    {!rows&&!error&&<p role="status">Loading runs…</p>}
    {rows?.length===0&&<p>No runs yet.</p>}
    {rows?.map(row=><article key={row.id} className={styles.line}>
      <div className={styles.meta}><RunStatus status={row.status}/><time dateTime={row.created_at} title={'Started '+new Date(row.created_at).toLocaleString()}>{new Date(row.created_at).toLocaleString(undefined,{month:'short',day:'numeric',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'})}</time></div>
      <div className={styles.name}><strong>{row.name}</strong><small>{row.mode} · {row.version?'v'+row.version:'draft'} · Updated {new Date(row.updated_at).toLocaleString()}</small></div>
      <button type="button" className={styles.details} onClick={()=>onOpen(row.id)}>View progress <ArrowUpRight size={14}/></button>
    </article>)}
  </div>;
}
