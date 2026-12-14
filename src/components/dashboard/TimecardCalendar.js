'use client';
import TimecardZone, { payrollZone } from "./TimecardZone";
import TimecardLocation from "./TimecardLocation";
import { TimecardDateRange } from "./TimecardDateRange";
import AutomationTooltip from "./AutomationTooltip";
import { nearbyPaypalPeriods } from "@/lib/time/paypal-periods";
import ClockComment from "@/components/dashboard/ClockComment";
import ShiftLunch, { shiftStatus } from './ShiftLunch';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import DateInput from '@/components/ui/DateTimeSelector';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ChevronDown } from 'lucide-react';
import WorkSelect from './WorkSelect';
import TimecardPersonDrawer from './TimecardPersonDrawer';
import layout from './TimecardLayout.module.css';
import css from './TimecardCalendar.module.css';
import { fromZonedDateTime, shiftDateKey, zoneLabel, zonedDateTime } from "@/lib/calendar-time";


async function api(query,body){const response=await fetch(`/api/dashboard/time/manage${query}`,{cache:'no-store',...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});const data=await response.json();if(!response.ok)throw new Error(data.error);return data;}
function editedLunchMinutes(meals,timeZone) {
  try {
    return Math.round(meals.reduce((total,meal)=>total + Date.parse(fromZonedDateTime(meal.end,timeZone,meal.original?.endedAt)) - Date.parse(fromZonedDateTime(meal.start,timeZone,meal.original?.startedAt)),0)/60000);
  } catch { return ""; }
}
function CalendarDisclosure({ label, children }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const duration = useReducedMotion() ? 0 : .18;

  return <>
    <button type="button" className={css.disclosure} aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
      {label}
      <motion.span aria-hidden="true" animate={{ rotate: open ? 180 : 0 }} transition={{ duration }}>
        <ChevronDown size={16}/>
      </motion.span>
    </button>
    <AnimatePresence initial={false}>
      {open && <motion.div id={id} className={css.disclosureBody}
        initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }}
        exit={{ height: 0, opacity: 0 }} transition={{ duration }}>
        {children}
      </motion.div>}
    </AnimatePresence>
  </>;
}

