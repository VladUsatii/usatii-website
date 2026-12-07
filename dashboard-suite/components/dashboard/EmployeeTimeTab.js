"use client";
import TimecardPersonDrawer from "./TimecardPersonDrawer";
import TimecardLocation from "./TimecardLocation";
import TimecardZone, { payrollZone } from "./TimecardZone";
import dialog from "./WorkDialogs.module.css";
import ReimbursementAccounting from "./ReimbursementAccounting";
import CheckoutReview from "./CheckoutReview";
import CommissionReview from "./CommissionReview";
import ClockComment from "@/components/dashboard/ClockComment";
import { requestedView } from "@/lib/dashboard-feature-search";
import { motion, useReducedMotion } from "framer-motion";
import OnClockLocation from "./OnClockLocation";
import TimecardCalendar from "./TimecardCalendar";
import DateInput from "@/components/ui/DateTimeSelector";


import { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronRight, ClipboardCheck, Clock3, FileClock, Users } from "lucide-react";
import styles from "@/components/dashboard/SalesTab.module.css";
import layout from "./TimecardLayout.module.css";
import WorkSelect from "./WorkSelect";
import EmployeePayouts from "./EmployeePayouts";
import TimecardPaypalInvoices, { useTimecardPaypalInvoices } from "./TimecardPaypalInvoices";
import PayrollPanel from "./PayrollPanel";
import AdpTimePanel from "./AdpTimePanel";
import { useAdpImportedTime } from "./AdpImportedTime";
import TimeSourceBadge from "./TimeSourceBadge";
import ShiftLunch, { shiftStatus } from "./ShiftLunch";
import ClockControls from "./ClockControls";
import { useAutoTravel } from "@/lib/time/use-auto-travel";
import { getClockLocation } from "@/lib/time/client-location";
import { shiftDateKey, zoneLabel, fromZonedDateTime, zonedDateTime } from "@/lib/calendar-time";
import { nearbyPaypalPeriods } from "@/lib/time/paypal-periods";
import { TimecardDateRange } from "./TimecardDateRange";

const field = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900";
const button = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50";
const primary = "rounded-lg bg-slate-950 px-3 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50";
const money = (cents) => cents == null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(cents) / 100);
const formatStamp = (value, timeZone) => value ? new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone, timeZoneName: "short" }) : "—";
const hours = (value) => Number(value || 0).toFixed(2);
const localInput = (value, timeZone) => value && Number.isFinite(+new Date(value)) ? zonedDateTime(value, timeZone) : "";

