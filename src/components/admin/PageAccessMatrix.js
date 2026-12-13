'use client';
import SiteSelect from '@/components/ui/Selector';
import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { AdminIcon } from './AdminIcon';
import { DASHBOARD_PAGES } from '@/lib/dashboard-acl-policy';
const groups = [
  ['Sales & customers',['scheduling','sales','sales-scripts','customers','appointments-calendar','communications','live-chat']],
  ['Operations',['automations','workflow','inventory','catalog','library']],
  ['Finance & people',['accounting','accounting-layout','invoices','payroll','time','employee-profiles','learning','course-builder']],
  ['Workspace',['overview','ai','changelog']],

];
const labelFor=value=>value?.write?'Read & write':value?.view?'Read only':'No access';
const levelFor=value=>value?.write?'write':value?.view?'read':'none';
const field='h-[26px] rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700 outline-none focus:border-[#D1B064]';
export function PageAccessMatrix({initialUserId=''}) {
  const [users,setUsers]=useState([]),[selected,setSelected]=useState(initialUserId),[record,setRecord]=useState(null),[overrides,setOverrides]=useState({});
  const [reload,setReload]=useState(0),[query,setQuery]=useState(''),[reason,setReason]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[history,setHistory]=useState(false);
  const reduce=useReducedMotion();
  useEffect(()=>{
    const controller=new AbortController();
    fetch('/api/admin/page-access',{signal:controller.signal}).then(async r=>{const d=await r.json();if(!r.ok)throw new Error(d.error);return d;}).then(d=>{if(!controller.signal.aborted)setUsers(d.users||[]);}).catch(e=>{if(e.name!=='AbortError')setMessage(e.message);});
    return ()=>controller.abort();
  },[]);
  useEffect(()=>{
    const controller=new AbortController();setRecord(null);setMessage('');setHistory(false);
    if(selected)fetch(`/api/admin/page-access?userId=${encodeURIComponent(selected)}`,{signal:controller.signal}).then(async r=>{const d=await r.json();if(!r.ok)throw new Error(d.error);return d;}).then(d=>{if(!controller.signal.aborted){setRecord(d.record);setOverrides(d.record.overrides);setReason('');}}).catch(e=>{if(e.name!=='AbortError')setMessage(e.message);});
    return ()=>controller.abort();
  },[selected,reload]);
  const dirty=record&&JSON.stringify(overrides)!==JSON.stringify(record.overrides);
  const locked=busy||record?.user?.isOwner||record?.user?.fullAccess;
  function discard(){return !dirty||window.confirm('Discard unsaved permission changes?');}

  async function save(event){
    event.preventDefault();setBusy(true);setMessage('');
    try{const response=await fetch('/api/admin/page-access',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({subjectId:selected,overrides,revision:record.revision,reason})});const data=await response.json();if(!response.ok)throw new Error(data.error);setRecord(data.record);setOverrides(data.record.overrides);setReason('');setMessage('Access saved. Changes apply on the next request.');}
    catch(error){setMessage(error.message);}finally{setBusy(false);}
  }
  return <section className="rounded-lg border border-slate-200 bg-white p-3 text-slate-900 ">
    <p className="text-sm text-slate-500">Choose an employee, then set what they can see and change in each section.</p>
    <div className="mt-4 flex flex-wrap gap-4"><label className="w-60 max-w-full space-y-1 text-sm font-medium">Employee<SiteSelect label="Employee" className={`${field} w-full`} value={selected} disabled={busy} onChange={e=>{if(discard())setSelected(e.target.value);}}><option value="">Choose an employee</option>{users.map(user=><option key={user.id} value={user.id}>{user.name||user.email} · {user.department||user.role}{user.status&&user.status!=='active'?` · ${user.status}`:''}</option>)}</SiteSelect></label><label className="w-60 max-w-full space-y-1 text-sm font-medium">Find a section<div className={`${field} flex items-center gap-2`}><AdminIcon name="search" size={14} className="text-slate-400"/><input className="min-w-0 flex-1 bg-transparent outline-none" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search sections…"/></div></label></div>
    {message&&<p role="status" className="my-3 text-sm text-slate-700">{message}</p>}
    {selected&&!record&&!message&&<p role="status" className="mt-4 text-sm text-slate-500">Loading access…</p>}
    {record&&<form onSubmit={save}>
      <div className="my-4 flex max-w-3xl flex-wrap items-center justify-between gap-3 text-sm"><p className="text-slate-500">No access hides the section. Read only allows viewing. Read &amp; write allows changes.</p><button type="button" disabled={busy} className="text-slate-500 underline" onClick={()=>{if(discard())setReload(v=>v+1);}}>Reload saved access</button></div>
      {record.user.fullAccess&&<p className="mb-4 text-sm font-medium">This administrator has full access. Use the employee role for limited access.</p>}
      {record.user.status&&record.user.status!=='active'&&<p className="mb-4 text-sm text-amber-800">This account is {record.user.status}. These permissions will apply when the account is active.</p>}
      <fieldset disabled={locked}>

        <PageAccessFields defaults={record.defaults} overrides={overrides} onChange={setOverrides} disabled={locked} query={query} />
        <p className="mt-4 text-xs text-slate-500">Saved choices override employee defaults. Private records, recording ownership, and specialist approvals keep their own checks. Resetting to Default follows the existing role and grants.</p>
        <label className="mt-5 block text-sm font-medium">Reason for change<input required maxLength={1000} disabled={locked} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Why is this employee’s access changing?" className={`${field} mt-1 block w-full`}/></label>
        <div className="mt-4 flex items-center gap-3"><button disabled={locked||!dirty||!reason.trim()} className="rounded-lg bg-[#D1B064] px-4 py-1.5 text-sm font-semibold text-slate-950 disabled:opacity-40">{busy?'Saving…':'Save access'}</button>{dirty&&<span className="text-sm text-slate-500">Unsaved changes</span>}<button type="button" disabled={locked} className="ml-auto text-sm text-slate-500 underline" onClick={()=>setOverrides({})}>Reset to defaults</button></div>
      </fieldset>
      {!!record.audit?.length&&<div className="mt-5 border-t border-slate-200 pt-3"><button type="button" aria-expanded={history} onClick={()=>setHistory(!history)} className="flex w-full items-center justify-between py-2 text-sm text-slate-500">Recent access changes<motion.span animate={{rotate:history?180:0}} transition={{duration:reduce?0:.15}}><AdminIcon name="chevron" size={14}/></motion.span></button><AnimatePresence initial={false}>{history&&<motion.ul initial={{height:0,opacity:0}} animate={{height:'auto',opacity:1}} exit={{height:0,opacity:0}} transition={{duration:reduce?0:.18}} className="space-y-2 overflow-hidden text-sm text-slate-500">{record.audit.map(item=><li key={item.id}>{new Date(item.created_at).toLocaleString()} · {item.actor_name||`Admin #${item.actor_user_id}`} · {item.reason}</li>)}</motion.ul>}</AnimatePresence></div>}
    </form>}
  </section>;
}
function Group({title,children}){return <><tr><th colSpan={3} className="px-0 pb-1.5 pt-5 text-sm font-medium text-slate-500">{title}</th></tr>{children}</>;}