export default function TimecardCalendar({ timeZone: sharedZone, zoneControl } = {}){
  const [localZone, setTimeZone] = useState(payrollZone);
  const timeZone = sharedZone || localZone;
  const local = value => zonedDateTime(value, timeZone);
  const stamp = value => new Date(value).toLocaleString(undefined, { timeZone });
  const clockTime = value => new Date(value).toLocaleTimeString(undefined, { timeZone, hour: "2-digit", minute: "2-digit" });
  const [kind,setKind]=useState('employee'),[day,setDay]=useState(()=>local(new Date()).slice(0,10)),[data,setData]=useState({people:[],jobs:[]}),[personId,setPersonId]=useState(''),[person,setPerson]=useState(null),[form,setForm]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[job,setJob]=useState({name:'',rate:''});
  const [group,setGroup]=useState("");
  const [openingEditor, setOpeningEditor] = useState(false);
  const selection=useRef(0),identity=useRef('');identity.current=`${kind}:${personId}`;
  const start = nearbyPaypalPeriods(new Date(day + "T12:00:00Z"))[1].startDay;
  const from = fromZonedDateTime(`${start}T00:00`, timeZone);
  const to = fromZonedDateTime(`${shiftDateKey(start, 14)}T00:00`, timeZone);
  const query = `?kind=${kind}&from=${from}&to=${to}`;
  const load=useCallback(async()=>setData(await api(query)),[query]);
  const loadPerson=useCallback(async()=>{if(personId){const key=`${kind}:${personId}`,next=await api(`${query}&personId=${personId}`);if(identity.current===key)setPerson(next);}},[query,personId,kind]);
  useEffect(()=>{selection.current++;let active=true;api(query).then(d=>{if(active)setData(d);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[query]);
  useEffect(()=>{if(!personId)return;const timer=setInterval(()=>loadPerson().catch(e=>setError(e.message)),30000);return()=>clearInterval(timer);},[loadPerson,personId]);
  const days = Array.from({ length: 14 }, (_, index) => shiftDateKey(start, index));
  async function openPerson(id, shift, date) {
    const ticket = ++selection.current;
    const editing = Boolean(shift || date);
    setPersonId(id);
    setPerson(null);
    setForm(null);
    setOpeningEditor(editing);
    setError('');
    setNotice('');
    try {
      const selected = await api(`${query}&personId=${id}`);
      if (ticket !== selection.current) return;
      setPerson(selected);
      setGroup(selected.payGroup || "");
      if (!editing) return;
      const current = shift ? selected.shifts.find(item => item.id === shift.id) : null;
      if (shift && !current) throw new Error('Shift changed. Refresh the calendar.');
      setForm({
        revision: selected.revision,
        shiftId: current?.id || null,
        clockLocation: current?.clockInLocation || current?.clockOutLocation,
        locationLabel: current?.clockInLocation ? "Clock-in location" : "Clock-out location",
        originalStart: current?.startedAt,
        originalEnd: current?.endedAt,
        startedAt: current?.startedAt ? local(current.startedAt) : `${date}T09:00`,
        endedAt: current?.endedAt ? local(current.endedAt) : `${date}T17:00`,
        meals: (current?.mealPeriods || []).map(m => ({start: local(m.startedAt), end: local(m.endedAt), original: m})),
        mealsChanged: false,
        mealMinutes: Math.round(current?.mealMinutes || 0),
        timeType: current?.timeType || 'regular',
        governmentJobId: current?.governmentJobId || '',
        reason: '',
        open: current?.open || false,
      });
    } catch (error) {
      if (ticket === selection.current) setError(error.message);
    } finally {
      if (ticket === selection.current) setOpeningEditor(false);
    }
  }
  async function save(event,removed=false){event?.preventDefault();if(!person||!form)return;setBusy(true);setError('');setNotice('');try{await api('',{operation:'shift',kind,personId,revision:form.revision,shiftId:form.shiftId,removed,startedAt:fromZonedDateTime(form.startedAt,timeZone,form.originalStart),endedAt:fromZonedDateTime(form.endedAt,timeZone,form.originalEnd),mealMinutes:Number(form.mealMinutes),...(form.mealsChanged ? {mealPeriods:form.meals.map(m=>({startedAt:fromZonedDateTime(m.start,timeZone,m.original?.startedAt),endedAt:fromZonedDateTime(m.end,timeZone,m.original?.endedAt)}))} : {}),timeType:form.timeType,governmentJobId:form.governmentJobId||null,reason:form.reason});setForm(null);setNotice(removed?'Shift removed from payable time. Original evidence retained.':'Timecard saved.');await load();await loadPerson();window.dispatchEvent(new Event('employee-clock-updated'));}catch(e){setError(e.message);}finally{setBusy(false);}}
  function closeDrawer() {
    selection.current++;
    setPersonId('');
    setOpeningEditor(false);
    setPerson(null);
    setForm(null);
    setError('');
    setNotice('');
  }
  async function addJob(event){event.preventDefault();setBusy(true);setError('');try{await api('',{operation:'job',name:job.name,rateCents:Math.round(Number(job.rate)*100)});setJob({name:'',rate:''});await load();setNotice('Government project rate saved. Select it when recording government hours.');}catch(e){setError(e.message);}finally{setBusy(false);}}
  return <div className={css.root}>
    <div className={css.heading}>
      <h2>Calendar</h2>
      {zoneControl || !sharedZone && <TimecardZone value={localZone} onChange={zone => { closeDrawer(); setTimeZone(zone); }}/> }
    </div>
    <nav className={`${layout.detailTabs} ${css.tabs}`} aria-label="Calendar views">{['employee','installer'].map(k=><button key={k} aria-current={kind===k?'page':undefined} className={kind===k?layout.detailActive:''} onClick={()=>{selection.current++;setKind(k);setPersonId('');setPerson(null);setForm(null);setData({people:[],jobs:[]});}}>{k==='employee'?'Employees':'Installers'}</button>)}</nav>
    {!personId && error ? <p role="alert" className={css.error}>{error}</p> : null}{!personId && notice ? <p role="status">{notice}</p> : null}
    <div className={`${layout.toolbar} ${layout.filterStrip}`}>
      <TimecardDateRange fromDay={start} throughDay={days.at(-1)} onPickPayPeriod={value => {setDay(value); setForm(null);}}/>
      <button disabled={busy} onClick={()=>{load().catch(e=>setError(e.message));loadPerson().catch(e=>setError(e.message));}}>Refresh</button></div>
    <div className={css.scroll}><table className={css.calendar}><thead><tr><th>Person</th>{days.map(date=><th key={date}>{new Date(`${date}T12:00:00Z`).toLocaleDateString(undefined,{timeZone:'UTC',weekday:'short',month:'short',day:'numeric'})}</th>)}</tr></thead><tbody>{data.people.map(p=><tr key={p.id}><th className={css.personCell} scope="row"><button className={css.personLink} type="button" aria-haspopup="dialog" onClick={()=>openPerson(p.id)}>{p.name}</button></th>{days.map(date=>{const shifts=p.shifts.filter(s=>local(s.startedAt).slice(0,10)===date);return <td key={date}>{shifts.map(s=>{const label = [s.clockInComment?.trim() && `Clock in: ${s.clockInComment}`, s.clockOutComment?.trim() && `Clock out: ${s.clockOutComment}`].filter(Boolean).join("\n"); const slot = <button className={css.shift} key={s.id} type="button" aria-haspopup="dialog" onClick={()=>openPerson(p.id,s,date)}><strong>{clockTime(s.startedAt)} – {s.endedAt?clockTime(s.endedAt):s.onMeal?'On lunch':'On clock'}</strong><span>{Number(s.workedHours).toFixed(2)} h · {s.governmentJobName||s.timeType||'regular'}{s.corrected?' · corrected':''}</span></button>; return label ? <AutomationTooltip key={s.id} label={label}>{slot}</AutomationTooltip> : slot;})}<button className={css.add} aria-label={`Add hours for ${p.name} on ${date}`} type="button" aria-haspopup="dialog" onClick={()=>openPerson(p.id,null,date)}>+ Add hours</button></td>;})}</tr>)}</tbody></table>{!data.people.length?<p>No people to display.</p>:null}</div>
    {personId?<TimecardPersonDrawer name={data.people.find(p=>p.id===personId)?.name || 'Timecard details'} onClose={closeDrawer}>
    {error ? <p role="alert" className={css.error}>{error}</p> : null}
    {notice ? <p role="status">{notice}</p> : null}
    <div className={css.personStatus}>{openingEditor?<p role="status">Loading time entry form…</p>:!person?!error&&<p role="status">Loading current status…</p>:form?.clockLocation ? <TimecardLocation location={form.clockLocation} label={form.locationLabel} detail="Recorded with the shift punch."/> :
      <TimecardLocation location={person.onClock ? person.location : null} label="Last reported on-clock location"
        detail={!person.onClock ? "Currently clocked out." : !person.location ? "No location has been reported for this shift." :
          `Captured ${stamp(person.location.captured_at)}.${Date.now()-new Date(person.location.captured_at)>300000 ? " Location is stale." : ""}`}/>}</div>
    {person?.canSetPayGroup && !form && <CalendarDisclosure label="Pay group"><form className={css.form} onSubmit={async e=>{e.preventDefault();setBusy(true);try{await api('',{operation:'pay_group',kind,personId,code:group.trim()||null});await loadPerson();setNotice('Pay group saved.');}catch(e){setError(e.message);}finally{setBusy(false);}}}><label>Pay group code<input list="timecard-pay-groups" maxLength={100} placeholder="Use existing settings" value={group} onChange={e=>setGroup(e.target.value)}/></label><datalist id="timecard-pay-groups">{(person.payGroups||[]).map(code=><option value={code} key={code}/>)}</datalist><button disabled={busy}>Save pay group</button><button type="button" disabled={busy} onClick={async()=>{setBusy(true);try{const result=await api('',{operation:'import_pay_groups'});await loadPerson();setNotice(result.count+' pay groups found in ADP.');}catch(e){setError(e.message);}finally{setBusy(false);}}}>Load groups from ADP</button></form></CalendarDisclosure>}
    {!form && person?.shifts?.length ? <section aria-label="Shift history"><h3>Shifts</h3>{person.shifts.map(shift => <div key={shift.id} className="border-b border-slate-200 py-3 text-sm"><p>Clock in · <ClockComment comment={shift.clockInComment}>{stamp(shift.startedAt)}</ClockComment></p><ShiftLunch shift={shift} formatTime={stamp}/><p>Clock out · <ClockComment comment={shift.clockOutComment}>{shift.endedAt ? stamp(shift.endedAt) : "—"}</ClockComment></p><p>{Number(shift.workedHours).toFixed(2)} h worked · {shiftStatus(shift)}</p></div>)}</section> : null}
    {form?<form onSubmit={save} className={css.form}><h3>{form.shiftId?'Correct recorded shift':'Add missed hours'}</h3>{form.open?<p>Active shift: clock out before making corrections.</p>:null}<div className={css.fields}><fieldset className={css.punchRow}><legend>Shift punches · {zoneLabel(timeZone)}</legend><label>Clock in<DateInput type="datetime-local" required value={form.startedAt} onChange={e=>setForm({...form,startedAt:e.target.value})}/></label><label>Clock out<DateInput type="datetime-local" required value={form.endedAt} onChange={e=>setForm({...form,endedAt:e.target.value})}/></label></fieldset><fieldset className={css.lunchRows}><legend>Unpaid lunch</legend>{form.meals.map((meal,index)=><div className={css.punchRow} key={index}>{[['start','Lunch out'],['end','Back from lunch']].map(([key,label])=><label key={key}>{label}<DateInput type="datetime-local" required value={meal[key]} onChange={e=>setForm({...form,mealsChanged:true,meals:form.meals.map((m,i)=>i===index?{...m,[key]:e.target.value}:m)})}/></label>)}<button type="button" onClick={()=>setForm({...form,mealsChanged:true,meals:form.meals.filter((_,i)=>i!==index)})}>Remove lunch</button></div>)}<button type="button" onClick={()=>setForm({...form,mealsChanged:true,meals:[...form.meals,{start:'',end:''}]})}>Add lunch punches</button><label>Unpaid meal minutes<input disabled={form.mealsChanged} type="number" min="0" max="360" required value={form.mealsChanged ? editedLunchMinutes(form.meals,timeZone) : form.mealMinutes} onChange={e=>setForm({...form,mealMinutes:e.target.value})}/></label></fieldset><div className={css.selectField}><span>Time type</span><WorkSelect label="Time type" value={form.timeType} onChange={timeType => setForm({ ...form, timeType })} options={[
      ...(form.timeType === 'mixed' ? [{ value: 'mixed', label: 'Keep recorded time types' }] : []),
      { value: 'regular', label: 'Regular' }, { value: 'travel', label: 'Travel' },
    ]}/></div><div className={css.selectField}><span>Government project</span><WorkSelect label="Government project" value={form.governmentJobId} onChange={governmentJobId => setForm({ ...form, governmentJobId })} options={[
      { value: '', label: 'Standard pay policy' },
      ...data.jobs.map(job => ({ value: String(job.id), label: `${job.name} · $${(Number(job.rateCents)/100).toFixed(2)}/h` })),
    ]}/></div></div><label>Reason for correction or removal<textarea required minLength={5} maxLength={2000} value={form.reason} onChange={e=>setForm({...form,reason:e.target.value})}/></label><div className={css.editorActions}><button type="button" onClick={()=>setForm(null)}>Cancel</button><button type="submit" disabled={busy||!person||form.open}>Save time</button></div>{form.shiftId?<button className={css.removeShift} type="button" disabled={busy||!person||form.open||form.reason.trim().length<5} onClick={()=>save(null,true)}>Remove shift from payable time</button>:null}</form>:null}
    {person?.audit?.length?<CalendarDisclosure label="Correction audit history"><ul>{[...person.audit].reverse().map(a=><li key={a.id}>{stamp(a.createdAt)} · {a.removed?'Removed':'Saved'} {a.shiftId} · staff #{a.actorId}: {a.reason}</li>)}</ul></CalendarDisclosure>:null}</TimecardPersonDrawer>:null}
    <section className={css.detail}>
      <CalendarDisclosure label="Configure a government project rate"><form className={css.toolbar} onSubmit={addJob}><label>Government project name<input required minLength={2} maxLength={160} value={job.name} onChange={e=>setJob({...job,name:e.target.value})}/></label><label>Hourly rate ($)<input type="number" required min="0.01" max="100000" step="0.01" value={job.rate} onChange={e=>setJob({...job,rate:e.target.value})}/></label><button disabled={busy}>Save project rate</button></form></CalendarDisclosure>
    </section>
  </div>;
}
