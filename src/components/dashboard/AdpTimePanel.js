"use client";
import { useCallback, useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { zoneOptions } from "@/lib/calendar-time";
import WorkDateField from "./WorkDateField";
import WorkSelect from "./WorkSelect";
import TimeSourceBadge from "./TimeSourceBadge";
import styles from "./PayrollPanel.module.css";
import adp from "./AdpTimePanel.module.css";

const endpoint = "/api/dashboard/payroll/adp";
const defaults = () => ({ kind: "employee", personId: "", associateOID: "", workAssignmentID: "", positionID: "", regularCode: "", travelCode: "", importEnabled: false, exportEnabled: false, timeZone: "America/Los_Angeles", schedule: { enabled: false, direction: "import", time: "18:00", timeZone: "America/Los_Angeles", weekdays: [1,2,3,4,5], lookbackDays: 14 } });
async function api(body) {
  const response = await fetch(endpoint, { cache: "no-store", ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Unable to connect to ADP.");
  return data;
}
function plainError(error) {
  const message = String(error?.message || "");
  if (/setup|certificate|product|credentials|authenticated/i.test(message)) return "ADP isn't connected yet. Your payroll administrator can finish the connection.";
  if (/permission|access|forbidden/i.test(message)) return "You don't have permission to sync this time.";
  if (/customer assignments|customer\/job|customer filtering/i.test(message)) return "Choose installers when exporting time for a customer.";
  if (/reconcile|conflict|match every|overlap/i.test(message)) return "Some time needs review in ADP before it can sync.";
  if (/range|90 days/i.test(message)) return "Choose a date range of up to 90 days.";
  return "Couldn't complete the ADP update. Check the selection and try again.";
}

// This is an inline addition to the existing Timecard/Payroll screens, not a new workspace.
export default function AdpTimePanel({ rangeSuffix = "", initialPersonKey = "", fromDay, throughDay }) {
  const [data, setData] = useState(null), [optionsOpen, setOptionsOpen] = useState(false), [settingsOpen, setSettingsOpen] = useState(false);
  const [scope, setScope] = useState("current"), [chosen, setChosen] = useState([]), [form, setForm] = useState(null);
  const [customerId, setCustomerId] = useState(""), [periodStart, setPeriodStart] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [message, setMessage] = useState("");
  const [preview, setPreview] = useState(null), [previewKey, setPreviewKey] = useState("");
  const load = useCallback(async () => setData(await api()), []);
  useEffect(() => { let active = true; api().then(value => { if (active) setData(value); }).catch(() => {}); return () => { active = false; }; }, []);
  useEffect(() => {
    if (!data?.jobs.some(job => ["queued","pending","running"].includes(job.status))) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") load().catch(() => {}); }, 15000);
    return () => clearInterval(timer);
  }, [data, load]);
  const mappings = data?.mappings || [], people = data?.people || [];
  const current = mappings.find(mapping => `${mapping.kind}:${mapping.personId}` === initialPersonKey);
  const selected = scope === "all" ? mappings.map(mapping => mapping.id) : scope === "choose" ? chosen : current ? [current.id] : [];
  const name = (kind, id) => people.find(person => person.kind === kind && person.id === id)?.name || "Selected person";
  const range = new URLSearchParams(rangeSuffix.replace(/^\?/, ""));
  if (!range.size && fromDay && throughDay) { range.set("from", new Date(`${fromDay}T00:00:00`).toISOString()); const end = new Date(`${throughDay}T00:00:00`); end.setDate(end.getDate()+1); range.set("to",end.toISOString()); }
  const parameters = { from: range.get("from") || new Date(Date.now()-30*86400000).toISOString(), to: range.get("to") || new Date().toISOString(), customerId: customerId.trim() || null, ...(periodStart ? { periodStart } : {}) };
  const selectionKey = JSON.stringify([selected, parameters]), validPreview = preview && previewKey === selectionKey;
  const selectedMappings = mappings.filter(mapping => selected.includes(mapping.id));
  const latest = data?.jobs.find(job => selectedMappings.some(mapping => mapping.kind === job.kind && mapping.personId === job.personId));
  const ready = data?.configuration.ready === true;
  const canSync = ready && selectedMappings.length > 0 && selectedMappings.every(mapping => mapping.importEnabled || mapping.exportEnabled);
  const latestText = latest ? ["queued","pending","running"].includes(latest.status) ? "Syncing…" : ["review","failed"].includes(latest.status) ? "Time needs review" : latest.status === "succeeded" ? `Synced ${new Date(latest.updatedAt || latest.createdAt).toLocaleDateString()}` : "" : ready ? "" : "ADP not connected";
  async function action(operation, payload = {}) {
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await api({ operation, ...payload });
      if (operation === "preview") { setPreview(result.previews); setPreviewKey(selectionKey); }
      else { await load(); setMessage(operation === "import_2026" ? `2026 import requested. ${result.linked} new connections. ${result.needsReview} workers need a connection review.` : operation === "queue" ? "Sync started." : operation === "save_mapping" ? "ADP settings saved." : operation === "test_connection" ? "ADP is connected." : "ADP updated."); }
    } catch (cause) { setError(plainError(cause)); }
    finally { setBusy(false); }
  }
  async function sync() {
    if (customerId) { await action("queue", { mappingIds: selected, parameters, direction: "export", requestId: crypto.randomUUID() }); return; }
    // People can enable either direction independently; keep one busy state for the whole batch.
    const requestId = crypto.randomUUID();
    setBusy(true); setError(""); setMessage("");
    try {
      for (const direction of ["both","import","export"]) {
        const ids = selectedMappings.filter(mapping => (mapping.importEnabled && mapping.exportEnabled ? "both" : mapping.importEnabled ? "import" : "export") === direction).map(mapping => mapping.id);
        if (ids.length) await api({operation:"queue",mappingIds:ids,parameters,direction,requestId});
      }
      await load(); setMessage("Sync started.");
    } catch (cause) { setError(plainError(cause)); }
    finally { setBusy(false); }
  }
  async function downloadCsv() {
    setBusy(true); setError("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ operation: "preview", mappingIds: selected, parameters, csv: true }) });
      if (!response.ok) throw new Error((await response.json()).error);
      const url = URL.createObjectURL(await response.blob()), link = document.createElement("a"); link.href = url; link.download = "time-export.csv"; link.click(); setTimeout(() => URL.revokeObjectURL(url),1000);
    } catch (cause) { setError(plainError(cause)); } finally { setBusy(false); }
  }
  function selectPerson(value) {
    const [kind, personId] = value.split(":");
    setForm(mappings.find(mapping => mapping.kind === kind && mapping.personId === personId) || { ...defaults(), kind, personId });
  }
  function setting(label, field) { return <label className={styles.field}>{label}<input required value={form[field]} onChange={event => setForm({ ...form, [field]: event.target.value })}/></label>; }
  return <div className={adp.inline} aria-label="ADP time options">
    <div className={adp.toolbar}><TimeSourceBadge source="adp"/><button className={styles.button} disabled={busy || !canSync} onClick={sync}>Sync with ADP</button><button className={styles.button} aria-expanded={optionsOpen} onClick={() => setOptionsOpen(value => !value)}>Export…</button><button className={adp.settingsButton} aria-expanded={settingsOpen} onClick={() => { setSettingsOpen(value => !value); if (!form) selectPerson(initialPersonKey || (people[0] ? `${people[0].kind}:${people[0].id}` : "employee:")); }}>ADP settings</button><span className={adp.syncStatus}>{latestText}</span>{latest && ["pending","review"].includes(latest.status) && (latest.canReconcile || latest.canCheckStatus) ? <button className={adp.settingsButton} disabled={busy || Date.parse(latest.nextAttemptAt)>Date.now()} onClick={() => action(latest.canReconcile ? "reconcile" : "check_status", { jobId: latest.id })}>Check sync</button> : null}</div>
    {error ? <p role="alert" className={adp.inlineNotice}>{error}</p> : message ? <p role="status" className={adp.inlineNotice}>{message}</p> : null}
    {optionsOpen ? <div className={adp.options}>
      <div className={adp.filters}><label className={styles.field}>Export time for<WorkSelect label="Export time for" value={scope} onChange={setScope} options={[{value:"current",label:current ? name(current.kind,current.personId) : "This person"},{value:"all",label:"All linked people"},{value:"choose",label:"Choose people"}]}/></label><label className={styles.field}>Customer / job (optional)<input inputMode="numeric" placeholder="All jobs" value={customerId} onChange={event => setCustomerId(event.target.value)}/></label></div>
      {scope === "choose" ? <div className={adp.people}>{mappings.map(mapping => <label key={mapping.id} className={styles.check}><input type="checkbox" checked={chosen.includes(mapping.id)} onChange={event => setChosen(values => event.target.checked ? [...values,mapping.id] : values.filter(id => id!==mapping.id))}/>{name(mapping.kind,mapping.personId)}</label>)}</div> : null}
      <div className={adp.actions}><button className={styles.button} disabled={busy || !selected.length} onClick={() => action("preview", { mappingIds:selected,parameters })}>Preview</button><button className={styles.button} disabled={busy || !selected.length} onClick={downloadCsv}>Download CSV</button><button className={styles.button} disabled={busy || !selected.length || !ready || !validPreview} onClick={() => action("queue",{mappingIds:selected,parameters,direction:"export",requestId:crypto.randomUUID()})}>Send to ADP</button><button className={adp.settingsButton} onClick={() => setOptionsOpen(false)}>Close</button></div>
      {validPreview ? <div className={`${styles.tableWrap} ${adp.preview}`}><table className={styles.table}><thead><tr><th>Person / date</th><th>Time type</th><th>Hours</th></tr></thead><tbody>{preview.flatMap(item => item.entries.map(entry => <tr key={`${item.mappingId}:${entry.entryID}`}><td><span className={adp.sourceCell}><TimeSourceBadge/>{name(item.kind,item.personId)} · {entry.day}</span></td><td>{entry.timeType}</td><td>{entry.hours.toFixed(2)} h</td></tr>))}{!preview.some(item => item.entries.length) ? <tr><td colSpan={3}>No completed time in this selection.</td></tr> : null}</tbody></table></div> : null}
      <p className={adp.note}>Only completed time is exported.</p><details className={adp.advanced}><summary>Earlier ADP pay period<ChevronDown aria-hidden="true" size={16}/></summary><label className={styles.field}>Pay-period start<WorkDateField label="Pay-period start" value={periodStart} onChange={setPeriodStart}/></label></details>
    </div> : null}
    {settingsOpen ? <div className={adp.options}>
      <button className={styles.button} disabled={busy || !ready} onClick={()=>action("import_2026")}>Import 2026 ADP hours</button>
      <label className={styles.field}>Employee or installer<WorkSelect label="ADP settings for" value={form?.personId ? `${form.kind}:${form.personId}` : ""} onChange={selectPerson} options={[{value:"",label:"Choose a person"},...people.map(person=>({value:`${person.kind}:${person.id}`,label:person.name}))]}/></label>
      {!ready ? <p className={adp.note}>Your payroll administrator needs to finish connecting the company’s ADP account.</p> : null}
      {form?.personId ? <form className={adp.settingsForm} onSubmit={event => { event.preventDefault(); void action("save_mapping", {mapping:form}); }}>
        <label className={styles.check}><input type="checkbox" checked={form.importEnabled} onChange={event => setForm({...form,importEnabled:event.target.checked})}/>Bring ADP time into Timecard</label><label className={styles.check}><input type="checkbox" checked={form.exportEnabled} onChange={event => setForm({...form,exportEnabled:event.target.checked})}/>Send completed time to ADP</label>
        <details className={adp.advanced}><summary>Automatic sync<ChevronDown aria-hidden="true" size={16}/></summary><label className={styles.check}><input type="checkbox" checked={form.schedule.enabled} onChange={event => setForm({...form,schedule:{...form.schedule,enabled:event.target.checked}})}/>Sync on a schedule</label><div className={styles.fields}><label className={styles.field}>What to sync<WorkSelect label="What to sync" value={form.schedule.direction} onChange={value=>setForm({...form,schedule:{...form.schedule,direction:value}})} options={[{value:"both",label:"Both ways"},{value:"import",label:"From ADP"},{value:"export",label:"To ADP"}]}/></label><label className={styles.field}>Time<input type="time" required value={form.schedule.time} onChange={event=>setForm({...form,schedule:{...form.schedule,time:event.target.value}})}/></label><label className={styles.field}>Time zone<WorkSelect label="Schedule time zone" value={form.schedule.timeZone} options={zoneOptions(form.schedule.timeZone)} onChange={timeZone=>setForm({...form,schedule:{...form.schedule,timeZone}})}/></label><label className={styles.field}>Include the last (days)<input type="number" required min="1" max="90" value={form.schedule.lookbackDays} onChange={event=>setForm({...form,schedule:{...form.schedule,lookbackDays:Number(event.target.value)}})}/></label></div><div className={adp.days}>{["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map((day,index)=><label key={day} className={adp.day}><input type="checkbox" checked={form.schedule.weekdays.includes(index)} onChange={event=>setForm({...form,schedule:{...form.schedule,weekdays:event.target.checked?[...form.schedule.weekdays,index]:form.schedule.weekdays.filter(value=>value!==index)}})}/>{day}</label>)}</div></details>
        <details className={adp.advanced}><summary>Employee connection<ChevronDown aria-hidden="true" size={16}/></summary><div className={styles.fields}>{setting("ADP associate ID","associateOID")}{setting("ADP work assignment ID","workAssignmentID")}{setting("ADP position ID","positionID")}{setting("Regular time code","regularCode")}{setting("Travel time code","travelCode")}<label className={styles.field}>Work date time zone<WorkSelect label="Work date time zone" value={form.timeZone} options={zoneOptions(form.timeZone)} onChange={timeZone=>setForm({...form,timeZone})}/></label></div></details>
        <div className={adp.actions}><button className={styles.button} disabled={busy}>Save settings</button><button type="button" className={styles.button} disabled={busy || !ready} onClick={()=>action("test_connection")}>Check connection</button><button type="button" className={adp.settingsButton} onClick={()=>setSettingsOpen(false)}>Close</button></div>
      </form> : null}
    </div> : null}
  </div>;
}
