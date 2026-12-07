"use client";
import { useEffect, useState } from "react";
import styles from "./PayrollPanel.module.css";
import PayrollRegisterDownload from "./PayrollRegisterDownload";
import TimeSourceBadge from "./TimeSourceBadge";
import ReviewBonuses from "./ReviewBonuses";
import AdpTimePanel from "./AdpTimePanel";
import AdpImportedTime from "./AdpImportedTime";
import WorkSelect from "./WorkSelect";
import { TimecardDateRange } from "./TimecardDateRange";
import ClockComment from "./ClockComment";
import { fromZonedDateTime, shiftDateKey, zoneLabel, zonedDateTime } from "@/lib/calendar-time";
import WorkDateField from "./WorkDateField";

const money = cents => cents == null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
async function api(path, options) {
  const response = await fetch(path, { cache: "no-store", headers: { "Content-Type": "application/json" }, ...options });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Payroll is unavailable.");
  return body;
}
const workerLabels = {employee:"Employee", contractor:"1099 contractor"};
const defaultPayZone = "America/Los_Angeles";
const todayIn = timeZone => zonedDateTime(new Date(), timeZone).slice(0, 10);
const defaults = () => ({ effectiveFrom: todayIn(defaultPayZone), payType: "hourly", hourlyRate: "", travelRate: "", annualSalary: "", salaryBasis: "weekly", weeklySalary: "", workerClassification: "unknown", agreementNote: "", clockRequired: true, overtimeDailyHours: "8", overtimeWeeklyHours: "40", overtimeMultiplier: "1.5", overtimeEligible: true, payPeriod: "weekly", timeZone: defaultPayZone });

