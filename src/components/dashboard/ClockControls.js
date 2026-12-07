"use client";
import { useEffect, useState } from "react";
import AbsenceWindows from "./AbsenceWindows";
import ClockModal from "./ClockModal";
import styles from "./ClockControls.module.css";

export default function ClockControls({ state, busy, canWrite = true, onAction, autoError, clockInDisabled = false, workerName, skipLocation = false, installer=false, children, timecard = false, feedback }) {
  const [modal,setModal] = useState(null);
  const [window,setWindow] = useState(null);
  const [now,setNow] = useState(Date.now);
  useEffect(() => {
    if (!state.onMeal) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [state.onMeal]);
  const remaining = Math.max(0, Math.ceil((Date.parse(state.lastEventAt) + 31 * 60000 - now) / 1000));
  const lunchLocked = state.onMeal && !(remaining === 0);
  const endLabel = lunchLocked && Number.isFinite(remaining) ? `End lunch in ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2,"0")}` : "End lunch break";
  const type = state.onClock ? state.timeType || "regular" : "regular";
  if (timecard) return <section className={styles.timecard} aria-label="Timecard actions">
    <div className={styles.timecardActions}>
      <button type="button" disabled={!canWrite || busy || state.onClock || clockInDisabled} onClick={()=>setModal("clock_in")}>Check In</button>
      <button type="button" disabled={!canWrite || busy || !state.onClock || state.onMeal} onClick={()=>setModal("clock_out")}>Check Out</button>
      <button type="button" onClick={()=>setWindow("org")}>My Org Chart</button>
      <button type="button" disabled={!canWrite} onClick={()=>setWindow("request")}>Request Absence</button>
      <button type="button" onClick={()=>setWindow("manage")}>Manage Absence</button>
    </div>
    {canWrite && <div className={styles.shiftTools}>
      <span className={styles.shiftState}>{state.onMeal ? "On lunch break · unpaid" : state.onClock ? state.lastAction === "meal_end" ? "Back on the clock · recording worked time" : "Clocked in · recording worked time" : "Clocked out"}</span>
      {state.onClock && <button type="button" className={styles.lunch} disabled={busy || lunchLocked} onClick={()=>onAction(state.onMeal ? "meal_end" : "meal_start")}>{state.onMeal ? endLabel : "Start lunch break"}</button>}
    </div>}
    {feedback && <p role={feedback.tone === "error" ? "alert" : "status"} className={feedback.tone === "error" ? styles.failure : styles.success}>{feedback.message}</p>}
    {autoError && <p role="alert" className={styles.warning}>{autoError}</p>}
    {modal && <ClockModal skipLocation={skipLocation} installer={installer} action={modal} initialType={type} workerName={workerName} onClose={()=>setModal(null)} onConfirm={payload=>onAction(payload.action,payload.timeType,payload)}/>}
    {window && <AbsenceWindows key={window} mode={window} onClose={()=>setWindow(null)} onSwitch={setWindow}/>}
  </section>;
  return <section className={styles.clock} aria-label="Current shift">
    <div className={styles.status}><div><h2>{state.onMeal ? "On lunch break · unpaid" : state.onClock ? state.lastAction === "meal_end" ? "Back on the clock · recording worked time" : "Clocked in · recording worked time" : "Ready to start?"}</h2><p className={styles.hint}>{state.lastEventAt ? `Last clock action · ${new Date(state.lastEventAt).toLocaleString()}` : state.onMeal ? "Your shift resumes when you end lunch." : state.onClock ? "Your shift is recording. Choose the next action below." : installer ? "Clock in when you arrive at the job site." : "Choose your job, then clock in."}</p></div></div>
    <div className={styles.body}>{children}
    {canWrite ? <>
      <div className={styles.actions}>{!state.onClock ? <button className={styles.primary} disabled={busy || clockInDisabled} onClick={() => setModal("clock_in")}>{busy ? "Saving…" : "Clock in"}</button> : state.onMeal ? <button className={styles.primary} disabled={busy || lunchLocked} onClick={() => onAction("meal_end")}>{busy ? "Saving…" : endLabel}</button> : <><button className={styles.primary} disabled={busy} onClick={() => setModal("clock_out")}>{busy ? "Saving…" : "Clock out"}</button><button disabled={busy} onClick={() => onAction("meal_start")}>Start lunch break</button></>}</div>
      {!skipLocation && <p className={styles.hint}>Your location is saved when you clock in or out.</p>}
      {autoError ? <p role="alert" className={styles.warning}>{autoError}</p> : null}
    </> : <p className={styles.hint}>You have view-only access to this timecard.</p>}
    </div>
    {modal&&<ClockModal skipLocation={skipLocation} installer={installer} action={modal} initialType={type} workerName={workerName} onClose={()=>setModal(null)} onConfirm={payload=>onAction(payload.action,payload.timeType,payload)}/>}
  </section>;
}