export function PageAccessFields({ defaults, overrides, onChange, disabled, query = "", effective }) {
  function change(id, level) {
    const next = { ...overrides };
    if (level === "default") delete next[id];
    else next[id] = { view: level !== "none", write: level === "write" };
    onChange(next);
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full max-w-3xl text-left text-sm">
        <thead><tr className="border-b border-slate-200 text-slate-500"><th className="py-2">Section</th><th className="w-52 py-2">Access</th><th className="py-2 pl-4">Result</th></tr></thead>
        <tbody>
          {groups.map(([group, ids]) => {
            const pages = DASHBOARD_PAGES.filter(page => ids.includes(page.id) && `${group} ${page.label}`.toLowerCase().includes(query.toLowerCase()));
            if (!pages.length) return null;
            return <Group key={group} title={group}>{pages.map(({ id, label }) => (
              <tr key={id} className="border-b border-slate-100">
                <th scope="row" className="py-0.5 pr-4 font-medium">{label}</th>
                <td className="py-0.5">
                  <SiteSelect label={`${label} access`} disabled={disabled} className={`${field} w-48 max-w-full`} value={overrides[id] ? levelFor(overrides[id]) : "default"} onChange={event => change(id, event.target.value)}>
                    <option value="default">Default — {labelFor(defaults[id])}</option>
                    <option value="none">No access</option>
                    <option value="read">Read only</option>
                    <option value="write">Read &amp; write</option>
                  </SiteSelect>
                </td>
                <td className="py-0.5 pl-4 text-slate-500">{labelFor(effective?.[id] ?? overrides[id] ?? defaults[id])}</td>
              </tr>
            ))}</Group>;
          })}
        </tbody>
      </table>
    </div>
  );
}
