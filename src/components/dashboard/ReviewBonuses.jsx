"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence } from "framer-motion";
import { DiscussionDrawer, DiscussionDrawerHeader } from "./RecordDiscussionUI";
import WorkSelect from "./WorkSelect";
import layout from "./TimecardLayout.module.css";
import workspace from "./SalesTab.module.css";
import styles from "./PayrollPanel.module.css";
const api = "/api/dashboard/payroll/review-bonuses/";
const dollars = (cents) =>
  (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

function Review({ row, people, write, save, busy }) {
  const [workers, setWorkers] = useState(row.allocations.map((a) => a.worker));
  const [project, setProject] = useState(row.project);
  return (
    <>
      <p className="my-3 whitespace-pre-wrap">
        {row.comment || "No review text."}
      </p>
      {row.matches.ambiguous.length > 0 && (
        <p>Shared names to check: {row.matches.ambiguous.join(", ")}</p>
      )}
      <ul>
        {row.allocations.map((a) => (
          <li key={a.worker}>
            {people.find((p) => p.key === a.worker)?.name || a.worker} ·{" "}
            {dollars(a.cents)}
          </li>
        ))}
      </ul>
      {row.project && <p>Project: {row.project}</p>}
      {write && (
        <form
          className="mt-3 grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            save({
              action: "confirm",
              review: row.resource,
              revision: row.revision,
              workers,
              project,
            });
          }}
        >
          <label className={styles.field}>
            Project or reason for ineligibility
            <input
              required
              maxLength={250}
              value={project}
              onChange={(e) => setProject(e.target.value)}
            />
          </label>
          <fieldset>
            <legend>Named workers who performed this project</legend>
            {people.map((p) => (
              <label
                key={p.key}
                className="mr-4 inline-flex items-center gap-1"
              >
                <input
                  type="checkbox"
                  checked={workers.includes(p.key)}
                  onChange={(e) =>
                    setWorkers(
                      e.target.checked
                        ? [...workers, p.key]
                        : workers.filter((w) => w !== p.key),
                    )
                  }
                />
                {p.name} ({p.key.split(":")[0]})
              </label>
            ))}
          </fieldset>
          <button className={styles.button} disabled={busy}>
            {workers.length ? "Confirm bonus split" : "Mark ineligible"}
          </button>
        </form>
      )}
    </>
  );
}
export default function ReviewBonuses({ canWrite, personKey = "", range = "" }) {
  const [panel, setPanel] = useState(null),
    [data, setData] = useState(null),
    [error, setError] = useState(""),
    [rev, reload] = useState(0),
    [busy, setBusy] = useState(false);
  const [worker, choose] = useState(""),
    [aliases, setAliases] = useState("");
  useEffect(() => {
    setError("");
    const controller = new AbortController();
    (async () => {
      const r = await fetch(api, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!r.ok) throw Error("Could not load review bonuses.");
      setData(await r.json());
    })().catch((e) => {
      if (!controller.signal.aborted) setError(e.message);
    });
    return () => controller.abort();
  }, [rev]);
  async function save(body) {
    setBusy(true);
    setError("");
    try {
      const r = await fetch(api, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw Error((await r.json()).error || "Could not save.");
      setPanel(null);
      reload((v) => v + 1);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const dates = new URLSearchParams(range);
  const from = dates.get("from"), to = dates.get("to");
  const rows = (data?.reviews || []).filter(r =>
    (!from || Date.parse(r.reviewed_at) >= Date.parse(from)) &&
    (!to || Date.parse(r.reviewed_at) < Date.parse(to)) &&
    (!personKey || r.allocations.some(a => a.worker === personKey))
  );
  const active = rows.find(row => row.resource === panel?.resource);
  function openNames() {
    choose(personKey);
    setAliases(data.people.find(person=>person.key === personKey)?.aliases?.join(", ") || "");
    setPanel({names:true});
  }
  return <section className={`${workspace.panel} ${layout.panel}`}>
    <div className={workspace.panelHeader}>
      <h3>Google reviews</h3>
      {canWrite && <button type="button" className={styles.button} disabled={!data} onClick={openNames}>Manage worker short names</button>}
    </div>
    {error && !panel && <p role="alert" className={layout.toolbar}>{error} <button className={styles.button} onClick={()=>reload(v=>v+1)}>Reload</button></p>}
    <div className={layout.tableWrap}><table className={layout.table}>
      <thead><tr>{["Review date","Project","Workers","Bonus","Status",""].map(title=><th scope="col" key={title}>{title}</th>)}</tr></thead>
      <tbody>{rows.map(row=><tr key={row.resource}>
        <td>{new Date(row.reviewed_at).toLocaleDateString(undefined,{timeZone:"America/Los_Angeles"})}</td>
        <td>{row.project || "—"}</td><td>{row.allocations.map(a=>data.people.find(p=>p.key===a.worker)?.name || a.worker).join(", ") || "—"}</td>
        <td>{dollars(row.pool)}</td><td>{row.state}</td><td><button className={styles.button} onClick={()=>setPanel({resource:row.resource})}>Review</button></td>
      </tr>)}{!rows.length && !error && <tr><td colSpan={6}>{data ? "No review bonuses for this selection." : "Loading review bonuses…"}</td></tr>}</tbody>
    </table></div>
    {typeof document !== "undefined" && createPortal(<AnimatePresence>{(panel?.names || active) && <DiscussionDrawer role="dialog" aria-label={panel.names ? "Worker short names" : "Review bonus"} onKeyDown={e=>{if(e.key==="Escape" && !e.defaultPrevented && !busy)setPanel(null);}}>
      <DiscussionDrawerHeader title={panel.names ? "Worker short names" : "Review bonus"} closeLabel="Close panel" onClose={()=>{if(!busy)setPanel(null);}}/>
      <div className="min-h-0 flex-1 overflow-y-auto border-t border-slate-200 px-5 py-4">
        {error && <p role="alert">{error}</p>}
        {panel.names ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  save({
                    action: "aliases",
                    worker,
                    aliases: aliases
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean),
                  });
                }}
                className="grid gap-2"
              >
                <label className={styles.field}>Worker
                  <WorkSelect label="Worker for short names" value={worker} onChange={value=>{
                    choose(value);
                    setAliases(data.people.find(p=>p.key===value)?.aliases?.join(", ") || "");
                  }} options={[{value:"",label:"Choose a worker"},...data.people.map(p=>({value:p.key,label:p.name+" ("+p.key.split(":")[0]+")"}))]}/>
                </label>
                <label className={styles.field}>
                  Short names, separated by commas
                  <input
                    value={aliases}
                    onChange={(e) => setAliases(e.target.value)}
                  />
                </label>
                <button className={`${styles.button} ${styles.primary}`} disabled={busy || !worker}>
                  Save short names
                </button>
              </form>
        ) : <Review key={active.resource+active.revision} row={active} people={data.people} write={canWrite} save={save} busy={busy}/>}
      </div>
    </DiscussionDrawer>}</AnimatePresence>,document.body)}
  </section>;
}
