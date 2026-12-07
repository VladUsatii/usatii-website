"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronRight } from "lucide-react";
import { periodFor, payrollToday, registerGroups, periodLabel } from "@/lib/time/register-periods";
import { shiftDateKey } from "@/lib/calendar-time";
import { DiscussionDrawer, DiscussionDrawerHeader } from "./RecordDiscussionUI";
import WorkSelect from "./WorkSelect";
import DateInput from "@/components/ui/DateTimeSelector";
import css from "./PayrollPanel.module.css";
import layout from "./TimecardLayout.module.css";

const endpoint="/api/dashboard/payroll/registers/";
const dollars=cents=>(cents/100).toLocaleString("en-US",{style:"currency",currency:"USD"});
const gross=p=>p.entries.reduce((n,e)=>n+(e.reimbursement?0:e.cents),0);
const expenses=p=>p.entries.reduce((n,e)=>n+(e.reimbursement?e.cents:0),0);
async function load(url,options){
  const response=await fetch(url,{cache:"no-store",...options});
  const data=await response.json();
  if(!response.ok)throw Error(data.error||"Could not load payroll registers.");
  return data;
}
function periodsInYear(group,year){
  const today=payrollToday();
  let p=periodFor(group.code,year+"-12-31");
  const result=[];
  while(p.end>=year+"-01-01"){
    if(p.end<=year+"-12-31" && p.start<=today)result.push(p);
    p=periodFor(group.code,shiftDateKey(p.start,-1));
  }
  return result;
}
function Approval({group,history,onClose,onApproved}) {
  const today=payrollToday();
  const [code,setCode]=useState(group.code),[day,setDay]=useState(()=>shiftDateKey(periodFor(group.code,today).start,-1));
  const period=periodFor(code,day), start=period?.start, end=period?.end;
  const filed=history.some(r=>r.code===code && r.start===start);
  const [draft,setDraft]=useState(null),[error,setError]=useState(""),[busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0);
  useEffect(()=>{
    setDraft(null);setError("");
    if(!start||end>=today||filed)return;
    const controller=new AbortController();
    load(endpoint+"?"+new URLSearchParams({code,start,preview:"1"}),{signal:controller.signal}).then(data=>{if(!controller.signal.aborted)setDraft(data);}).catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[code,start,end,today,filed,refresh]);
  const current=draft?.period.code===code && draft?.period.start===start ? draft:null;
  async function approve(){
    setBusy(true);setError("");
    try{await load(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code,start,revision:current.revision})});onApproved({code,start});}
    catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return <DiscussionDrawer role="dialog" aria-label="Review payroll register" onKeyDown={e=>{if(e.key==="Escape"&&!e.defaultPrevented&&!busy)onClose();}}>
    <DiscussionDrawerHeader title="Review payroll register" closeLabel="Close payroll review" onClose={()=>{if(!busy)onClose();}}/>
    <div className="min-h-0 flex-1 overflow-y-auto border-t border-slate-200 p-5">
      <div className={css.fields}><label className={css.field}>Pay group<WorkSelect label="Pay group" value={code} onChange={setCode} disabled={busy} options={registerGroups.map(g=>({value:g.code,label:g.label}))}/></label>
      <label className={css.field}>Date in pay period<DateInput type="date" value={day} disabled={busy} onChange={e=>setDay(e.target.value)}/></label></div>
      {period && <p className="my-4 text-sm">{periodLabel(period)} · Pay date {period.payday}</p>}
      {error && <p role="alert">{error} <button className={css.button} onClick={()=>setRefresh(v=>v+1)}>Reload</button></p>}
      {filed ? <p>This group’s register has already been approved.</p> : end>=today ? <p>This period is still open.</p> : !current && !error ? <p role="status">Loading earnings…</p> : null}
      {current && <><div className={layout.tableWrap}><table className={layout.table}><thead><tr><th>Worker</th><th>Gross earnings</th><th>Reimbursements</th></tr></thead><tbody>
        {current.people.map(p=><tr key={p.id}><td>{p.name}</td><td>{dollars(gross(p))}</td><td>{dollars(expenses(p))}</td></tr>)}
        {!current.people.length && <tr><td colSpan={3}>No earnings or reimbursements for this group and period.</td></tr>}
        </tbody></table></div>
        <p className="my-4 text-sm text-slate-600">Taxes, withholding, arrears, net pay and employer contributions are blank until those payroll sources are connected.</p>
        {current.issues.length>0 && <ul role="alert">{current.issues.map(i=><li key={i}>{i}</li>)}</ul>}</>}
    </div>
    <footer className="flex justify-end gap-2 border-t border-slate-200 p-4"><button className={css.button} onClick={onClose} disabled={busy}>Cancel</button>
      <button className={css.registerButton} onClick={approve} disabled={busy||filed||!current?.people.length||current.issues.length>0}>{busy?"Approving…":"Approve register"}</button></footer>
  </DiscussionDrawer>;
}
export default function PayrollRegisterDownload({canWrite}){
  const [open,setOpen]=useState(false),[group,setGroup]=useState(null),[year,setYear]=useState(()=>Number(payrollToday().slice(0,4)));
  const [history,setHistory]=useState([]),[loading,setLoading]=useState(false),[error,setError]=useState(""),[review,setReview]=useState(null);
  const root=useRef(null),trigger=useRef(null);
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    load(endpoint,{signal:controller.signal}).then(d=>{if(!controller.signal.aborted)setHistory(d.registers);}).catch(e=>{if(!controller.signal.aborted)setError(e.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    const outside=e=>{if(!root.current?.contains(e.target))setOpen(false);};
    document.addEventListener("pointerdown",outside);return ()=>{controller.abort();document.removeEventListener("pointerdown",outside);};
  },[open]);
  return <div className={css.registerControl} ref={root} onKeyDown={e=>{if(e.key==="Escape" && !review){setOpen(false);trigger.current?.focus();}}}>
    <button className={css.registerButton} ref={trigger} aria-expanded={open} onClick={()=>{if(!open){setLoading(true);setError("");}setOpen(!open);setGroup(null);}}>Download Payroll (Excel)<ChevronDown size={15}/></button>
    {open && <div className={css.registerMenu}>
      <div className={css.registerGroups}>{registerGroups.map(g=><button key={g.code} aria-expanded={group?.code===g.code} onPointerEnter={()=>setGroup(g)} onFocus={()=>setGroup(g)} onClick={()=>setGroup(g)}>{g.label}<ChevronRight size={15}/></button>)}
      {canWrite && <button className={css.reviewRegister} onClick={()=>{setReview(group||registerGroups[0]);setOpen(false);}}>Review and approve…</button>}</div>
      {group && <section className={css.registerPeriods} aria-label={group.label+" pay periods"}>
        <div><button aria-label="Previous year" onClick={()=>setYear(year-1)}>‹</button><strong>{year}</strong><button aria-label="Next year" disabled={year>=Number(payrollToday().slice(0,4))} onClick={()=>setYear(year+1)}>›</button></div>
        {loading ? <p>Loading periods…</p> : error ? <p role="alert">{error}</p> : periodsInYear(group,year).map(p=>history.some(r=>r.code===group.code && r.start===p.start)?
          <a key={p.start} download href={endpoint+"?"+new URLSearchParams({code:p.code,start:p.start})}>{periodLabel(p)}</a>:
          <button key={p.start} disabled title="No approved register">{periodLabel(p)}</button>)}
      </section>}
    </div>}
    {review && createPortal(<Approval group={review} history={history} onClose={()=>{setReview(null);trigger.current?.focus();}} onApproved={r=>{setLoading(true);setError("");setHistory(old=>[...old,r]);setReview(null);setGroup(registerGroups.find(g=>g.code===r.code));setYear(Number(periodFor(r.code,r.start).end.slice(0,4)));setOpen(true);}}/>,document.body)}
  </div>;
}
