"use client";
import {useEffect, useState} from "react";
import { Check, CircleCheck, Coffee, LogIn, LogOut, Pencil, Timer } from "lucide-react";
import review from "./CheckoutReview.module.css";
import ReimbursementEditor from "./ReimbursementEditor";
import WorkWindow from "./WorkWindow";
import styles from "./WorkDialogs.module.css";

function localInput(value) {
  const date = new Date(value);
  return new Date(+date - date.getTimezoneOffset()*60000).toISOString().slice(0,16);
}

export default function CheckoutReview({installer, submittedAt, onClose}) {
  const [adding,setAdding] = useState(false), [saved,setSaved] = useState([]);
  const [shift,setShift] = useState(null), [error,setError] = useState(""), [attempt,setAttempt] = useState(0);
  const [draft,setDraft] = useState(null), [busy,setBusy] = useState(false), [sent,setSent] = useState(false);
  useEffect(()=>{
    const controller = new AbortController();
    async function load() {
      const end = new Date(submittedAt);
      const range = new URLSearchParams({from:new Date(+end-7*86400000).toISOString(),to:new Date(+end+1000).toISOString()});
      const response = await fetch(installer ? "/api/installers/bootstrap" : "/api/dashboard/time?"+range,{cache:"no-store",signal:controller.signal});
      const data = await response.json();
      if (!response.ok) throw Error(data.error || "Could not load recorded hours.");
      const rows = installer ? data.timesheet : data.shifts;
      const match = rows?.filter(s=>s.endedAt && (typeof submittedAt==="number" ? Math.abs(Date.parse(s.endedAt)-submittedAt)<5*60000 : Date.parse(s.endedAt)===+end)).sort((a,b)=>Date.parse(b.endedAt)-Date.parse(a.endedAt))[0];
      if (!match) throw Error("Your clock-out was saved. Your completed shift is not available yet.");
      setShift(match);
    }
    load().catch(e=>{if (!controller.signal.aborted) setError(e.message);});
    return ()=>controller.abort();
  },[installer,submittedAt,attempt]);
  async function submit(e) {
    e.preventDefault();
    const start = new Date(draft.start), end = new Date(draft.end);
    if (end <= start) {setError("Clock-out must follow clock-in.");return;}
    setBusy(true);setError("");
    try {
      const body = installer ? {operation:"correction",dispatchId:shift.dispatchId || null,requestedChange:`Shift ${shift.id}: ${start.toISOString()} to ${end.toISOString()}, ${draft.meal} minutes unpaid lunch.`,reason:draft.reason} : {operation:"request_correction",shiftId:shift.id,startedAt:start.toISOString(),endedAt:end.toISOString(),mealMinutes:Number(draft.meal),reason:draft.reason};
      const response = await fetch(installer ? "/api/installers/clock" : "/api/dashboard/time",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      if (!response.ok) throw Error((await response.json()).error || "Could not send the correction.");
      setSent(true);
    } catch(e) {setError(e.message);} finally {setBusy(false);}
  }
  const start = shift && new Date(shift.startedAt);
  const end = shift && new Date(shift.endedAt);
  const lunch = Math.round(shift?.mealMinutes || 0);
  function punch(label, date, Icon) {
    return <li className={review.punch}>
      <span className={review.marker}><Icon size={17} aria-hidden="true" /></span>
      <span>{label}<small>{date.toLocaleDateString(undefined, {month:"short", day:"numeric", year:"numeric"})}</small></span>
      <time dateTime={date.toISOString()}>{date.toLocaleTimeString(undefined, {hour:"numeric",minute:"2-digit",second:"2-digit",timeZoneName:"short"})}</time>
    </li>;
  }
  return <WorkWindow title={adding ? "Add reimbursement" : "Review recorded hours"} onClose={onClose}>
    <div className={styles.body}>
      {error && <p role="alert" className={review.error}>{error}</p>}
      {adding ? <ReimbursementEditor shiftId={shift.id} installer={installer} onCancel={()=>setAdding(false)} onDone={category=>{setSaved([...saved,category]);setAdding(false);}}/> : sent ? <div className={review.sent}>
        <CircleCheck size={36} aria-hidden="true" />
        <p role="status">Your correction request was sent for review.</p>
        <button className={styles.button} onClick={()=>setAdding(true)}>Add Reimbursement</button>
        <button className={styles.primary} onClick={onClose}>Done</button>
      </div> : shift ? <>
        <div className={review.summary}>
          <div><span className={review.label}><Timer size={16} aria-hidden="true" />Hours worked</span>
          <strong>{Number(shift.workedHours).toFixed(2)}</strong></div>
          <span className={review.lunch}><Coffee size={17} aria-hidden="true" />{lunch} min unpaid lunch</span>
        </div>
        <ol className={review.timeline} aria-label="Recorded shift">
          {punch("Clocked in",start,LogIn)}
          {punch("Clocked out",end,LogOut)}
        </ol>
        {saved.map((category,i)=><p key={i} role="status">{category} reimbursement saved.</p>)}
        {!draft && <button className={styles.button} onClick={()=>setAdding(true)}>Add Reimbursement</button>}
        {draft ? <form className={review.form} onSubmit={submit}>
          {[["start","Correct clock-in","datetime-local"],["end","Correct clock-out","datetime-local"],["meal","Unpaid lunch minutes","number"]].map(([key,label,type])=><label key={key} className={styles.field}>{label}<input required type={type} min={type==="number"?0:undefined} value={draft[key]} onChange={e=>setDraft({...draft,[key]:e.target.value})}/></label>)}
          <label className={styles.field}>Reason for the change<textarea required minLength={5} maxLength={2000} value={draft.reason} onChange={e=>setDraft({...draft,reason:e.target.value})}/></label>
          <div className={review.actions}><button type="button" className={styles.button} disabled={busy} onClick={()=>{setDraft(null);setError("");}}>Back</button><button className={styles.primary} disabled={busy}>{busy ? "Sending…" : "Send correction request"}</button></div>
        </form> : <div className={review.actions}>
          <button className={styles.button} onClick={()=>setDraft({start:localInput(shift.startedAt),end:localInput(shift.endedAt),meal:lunch,reason:""})}><Pencil size={15} aria-hidden="true" />Request change</button>
          <button className={styles.primary} onClick={onClose}><Check size={17} aria-hidden="true" />Hours are correct</button>
        </div>}
      </> : error ? <button className={styles.button} onClick={()=>{setError("");setAttempt(attempt+1);}}>Reload hours</button> : <p role="status">Loading your completed shift…</p>}
    </div>
  </WorkWindow>;
}