async function api(path, options) {
  const response = await fetch(path, { cache: "no-store", headers: { "Content-Type": "application/json" }, ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Unable to manage timecard.");
  return data;
}

function saveCsv(name, rows) {
  const text = rows.map((row) => row.map((cell) => `"${String(cell ?? "").replaceAll('"', '""')}"`).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a"); link.href = url; link.download = name; link.click(); URL.revokeObjectURL(url);
}

function ShiftTable({ timeZone, shifts, staffUserId, rangeSuffix, fromDay, throughDay, showLocation, onRequestEdit }) {
  const stamp = value => formatStamp(value, timeZone);
  const paypal = useTimecardPaypalInvoices(staffUserId);
  const { records, error } = useAdpImportedTime({ personId: staffUserId, rangeSuffix });
  const columnCount = 6 + Number(Boolean(showLocation)) + Number(Boolean(onRequestEdit));
  const payouts = (paypal?.invoices || []).filter(invoice => ["PAID", "MARKED_AS_PAID"].includes(invoice.status) &&
    (!fromDay || invoice.payday >= fromDay) && (!throughDay || invoice.payday <= throughDay));
  const rows = [
    ...shifts.map(shift => ({ key: `shift:${shift.id}`, sort: shift.startedAt, shift })),
    ...records.map(adp => ({ key: `adp:${adp.id}`, sort: adp.startedAt || adp.day, adp })),
    ...payouts.map(payout => ({ key: `paypal:${payout.startDay}`, sort: payout.payday, payout })),
  ].sort((a, b) => b.sort.localeCompare(a.sort));

  return <div className={layout.tableWrap}>
    {error ? <p role="alert" className="p-3 text-sm">{error}</p> : null}
    <table className={layout.table}>
      <thead><tr>
        <th>Clock in / Date</th><th>Clock out</th><th>Time type</th>
        {showLocation ? <th>Location</th> : null}
        <th>Lunch</th><th>Worked</th><th>Status</th>{onRequestEdit ? <th>Actions</th> : null}
      </tr></thead>
      <tbody>
        {rows.map(({ key, shift, adp, payout }) => {
          if (payout) return <tr key={key}>
            <td className={layout.paydayCell}>
              <svg className={layout.paydayBrace} aria-hidden="true" viewBox="0 0 10 40" preserveAspectRatio="none">
                <path d="M9 1C5 1 5 4 5 9V13C5 17 4 20 1 20C4 20 5 23 5 27V31C5 36 5 39 9 39"
                  fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>
              </svg>
              {payout.payday} (scheduled payday)
            </td><td>—</td><td>PayPal payout</td>
            {showLocation ? <td>—</td> : null}<td>—</td><td>—</td>
            <td>Paid {money(Number(payout.amount) * 100)} · {payout.startDay} to {payout.endDay}</td>
            {onRequestEdit ? <td/> : null}
          </tr>;
          if (adp) return <tr key={key} className={layout.adpRow}>
            <td><span className="inline-flex items-center gap-3"><TimeSourceBadge source="adp"/>{adp.startedAt ? stamp(adp.startedAt) : adp.day}</span></td>
            <td>{adp.endedAt ? stamp(adp.endedAt) : "—"}</td><td>{adp.timeType === "other" ? adp.entryCode || "Other" : adp.timeType}</td>
            {showLocation ? <td>—</td> : null}<td>—</td>
            <td>{adp.hours == null ? "—" : `${hours(adp.hours)} h`}</td>
            <td>{adp.status === "conflict" ? "Needs review" : adp.status === "open" ? "In progress" : "Recorded"}</td>
            {onRequestEdit ? <td/> : null}
          </tr>;
          return <tr key={key}>
            <td><span className="inline-flex items-center gap-3"><TimeSourceBadge/><ClockComment comment={shift.clockInComment}>{stamp(shift.startedAt)}</ClockComment></span></td>
            <td><ClockComment comment={shift.clockOutComment}>{stamp(shift.endedAt)}</ClockComment></td><td>{shift.timeType || "regular"}</td>
            {showLocation ? <td>{[shift.clockInLocation, shift.clockOutLocation].map((location, index) => location ?
              <a key={index} className="mr-2 underline" href={`https://maps.google.com/?q=${location.latitude},${location.longitude}`} target="_blank" rel="noreferrer">{index ? "Out" : "In"}</a> : null)}</td> : null}
            <td><ShiftLunch shift={shift} formatTime={stamp}/></td><td>{hours(shift.workedHours)} h</td><td>{shiftStatus(shift)}</td>
            {onRequestEdit ? <td><button className="text-sm font-medium underline" onClick={() => onRequestEdit(shift)}>Request edit</button></td> : null}
          </tr>;
        })}
        {!rows.length ? <tr><td colSpan={columnCount}>No timecard entries in this period.</td></tr> : null}
      </tbody>
    </table>
  </div>;
}

function RequestTable({ items, stamp, review, busy }) {
  return <div className={layout.tableWrap}><table className={layout.table}>
    <thead><tr>{["Clock in", "Clock out", "Lunch", "Reason", "Status", review ? "Actions" : "Review note"].map(title => <th key={title}>{title}</th>)}</tr></thead>
    <tbody>{items.map(item => <tr key={item.id}>
      <td>{stamp(item.proposed_start_at)}</td><td>{stamp(item.proposed_end_at)}</td>
      <td>{item.proposed_meal_minutes} min</td><td>{item.reason}</td><td className="capitalize">{item.status}</td>
      <td>{review ? <div className="flex gap-2"><button className={dialog.primary} disabled={busy} onClick={() => review(item, "approved")}>Approve</button>
        <button className={dialog.button} disabled={busy} onClick={() => review(item, "rejected")}>Reject</button></div> : item.review_note || "—"}</td>
    </tr>)}{!items.length && <tr><td colSpan={6}>No edit requests.</td></tr>}</tbody>
  </table></div>;
}

function EmployeeAnalytics({ pay }) {
  const days = new Map();
  for (const line of pay?.lines || []) {
    const row = days.get(line.day) || { day: line.day, hours: 0, regular: 0, overtime: 0, gross: null };
    row.hours += line.hours; row.regular += line.regularHours; row.overtime += line.overtimeHours;
    if (line.estimatedGrossCents != null) row.gross = (row.gross || 0) + line.estimatedGrossCents;
    days.set(line.day, row);
  }
  return <div className={layout.tableWrap}><table className={layout.table}><thead><tr><th>Date</th><th>Worked</th><th>Regular</th><th>Overtime</th><th>Estimated gross</th></tr></thead><tbody>{[...days.values()].reverse().map(row => <tr key={row.day}><td>{row.day}</td><td>{hours(row.hours)} h</td><td>{hours(row.regular)} h</td><td>{hours(row.overtime)} h</td><td>{money(row.gross)}</td></tr>)}{!days.size ? <tr><td colSpan={5}>No completed shifts in this period.</td></tr> : null}</tbody><tfoot><tr><td>Total</td><td>{hours(pay?.totalHours)} h</td><td>{hours(pay?.regularHours)} h</td><td>{hours(pay?.overtimeHours)} h</td><td>{money(pay?.estimatedGrossCents)}</td></tr></tfoot></table></div>;
}

export function EmployeeTimeTab({canReviewCommissions=false} = {}) {
  const [timeZone, setTimeZone] = useState(payrollZone);
  const stamp = value => formatStamp(value, timeZone);
  const [own, setOwn] = useState(null), [roster, setRoster] = useState([]), [selected, setSelected] = useState(null);
  const reducedMotion = useReducedMotion();
  const [clockFeedback, setClockFeedback] = useState(null);
  const [employeesExpanded, setEmployeesExpanded] = useState(() => requestedView("time","timeView") === "team");
  const [employeeView, setEmployeeView] = useState(() => requestedView("time","employeeView") || "shifts");
  const [selectedId, setSelectedId] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("employeeId") || ""), [selectedView, setView] = useState(() => requestedView("time", "timeView") || "mine"), [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), [message, setMessage] = useState("");
  const [fromDay, setFromDay] = useState(() => nearbyPaypalPeriods()[1].startDay);
  const [throughDay, setThroughDay] = useState(() => nearbyPaypalPeriods()[1].endDay);
  const [checkoutAt,setCheckoutAt] = useState(() => {
    if (typeof window === "undefined") return null;
    const ended = new URLSearchParams(window.location.search).get("reviewCheckout");
    return ended && Number.isFinite(Date.parse(ended)) ? ended : null;
  });
  const [correction, setCorrection] = useState(null);
  const rangeZone = ["payroll","bonuses"].includes(selectedView) ? payrollZone : timeZone;
  const range = new URLSearchParams({from:fromZonedDateTime(fromDay + "T00:00", rangeZone), to:fromZonedDateTime(shiftDateKey(throughDay, 1) + "T00:00", rangeZone)});
  const rangeSuffix = range.size ? `?${range}` : "";
  const approvalPeople = roster.filter(item => item.pendingCorrections > 0);
  const approvalId = approvalPeople.some(item => item.employee.id === selectedId) ? selectedId : approvalPeople[0]?.employee.id;
  const detailId = selectedView === "approvals" ? approvalId : selectedId;
  const selectedPath = detailId ? `/api/dashboard/time?staffUserId=${encodeURIComponent(detailId)}${rangeSuffix ? `&${rangeSuffix.slice(1)}` : ""}` : "";
  const refresh = useCallback(async () => {
    const mine = await api(`/api/dashboard/time${rangeSuffix}`);
    setOwn(mine);
    if (mine.isAdmin || mine.canPayOut) setRoster((await api(`/api/dashboard/time?summary=1${rangeSuffix ? `&${rangeSuffix.slice(1)}` : ""}`)).employees || []);
  }, [rangeSuffix]);
  useEffect(() => { refresh().catch((failure) => setError(failure.message)); }, [refresh]);
  useEffect(() => {
    if (!selectedPath || !own?.isAdmin) { setSelected(null); return; }
    let cancelled = false;
    setSelected(null);
    api(selectedPath).then(data => { if (!cancelled) setSelected(data); }).catch((failure) => { if (!cancelled) setError(failure.message); });
    return () => { cancelled = true; };
  }, [selectedPath, own?.isAdmin]);
  useEffect(() => {
    if (!selectedId && roster.length) {
      const invoice = new URLSearchParams(window.location.search).get("timecardInvoice");
      const employee = invoice && roster.find(item => item.employee.email?.toLowerCase() === "vladusatii@gmail.com");
      setSelectedId((employee || roster[0]).employee.id);
    }
  }, [selectedId, roster]);
  useEffect(() => {
    if (own && ((selectedView === "team" && !own.isAdmin && !own.canPayOut) || (selectedView === "approvals" && !own.isAdmin) || (!own.canWrite && selectedView === "approvals"))) setView("mine");
  }, [selectedView, roster, selectedId, own]);

  useEffect(() => { if (own && !own.canManagePay && employeeView === "pay") setEmployeeView("shifts"); }, [own, employeeView]);

  useEffect(() => { const update = () => refresh(); window.addEventListener("employee-clock-updated", update); return () => window.removeEventListener("employee-clock-updated", update); }, [refresh]);

  async function mutate(payload, success) {
    const isClock = payload.operation === "clock";
    setBusy(true); setError(""); setMessage("");
    if (isClock) setClockFeedback(null);
    try {
      if (payload.operation === "clock") {
        payload = { ...payload, timeType: payload.timeType || "regular" };
        if (payload.action === "clock_in" && !own?.isAdmin) payload.location = payload.location || await getClockLocation();
      }
      const saved = await api("/api/dashboard/time", { method: "POST", body: JSON.stringify(payload) });
      if (isClock) setClockFeedback({ tone: "success", message: ({ clock_in: "Checked in", clock_out: "Checked out", meal_start: "Lunch break started", meal_end: "Back on the clock — worked time is recording" })[payload.action] || success });
      else setMessage(success);
      try {
        await refresh();
        if (selectedPath && own?.isAdmin) setSelected(await api(selectedPath));
      } catch (failure) { setError("Saved. Could not refresh timecard: " + failure.message); }
      return payload.action === "clock_out" ? saved : true;
    } catch (failure) {
      if (isClock) setClockFeedback({ tone: "error", message: failure.message });
      else setError(failure.message);
      return false;
    }
    finally { setBusy(false); }
  }
  function openCorrection(shift = null) {
    setCorrection({ location: shift?.clockInLocation || shift?.clockOutLocation, locationLabel: shift?.clockInLocation ? "Clock-in location" : "Clock-out location", shiftId: shift?.id || null, originalStart: shift?.startedAt, originalEnd: shift?.endedAt, startedAt: localInput(shift?.startedAt, timeZone), endedAt: localInput(shift?.endedAt, timeZone), mealMinutes: String(Math.round(shift?.mealMinutes || 0)), reason: "" });
    setError("");
  }
  function submitCorrection(event) {
    event.preventDefault();
    let start, end;
    try {
      start = fromZonedDateTime(correction.startedAt, timeZone, correction.originalStart);
      end = fromZonedDateTime(correction.endedAt, timeZone, correction.originalEnd);
    } catch (error) { setError(error.message); return; }
    if (end <= start) { setError("Check the shift start and end times."); return; }
    void mutate({ operation: "request_correction", shiftId: correction.shiftId, startedAt: start, endedAt: end, mealMinutes: Number(correction.mealMinutes), reason: correction.reason }, "Correction request sent to an admin.").then((saved) => { if (saved) { setCorrection(null); setView("requests"); } });
  }
  const autoTravelError = useAutoTravel({ enabled: own?.canWrite && own?.state?.autoTravelEnabled, onClock: own?.state?.onClock, onMeal: own?.state?.onMeal, timeType: own?.state?.timeType, manualTypeUntil: own?.state?.manualTypeUntil, busy, onSwitch: (type, location) => mutate({operation: "clock", action: "time_type_change", location, timeType: type, timeTypeSource: "auto", requestId: crypto.randomUUID()}, `Automatically switched to ${type} time.`) });
  if (!own) return <div className="p-6 text-sm text-slate-600">Loading timecard…{error ? <p className="mt-2 text-rose-700">{error}</p> : null}</div>;
  const canWrite = own.canWrite === true, isAdmin = own.isAdmin === true;
  const views = [...(own.canViewReimbursements ? [["reimbursements","Reimbursements",ClipboardCheck]] : []),...(canReviewCommissions ? [["commissions","Commission review",ClipboardCheck]] : []),...(canWrite ? [["calendar", "Calendar", FileClock]] : []),...(own.canManagePay ? [["payroll", "Payroll", Users], ["bonuses", "Review bonuses", ClipboardCheck]] : []), ["mine", "My timecard", Clock3], ["requests", "My edit requests", FileClock], ...(isAdmin || own.canPayOut ? [["team", "Employees", Users], ...(isAdmin && canWrite ? [["approvals", "Approvals", ClipboardCheck]] : [])] : [])];
  const view = views.some(([id]) => id === selectedView) ? selectedView : "mine";
  const zoneControl = <TimecardZone value={timeZone} onChange={setTimeZone}/>;
  const state = own.state || {};
  const clockControls = <ClockControls timecard skipLocation={isAdmin} feedback={clockFeedback} workerName={own.employee?.name} state={state} busy={busy} canWrite={canWrite} autoError={autoTravelError} onAction={(action, type, details = {}) => mutate({...details, operation:"clock", action, ...(type ? {timeType:type} : {}), requestId:details.requestId||crypto.randomUUID()}, action === "time_type_change" ? "Time type updated. Your shift continues." : "Clock action saved.")}/>;
  return <section className={styles.workspace} aria-label="Timecard workspace">
    {checkoutAt && canWrite && <CheckoutReview submittedAt={checkoutAt} onClose={()=>{
      setCheckoutAt(null);
      const url=new URL(window.location.href);
      url.searchParams.delete("reviewCheckout");
      window.history.replaceState(window.history.state,"",url);
    }}/>}
    {correction && canWrite && <TimecardPersonDrawer name={correction.shiftId ? "Request a time edit" : "Report missing shift"} onClose={()=>{if (!busy) setCorrection(null);}}>
      <TimecardLocation location={correction.location} label={correction.location ? correction.locationLabel : "Shift location"} detail={correction.location ? "Recorded with the shift punch." : "No location was recorded for this shift."}/>
      <form className={dialog.body + " grid gap-4"} onSubmit={submitCorrection}>
        {correction.shiftId && <div className="border-l-2 border-amber-400 pl-3">
          <p className="font-semibold">Recorded shift</p>
          <p>{stamp(correction.originalStart)} – {stamp(correction.originalEnd)}</p>
        </div>}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid min-w-0 gap-1">Clock-in<DateInput className={field} type="datetime-local" required value={correction.startedAt} onChange={e=>setCorrection({...correction,startedAt:e.target.value})}/></label>
          <label className="grid min-w-0 gap-1">Clock-out<DateInput className={field} type="datetime-local" required value={correction.endedAt} onChange={e=>setCorrection({...correction,endedAt:e.target.value})}/></label>
        </div>
        <p className="text-xs text-slate-600">Times shown in {zoneLabel(timeZone)}.</p>
        <label className={dialog.field}>Unpaid lunch (minutes)<input type="number" min="0" max="360" required value={correction.mealMinutes} onChange={e=>setCorrection({...correction,mealMinutes:e.target.value})}/></label>
        <label className={dialog.field}>Reason for the request<textarea rows={3} required minLength={5} maxLength={2000} value={correction.reason} onChange={e=>setCorrection({...correction,reason:e.target.value})}/></label>
        {error && <p role="alert" className="text-rose-700">{error}</p>}
        <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
          <button type="button" className={dialog.button} disabled={busy} onClick={()=>setCorrection(null)}>Cancel</button>
          <button className={dialog.primary} disabled={busy}>{busy ? "Sending…" : "Send request"}</button>
        </div>
      </form>
    </TimecardPersonDrawer>}
    <aside className={styles.sidebar}><nav className={layout.tree} aria-label="Timecard views">{views.map(([id, label, Icon]) => {
      const employeeGroup = id === "team";
      const isExpanded = employeesExpanded;
      return <div key={id}><button className={`${styles.sideItem} ${view === id ? styles.sideActive : ""}`} aria-current={!employeeGroup && view === id ? "page" : undefined} aria-expanded={employeeGroup ? isExpanded : undefined} aria-controls={employeeGroup ? `timecard-${id}-employees` : undefined} onClick={() => employeeGroup ? setEmployeesExpanded(current => !current) : setView(id)}><Icon size={16}/>{label}{employeeGroup ? (isExpanded ? <ChevronDown size={14} className={layout.chevron}/> : <ChevronRight size={14} className={layout.chevron}/>) : null}</button>{employeeGroup && isExpanded ? <div id={`timecard-${id}-employees`}>{roster.map(item => <button key={item.employee.id} disabled={busy} className={`${layout.child} ${view === id && selectedId === item.employee.id ? layout.selected : ""}`} aria-current={view === id && selectedId === item.employee.id ? "page" : undefined} onClick={() => { setSelectedId(item.employee.id); setView(id); }}>{item.employee.name}</button>)}{!roster.length ? <p className={layout.empty}>No employees.</p> : null}</div> : null}</div>;
    })}</nav></aside>
    <motion.div className={`${styles.main} ${layout.main}`}
      animate={clockFeedback ? {
        backgroundColor: [clockFeedback.tone === "success" ? "#dcfce7" : "#ffe4e6", "#ffffff"],
        x: reducedMotion || clockFeedback.tone === "success" ? 0 : [0, -5, 5, -3, 3, 0],
      } : { backgroundColor: "#ffffff", x: 0 }}
      transition={{ backgroundColor: { duration: reducedMotion ? 0 : 1.4 }, x: { duration: 0.35 } }}>

      {error ? <p role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p> : null}
      {message ? <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p> : null}
      {view === "reimbursements" && <ReimbursementAccounting zoneControl={zoneControl} timeZone={timeZone} fromDay={fromDay} throughDay={throughDay} setFromDay={setFromDay} setThroughDay={setThroughDay}/>}
      {view === "commissions" && <CommissionReview zoneControl={zoneControl}/>}
      {view === "calendar" && canWrite ? <TimecardCalendar zoneControl={zoneControl} timeZone={timeZone}/> : null}
      {["payroll","bonuses"].includes(view) && own.canManagePay ? <PayrollPanel bonusesOnly={view === "bonuses"} zoneControl={zoneControl} rangeSuffix={rangeSuffix} initialPersonKey={selectedId ? `employee:${selectedId}` : ""} dateRange={<TimecardDateRange fromDay={fromDay} throughDay={throughDay} setFromDay={setFromDay} setThroughDay={setThroughDay}/>}/> : null}
      <OnClockLocation enabled={canWrite && state.onClock}/>
      {view === "mine" ? <>
        {own.clockRequired === false && !state.onClock ? <details><summary>Clock-in optional · record time</summary>{clockControls}</details> : clockControls}

        <div className={`${layout.toolbar} ${layout.filterStrip}`}><TimecardDateRange fromDay={fromDay} setFromDay={setFromDay} throughDay={throughDay} setThroughDay={setThroughDay}/>{zoneControl}</div><div className={`${styles.panel} ${layout.panel}`}><div className={styles.panelHeader}><h3>Shifts</h3><span className="text-xs text-slate-500">{hours(own.pay?.totalHours)} h · estimated gross {money(own.pay?.estimatedGrossCents)}</span></div>{(own.adjustmentNotices||[]).map(n=><p key={n.id}>{n.message}</p>)}<ShiftTable timeZone={timeZone} key={`mine:${rangeSuffix}`} shifts={own.shifts || []} rangeSuffix={rangeSuffix} fromDay={fromDay} throughDay={throughDay} onRequestEdit={canWrite ? openCorrection : undefined}/></div>
      </> : null}
      {view === "requests" ? <>
        <div className={`${styles.header} ${layout.header}`}><h2>Submitted edits</h2>{canWrite ? <button className={button} onClick={() => openCorrection()}>Report missing shift</button> : null}{zoneControl}</div>

        <div className={`${styles.panel} ${layout.panel}`}><div className={styles.panelHeader}><h3>Requests</h3></div><RequestTable items={own.corrections || []} stamp={stamp}/></div>
      </> : null}
      {!isAdmin && own.canPayOut && view === "team" && selectedId ? <>
        <div className={`${styles.header} ${layout.header}`}><h2>{roster.find(item => item.employee.id === selectedId)?.employee.name}</h2>{zoneControl}</div>
        <nav className={layout.detailTabs} aria-label="Employee detail views"><button className={layout.detailActive} aria-current="page">Pay Out</button></nav>
        <TimecardPaypalInvoices key={selectedId} staffUserId={selectedId}>
          <div className={layout.toolbar}><TimecardDateRange fromDay={fromDay} setFromDay={setFromDay} throughDay={throughDay} setThroughDay={setThroughDay}/></div>
          <EmployeePayouts key={selectedId + rangeSuffix} staffUserId={selectedId} rangeSuffix={rangeSuffix}/>
        </TimecardPaypalInvoices>
      </> : null}
      {isAdmin && ["team", "approvals"].includes(view) ? <>
        <div className={`${styles.header} ${layout.header}`}><h2>{view === "approvals" ? "Requests to review" : selected?.employee?.name || "Loading employee…"}</h2>{zoneControl}</div>
        {view === "team" && employeeView === "payout" ? null : <div className={layout.toolbar}><TimecardDateRange fromDay={fromDay} setFromDay={setFromDay} throughDay={throughDay} setThroughDay={setThroughDay}/></div>}
        {view === "approvals" && approvalId ? <div className={layout.toolbar}><label className="block max-w-xs text-sm">Employee<WorkSelect label="Employee to review" value={approvalId} onChange={setSelectedId} options={approvalPeople.map(item=>({value:item.employee.id,label:`${item.employee.name} · ${item.pendingCorrections} pending`}))}/></label></div> : null}
        <div className="min-w-0">{selected && selected.employee.id === detailId ? <>
          
          {view === "team" ? <nav className={layout.detailTabs} aria-label="Employee detail views">{[["shifts","Timecard"],["analytics","Analytics"],...((own.canPayOut || canWrite) ? [["payout","Pay Out"]] : []),...(own.canManagePay ? [["pay","Pay settings"]] : []),["audit","Audit history"]].map(([id,label]) => <button key={id} aria-current={employeeView === id ? "page" : undefined} className={employeeView === id ? layout.detailActive : ""} onClick={() => setEmployeeView(id)}>{label}</button>)}</nav> : null}
          {view === "team" && employeeView === "payout" && (own.canPayOut || canWrite) ? <TimecardPaypalInvoices key={selectedId} staffUserId={selectedId}>
            <div className={layout.toolbar}><TimecardDateRange fromDay={fromDay} setFromDay={setFromDay} throughDay={throughDay} setThroughDay={setThroughDay}/></div>
            {own.canPayOut ? <EmployeePayouts key={selectedId + rangeSuffix} staffUserId={selectedId} rangeSuffix={rangeSuffix}/> : null}
          </TimecardPaypalInvoices> : null}
          {view === "team" && employeeView === "analytics" ? <EmployeeAnalytics pay={selected.pay}/> : null}
          {view === "team" && employeeView === "shifts" ? <><div className={`${styles.panel} ${layout.panel}`}><div className={styles.panelHeader}><h3>Shifts</h3><button className={button} onClick={() => saveCsv(`employee-time-${selected.employee.id}.csv`, [["Start", "End", "Lunch minutes", "Worked hours", "Corrected"], ...(selected.shifts || []).map((shift) => [shift.startedAt, shift.endedAt, shift.mealMinutes, hours(shift.workedHours), shift.corrected ? "Yes" : "No"])])}>Export shifts</button></div>{own.canManagePay ? <AdpTimePanel key={selected.employee.id} rangeSuffix={rangeSuffix} initialPersonKey={`employee:${selected.employee.id}`}/> : null}<ShiftTable timeZone={timeZone} key={`${selected.employee.id}:${rangeSuffix}`} shifts={selected.shifts || []} staffUserId={selected.employee.id} rangeSuffix={rangeSuffix} fromDay={fromDay} throughDay={throughDay} showLocation/></div><div className={`${styles.panel} ${layout.panel}`}><div className={styles.panelHeader}><h3>Clock events</h3></div><div className={layout.tableWrap}><table className={layout.table}><thead><tr><th>Action</th><th>Recorded at</th><th>Time type</th><th>Source</th></tr></thead><tbody>{(selected.events || []).map(event => <tr key={event.id}><td>{event.action.replaceAll("_", " ")}</td><td>{stamp(event.captured_at)}</td><td>{event.time_type || "regular"}</td><td>{event.source}{event.time_type_source === "auto" ? " · automatic" : ""}</td></tr>)}</tbody></table></div></div></> : null}
          {view === "approvals" ? <div className={`${styles.panel} ${layout.panel}`}><div className={styles.panelHeader}><h3>Pending edit requests</h3></div><RequestTable items={(selected.corrections || []).filter(item => item.status === "pending")} stamp={stamp} busy={busy} review={(item,decision) => mutate({operation:"review_correction", correctionId:String(item.id), decision}, decision === "approved" ? "Correction approved." : "Correction rejected.")}/></div> : null}
          {view === "team" && employeeView === "pay" && own.canManagePay ? <button className={button} onClick={() => setView("payroll")}>Manage employee and installer pay in Payroll</button> : null}
          {view === "team" && employeeView === "audit" ? <div className={`${styles.panel} ${layout.panel}`}><div className={styles.panelHeader}><h3>Audit events</h3></div><div className={layout.tableWrap}><table className={layout.table}><thead><tr><th>Recorded at</th><th>Action</th><th>Actor</th></tr></thead><tbody>{(selected.audit || []).map(entry => <tr key={entry.id}><td>{stamp(entry.created_at)}</td><td>{entry.action.replaceAll("_", " ")}</td><td>{entry.actor_user_id}</td></tr>)}{!selected.audit?.length ? <tr><td colSpan={3}>No audit events in this period.</td></tr> : null}</tbody></table></div></div> : null}
        </> : view === "approvals" && !approvalId ? <RequestTable items={[]} stamp={stamp} review/> : <p className="p-5 text-sm text-slate-500">{view === "approvals" ? (approvalId ? "Loading requests…" : "No pending edit requests.") : "Select an employee."}</p>}</div>
      </> : null}
    </motion.div>
  </section>;
}