export default function PayrollPanel({ zoneControl, bonusesOnly = false, rangeSuffix = "", initialPersonKey = "", dateRange, installersOnly = false }) {
  const [dismissed, setDismissed] = useState({});
  const [people, setPeople] = useState([]), [key, setKey] = useState(initialPersonKey), [detail, setDetail] = useState(null), [form, setForm] = useState(defaults), [error, setError] = useState(""), [message, setMessage] = useState(""), [busy, setBusy] = useState(false), [canWrite, setCanWrite] = useState(false), [editing, setEditing] = useState(false);
  const [fromDay,setFromDay]=useState(()=>shiftDateKey(todayIn(defaultPayZone), -29));
  const [throughDay,setThroughDay]=useState(()=>todayIn(defaultPayZone));
  const selectedRange = new URLSearchParams();
  if(!dateRange&&fromDay&&throughDay){
    selectedRange.set("from", fromZonedDateTime(fromDay + "T00:00", defaultPayZone));
    selectedRange.set("to", fromZonedDateTime(shiftDateKey(throughDay, 1) + "T00:00", defaultPayZone));
  }
  const effectiveRange=rangeSuffix||(!dateRange&&selectedRange.size?`?${selectedRange}`:'');
  const [kind, personId] = key.split(":");
  const path = personId ? `/api/dashboard/payroll?kind=${kind}&personId=${personId}${effectiveRange ? `&${effectiveRange.slice(1)}` : ""}` : null;
  useEffect(() => { let active = true; api("/api/dashboard/payroll").then(data => { if (active) { setPeople(data.people); setCanWrite(data.canWrite); } }).catch(err => { if (active) setError(err.message); }); return () => { active = false; }; }, []);
  useEffect(() => {
    let active = true;
    if (path) api(path).then(data => {
      if (!active) return;
      setDetail(data); const policy = data.policy;
      setForm(policy ? { ...defaults(), ...policy, effectiveFrom: todayIn(defaultPayZone), hourlyRate: String(policy.hourlyRateCents / 100), travelRate: policy.travelRateCents == null ? "" : String(policy.travelRateCents / 100), salaryBasis: policy.annualSalaryCents % 52 === 0 ? "weekly" : "annual", weeklySalary: String(Math.round(policy.annualSalaryCents / 52) / 100 || ""), annualSalary: String(policy.annualSalaryCents / 100 || "") } : defaults());
    }).catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [path]);
  async function save(event) {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      await api("/api/dashboard/payroll", { method: "POST", body: JSON.stringify({ kind, personId, effectiveFrom: form.effectiveFrom, payType: kind === "installer" ? "hourly" : form.payType, hourlyRateCents: Math.round(Number(form.hourlyRate) * 100), travelRateCents: form.travelRate === "" ? null : Math.round(Number(form.travelRate) * 100), annualSalaryCents: form.payType !== "salary" ? 0 : form.salaryBasis === "weekly" ? 52 * Math.round(Number(form.weeklySalary || 0) * 100) : Math.round(Number(form.annualSalary || 0) * 100), workerClassification: form.workerClassification, agreementNote: form.agreementNote, clockRequired: form.payType !== "salary" || form.clockRequired, overtimeDailyHours: Number(form.overtimeDailyHours), overtimeWeeklyHours: Number(form.overtimeWeeklyHours), overtimeMultiplier: Number(form.overtimeMultiplier), overtimeEligible: form.overtimeEligible, payPeriod: form.payPeriod, timeZone: defaultPayZone }) });
      setDetail(await api(path)); setPeople((await api("/api/dashboard/payroll")).people); setEditing(false); setMessage("Pay policy saved.");
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  const input = (label, name, type = "number", extra = {}) => type === "date" ? <label className={styles.field}>{label}<WorkDateField label={label} value={form[name]} onChange={value=>setForm({...form,[name]:value})}/></label> : <label className={styles.field}>{label}<input type={type} value={form[name]} onChange={event => setForm({ ...form, [name]: event.target.value })} {...extra}/></label>;
  return <section className={styles.workspace}>
    <header className={styles.header}><h2>{bonusesOnly ? "Review bonuses" : <ClockComment comment="Review completed time and pay, then manage the rates that apply to each person.">Payroll</ClockComment>}</h2>{zoneControl}</header>
    {error ? <p role="alert" className={styles.notice}>{error}</p> : null}
    {message ? <p role="status" className={styles.notice}>{message}</p> : null}
    <div className={styles.selection}>{dateRange||<TimecardDateRange fromDay={fromDay} throughDay={throughDay} setFromDay={setFromDay} setThroughDay={setThroughDay}/>}<label className={styles.field}>Employee or installer<WorkSelect label="Employee or installer" value={key} disabled={busy} onChange={value=>{setKey(value);setDetail(null);setEditing(false);setError("");setMessage("");}} options={[{value:"",label:"Choose a person"},...people.filter(person=>!installersOnly||person.kind==="installer").map(person=>({value:`${person.kind}:${person.id}`,label:`${person.name} · ${person.kind}${person.kind==="installer"&&!person.rateStatus?" · Rate not set":""}`}))]}/></label>{!bonusesOnly && !installersOnly && <PayrollRegisterDownload canWrite={canWrite}/>}</div>
    {bonusesOnly ? <ReviewBonuses key={key} canWrite={canWrite} personKey={key} range={effectiveRange}/> : <>
    {canWrite && !key && people.some(person=>person.kind==='installer'&&!person.rateStatus)?<section className={styles.section}><h3>Installers missing hourly rates</h3><p className={styles.description}>Their hours are saved. Set an effective rate so installers can see estimated pay.</p><div className={styles.tableWrap}><table className={styles.table}><thead><tr><th>Installer</th><th>Rate</th><th></th></tr></thead><tbody>{people.filter(person=>person.kind==='installer'&&!person.rateStatus).map(person=><tr key={person.id}><td>{person.name}</td><td>Not set</td><td><button className={styles.button} onClick={()=>{setKey(`installer:${person.id}`);setDetail(null);setEditing(true);}}>Set hourly rate</button></td></tr>)}</tbody></table></div></section>:null}
    {canWrite ? <AdpTimePanel key={key || "all"} rangeSuffix={effectiveRange} initialPersonKey={key}/> : null}
    {!key ? <div className={styles.empty}><h3>Choose whose payroll to review</h3><p className={styles.description}>Employees and installers are listed together. Their rate history and completed time will appear here.</p></div> : !detail ? <p className={styles.empty}>Loading payroll…</p> : <>
      {detail.reviewBonusCents > 0 && <section className={styles.section}><h3>Period earnings</h3><p>Earned Google review bonuses · {money(detail.reviewBonusCents)}</p>{detail.pay.estimatedGrossCents != null && <p>Estimated gross including bonuses · {money(detail.pay.estimatedGrossCents + detail.reviewBonusCents)}</p>}</section>}

      {detail.pay.salaryNeedsReview && <p role="alert">Review overtime or government-job earnings before finalizing salary pay.</p>}
      {detail.pay.missingRate ? <p role="alert" className={styles.notice}>Some completed hours have no applicable regular or travel rate. Check the rates and effective dates; recorded hours are saved.</p> : null}
      {detail.truncated ? <p role="alert" className={styles.notice}>Select a shorter date range to see complete totals.</p> : null}
      <section className={styles.section}>
        {kind === "employee" && !workerLabels[detail.policy?.workerClassification] && !workerLabels[detail.linkedClassification] && !dismissed[key] &&
          <aside className={styles.classificationWarning}>
            <span>Worker classification is unconfirmed.</span>
            {canWrite && <a href="#payroll-classification" onClick={() => { setEditing(true); requestAnimationFrame(() => document.querySelector('#payroll-classification button')?.focus()); }}>Set classification</a>}
            <button type="button" aria-label="Dismiss classification warning" onClick={() => setDismissed({...dismissed,[key]:true})}>Dismiss</button>
          </aside>}
        <div className={styles.heading}><div><h3>Completed time & pay</h3><p className={styles.description}>Travel: {detail.pay.travelHours.toFixed(2)} hours within the selected period.</p></div><p className={styles.payTotal}>Estimated gross<strong>{money(detail.pay.estimatedGrossCents)}</strong></p></div>
        <div className={styles.tableWrap}><table className={styles.table}><thead><tr><th>Date</th><th>Time type</th><th className={styles.number}>Hours</th><th className={styles.number}>Overtime</th><th className={styles.number}>Hourly rate</th><th className={styles.number}>Estimated gross</th></tr></thead><tbody>{detail.pay.lines.map((line, index) => <tr key={`${line.shiftId}:${line.day}:${index}`}><td><span className={styles.sourceDate}><TimeSourceBadge/>{line.day}</span></td><td className="capitalize">{line.timeType}</td><td className={styles.number}>{line.hours.toFixed(2)}</td><td className={styles.number}>{line.overtimeHours.toFixed(2)}</td><td className={styles.number}>{money(line.rateCents)}</td><td className={styles.number}>{money(line.estimatedGrossCents)}</td></tr>)}{detail.pay.salaryWeeks?.map(week => <tr key={week.week}><td>{week.week}</td><td>Salary week</td><td colSpan={3}/><td className={styles.number}>{money(week.amountCents)}</td></tr>)}{!detail.pay.lines.length && !detail.pay.salaryWeeks?.length ? <tr><td colSpan={6}>No completed time in this period.</td></tr> : null}</tbody><tfoot><tr><td colSpan={2}>Period total</td><td className={styles.number}>{detail.pay.totalHours.toFixed(2)}</td><td className={styles.number}>{detail.pay.overtimeHours.toFixed(2)}</td><td></td><td className={styles.number}>{money(detail.pay.estimatedGrossCents)}</td></tr></tfoot></table></div>
      </section>
      {canWrite ? <AdpImportedTime management kind={kind} personId={personId} rangeSuffix={effectiveRange}/> : null}
      <section className={styles.section}><div className={styles.heading}><div><h3>Rates & history</h3><p className={styles.description}>Each change applies from its effective date. Previous rates stay in history. To cover earlier recorded hours, choose an effective date on or before that work.</p></div>{canWrite && !editing ? <button className={`${styles.button} ${styles.primary}`} onClick={() => setEditing(true)}>Add rate change</button> : null}</div>
      {editing && canWrite ? <form onSubmit={save} className={styles.form}>
        <fieldset><legend>When & how this person is paid</legend><div className={styles.fields}>
          {input("Effective from", "effectiveFrom", "date", { required: true })}
          {kind === "employee" ? <label className={styles.field}>Pay type<WorkSelect label="Pay type" value={form.payType} onChange={value=>setForm({...form,payType:value})} options={[{value:"hourly",label:"Hourly"},{value:"salary",label:"Salary"}]}/></label> : null}
          {form.payType === "salary" && kind === "employee" ? <><label className={styles.field}>Salary agreement<WorkSelect label="Salary agreement" value={form.salaryBasis} onChange={salaryBasis=>setForm({...form,salaryBasis})} options={[{value:"weekly",label:"Weekly amount"},{value:"annual",label:"Annual amount"}]}/></label>{input(form.salaryBasis === "weekly" ? "Agreed weekly salary ($)" : "Annual salary ($)",form.salaryBasis === "weekly" ? "weeklySalary" : "annualSalary","number",{required:true,min:"0.01",step:"0.01"})}<label className={styles.check}><input type="checkbox" checked={form.clockRequired} onChange={e=>setForm({...form,clockRequired:e.target.checked})}/>Require clock-in</label><p>Salary weeks run Monday through Sunday. Partial-week estimates include the covered calendar days.</p></> : input("Regular rate ($ / hour)", "hourlyRate", "number", { required: true, min: "0.01", step: "0.01" })}
          {kind === "employee" && <><label id="payroll-classification" className={styles.field}>Worker classification<WorkSelect label="Worker classification" value={form.workerClassification} onChange={workerClassification=>setForm({...form,workerClassification})} options={[{value:"unknown",label:detail.linkedClassification ? "Use QuickBooks classification" : "Unconfirmed"},{value:"employee",label:"Employee"},{value:"contractor",label:"1099 contractor"}]}/></label>{input("Agreement or payroll reference","agreementNote","text",{maxLength:1000})}</>}
          {input("Travel rate ($ / hour)", "travelRate", "number", { min: "0", step: "0.01", placeholder: "Not configured" })}
        </div></fieldset>
        <fieldset><legend>Overtime</legend><label className={styles.check}><input type="checkbox" checked={form.overtimeEligible} onChange={event => setForm({ ...form, overtimeEligible: event.target.checked })}/>Eligible for overtime</label>{form.overtimeEligible ? <div className={styles.fields}>
          {input("Daily overtime after (hours)", "overtimeDailyHours", "number", { min: "0", max: "24", step: "0.25", required: true })}
          {input("Weekly overtime after (hours)", "overtimeWeeklyHours", "number", { min: "0", max: "168", step: "0.25", required: true })}
          {input("Overtime multiplier", "overtimeMultiplier", "number", { min: "1", max: "3", step: "0.05", required: true })}
        </div> : null}</fieldset>
        <fieldset className={styles.schedule}>
          <legend>Pay schedule</legend>
          <div className={styles.fields}>
            <div className={styles.field}>
              <span>Pay period</span>
              <WorkSelect label="Pay period" value={form.payPeriod} onChange={value => setForm({ ...form, payPeriod: value })} options={[{value:"weekly",label:"Weekly"},{value:"biweekly",label:"Biweekly"},{value:"semimonthly",label:"Twice monthly"}]}/>
            </div>

          </div>
        </fieldset>
        <div className={styles.actions}><button className={`${styles.button} ${styles.primary}`} disabled={busy}>{busy ? "Saving…" : "Save rate change"}</button><button type="button" className={styles.button} disabled={busy} onClick={() => setEditing(false)}>Cancel</button></div>
      </form> : null}
      <div className={styles.tableWrap}><table className={styles.table}><thead><tr><th>Effective from</th><th>Regular rate</th><th>Travel rate</th><th>Overtime</th><th>Time zone</th></tr></thead><tbody>{detail.policyHistory.map(policy => <tr key={policy.id}><td>{policy.effectiveFrom}</td><td>{policy.payType === "salary" ? `${money(Math.round(policy.annualSalaryCents / 52))} / week` : `${money(policy.hourlyRateCents)} / hour`}{policy.payType === "salary" && <small> · {policy.clockRequired ? "Clock-in required" : "Clock-in optional"}</small>}{policy.agreementNote && <div>{policy.agreementNote}</div>}</td><td>{policy.travelRateCents == null ? "Not configured" : `${money(policy.travelRateCents)} / hour`}</td><td>{policy.overtimeEligible ? `${policy.overtimeMultiplier}× · ${policy.overtimeDailyHours}h daily / ${policy.overtimeWeeklyHours}h weekly` : "Not eligible"}</td><td>{zoneLabel(policy.timeZone || defaultPayZone)}</td></tr>)}{!detail.policyHistory.length ? <tr><td colSpan={5}>No rates yet. Add the first rate change to calculate pay.</td></tr> : null}</tbody></table></div></section>
    </>}</>}
  </section>;
}
