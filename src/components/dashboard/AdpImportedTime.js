"use client";
import { useEffect, useState } from "react";
import TimeSourceBadge from "./TimeSourceBadge";
import layout from "./TimecardLayout.module.css";
import styles from "./AdpTimePanel.module.css";

export function useAdpImportedTime({ personId, rangeSuffix = "", installer = false, management = false, kind = "employee" }) {
  const [records, setRecords] = useState([]), [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const query = new URLSearchParams(rangeSuffix.replace(/^\?/, ""));
    if (personId) query.set("personId", personId);
    if (management) query.set("kind",kind);
    fetch(`${management ? "/api/dashboard/payroll/adp/time" : installer ? "/api/installers/time/adp" : "/api/dashboard/time/adp"}?${query}`, { cache:"no-store" }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error();
      if (active) { setRecords((data.records || []).filter(record=>record.status!=="linked")); setError(""); }
    }).catch(()=>{ if(active) {setRecords([]);setError("ADP time couldn't be refreshed.");} });
    return ()=>{active=false;};
  }, [personId,rangeSuffix,installer,management,kind]);
  return { records, error };
}

export default function AdpImportedTime(props) {
  const { records, error } = useAdpImportedTime(props);
  if (!records.length && !error) return null;
  return <section className={styles.imported} aria-label="Imported ADP time"><h3>From ADP</h3>
    {error ? <p role="alert" className={styles.note}>{error}</p> : <div className={layout.tableWrap}><table className={layout.table}><thead><tr><th>Date</th><th>Time type</th><th>Hours</th><th>Status</th></tr></thead><tbody>{records.map(record=><tr key={record.id} className={layout.adpRow}><td><span className={styles.sourceCell}><TimeSourceBadge source="adp"/>{record.day}</span></td><td>{record.timeType==="other"?"Other":record.timeType==="travel"?"Travel":"Regular"}</td><td>{record.hours==null?"In progress":`${Number(record.hours).toFixed(2)} h`}</td><td><span className={`${styles.status} ${record.status==="conflict"?styles.review:""}`}>{record.status==="conflict"?"Needs review":record.status==="open"?"In progress":"Recorded"}</span></td></tr>)}</tbody></table></div>}
  </section>;
}
