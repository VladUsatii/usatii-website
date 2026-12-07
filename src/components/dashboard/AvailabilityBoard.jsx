"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  dailyRanges,
  SALES_ZONE,
  shiftDay,
  weekStart,
} from "@/lib/workflow-platform/availability";
import WorkDateField from "./WorkDateField";
import DateTimeSelector from "@/components/ui/DateTimeSelector";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import styles from "./AvailabilityBoard.module.css";

const endpoint = "/api/work-flow/v1/availability";
const today = () =>
  new Date().toLocaleDateString("sv-SE", { timeZone: SALES_ZONE });
const clock = (value) =>
  new Date(value + "Z").toLocaleTimeString("en-US", {
    timeZone: "UTC",
    hour: "numeric",
    minute: "2-digit",
  });
const dayLabel = (date) =>
  new Date(date + "T12:00:00Z").toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
function cellLabel(rows, day) {
  const ranges = dailyRanges(rows, day);
  if (!ranges.length) return ["Available", "free"];
  if (
    ranges.length === 1 &&
    ranges[0][0] === day + "T00:00" &&
    ranges[0][1] === shiftDay(day, 1) + "T00:00"
  )
    return ["All day", "full"];
  return [
    ranges.map(([a, b]) => clock(a) + " – " + clock(b)).join("\n"),
    "partial",
  ];
}
export default function AvailabilityBoard({ api, calendar }) {
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [week, setWeek] = useState(() => weekStart(today())),
    [at, setAt] = useState(""),
    [draft, setDraft] = useState(null);
  const dialog = useRef(null),
    latestLoad = useRef(0);
  const load = useCallback(async () => {
    const sequence = ++latestLoad.current;
    const payload = await api(endpoint);
    if (sequence === latestLoad.current) setData(payload.data);
  }, [api]);
  useEffect(() => {
    const refresh = () => load().catch((e) => setError(e.message));
    refresh();
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(() => {
      if (!document.hidden) refresh();
    }, 30000);
    return () => {
      window.removeEventListener("focus", refresh);
      window.clearInterval(timer);
    };
  }, [load]);
  useEffect(() => {
    if (draft && !dialog.current?.open) dialog.current?.showModal();
  }, [draft]);
  const days = Array.from({ length: 7 }, (_, i) => shiftDay(week, i));
  const start = (employeeId, day) => {
    setError("");
    setDraft({
      action: "create",
      key: crypto.randomUUID(),
      employeeId,
      from: day + "T09:00",
      until: day + "T17:00",
      notes: "",
    });
  };
  async function save(action) {
    setBusy(true);
    setError("");
    try {
      await api(endpoint, {
        method: "POST",
        body: JSON.stringify({ ...draft, action }),
      });
      setDraft(null);
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  if (!data) return <p role="status">{error || "Loading availability…"}</p>;
  const { people, rows, self, canRoute } = data;
  const own = people.some((p) => p.id === self);
  const byEmployee = new Map();
  for (const row of rows) {
    if (!byEmployee.has(row.employeeId)) byEmployee.set(row.employeeId, []);
    byEmployee.get(row.employeeId).push(row);
  }
  const conflicts = (id) =>
    rows.some((r) => r.employeeId === id && r.from <= at && at < r.until);
  return (
    <section className={styles.board}>
      <div className={styles.actions}>
        {calendar ? <div className={styles.controls}>
          <button className="work-flow-icon-button" aria-label="Previous week" onClick={()=>setWeek(shiftDay(week,-7))}><ChevronLeft size={16}/></button>
          <WorkDateField label="Week of" value={week} onChange={day=>day && setWeek(weekStart(day))}/>
          <button className="work-flow-icon-button" aria-label="Next week" onClick={()=>setWeek(shiftDay(week,7))}><ChevronRight size={16}/></button>
          <small>Pacific time · ✓ No reported conflict</small>
        </div> : <h2>Submissions</h2>}
        {(own || (canRoute && people.length > 0)) && (
          <button
            className="work-flow-primary"
            onClick={() =>
              start(own ? self : people[0].id, calendar ? week : today())
            }
          >
            Add unavailability
          </button>
        )}
      </div>
      {error && !draft && <p role="alert">{error}</p>}
      {calendar && (
        <>
          {canRoute && (
            <div className={styles.lookup}>
              <label>
                Find available representatives{" "}
                <DateTimeSelector aria-label="Find available representatives" placeholder="Choose date and time"
                  type="datetime-local"
                  value={at}
                  onChange={(e) => setAt(e.target.value)}
                />
              </label>
              {at && (
                <p aria-live="polite">
                  {people
                    .filter(
                      (p) =>
                        p.section === "Sales Representatives" &&
                        !conflicts(p.id),
                    )
                    .map((p) => p.name)
                    .join(", ") ||
                    "No representatives without a reported conflict."}
                </p>
              )}
            </div>
          )}
          <div className={styles.scroll}>
            <table className={styles.calendar}>
              <colgroup><col className={styles.employeeColumn}/><col span={7}/></colgroup>
              <thead>
                <tr>
                  <th>Employee</th>
                  {days.map((d) => (
                    <th key={d}>{dayLabel(d)}</th>
                  ))}
                </tr>
              </thead>
              {["Sales Representatives", "Sales Managers"].map((section) => (
                <tbody key={section}>
                  <tr>
                    <th colSpan={8} className={styles.section}>
                      {section}
                    </th>
                  </tr>
                  {people
                    .filter((p) => p.section === section)
                    .map((p) => (
                      <tr key={p.id}>
                        <th scope="row">{p.name}</th>
                        {days.map((d) => {
                          const [label, tone] = cellLabel(
                            byEmployee.get(p.id) || [],
                            d,
                          );
                          return (
                            <td key={d} className={styles[tone]}>
                              <button
                                disabled={!canRoute && p.id !== self}
                                aria-label={
                                  p.name + ", " + dayLabel(d) + ", " + label
                                }
                                onClick={() => start(p.id, d)}
                              >
                                {tone==="free" ? <Check size={14} aria-hidden="true"/> : label}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                </tbody>
              ))}
            </table>
          </div>
        </>
      )}
      {!calendar && (
        <div className={styles.scroll}>
          <table>
            <thead>
              <tr>
                {["Name", "Employee", "From", "Until", "Notes"].map((n) => (
                  <th key={n}>{n}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    {r.creator || r.employeeId === self ? (
                      <button
                        onClick={() => {
                          setError("");
                          setDraft({ ...r, action: "edit" });
                        }}
                      >
                        Unavailable ✎
                      </button>
                    ) : (
                      "Unavailable"
                    )}
                  </td>
                  <td>{r.name}</td>
                  {[r.from, r.until].map((v, i) => (
                    <td key={i}>
                      {dayLabel(v.slice(0, 10))} {clock(v)}
                    </td>
                  ))}
                  <td>{r.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <p>No unavailability reported.</p>}
        </div>
      )}
      {draft && (
        <dialog
          ref={dialog}
          className={styles.dialog}
          onCancel={(e) => {
            if (busy) e.preventDefault();
            else setDraft(null);
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              save(draft.action);
            }}
          >
            <h2>{draft.id ? "Edit unavailability" : "Add unavailability"}</h2>
            <label>
              Employee
              <select
                value={draft.employeeId}
                disabled={!!draft.id || !canRoute}
                onChange={(e) =>
                  setDraft({ ...draft, employeeId: e.target.value })
                }
              >
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={!draft.from}
              onClick={() => {
                const day = draft.from.slice(0, 10);
                setDraft({
                  ...draft,
                  from: day + "T00:00",
                  until: shiftDay(day, 1) + "T00:00",
                });
              }}
            >
              Use full day
            </button>
            {["from", "until"].map((k) => (
              <label key={k}>
                {k === "from" ? "From" : "Until"} · Pacific time
                <input
                  type="datetime-local"
                  required
                  value={draft[k]}
                  onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
                />
              </label>
            ))}
            <label>
              Notes
              <textarea
                value={draft.notes}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <div className={styles.actions}>
              {draft.id && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => save("delete")}
                >
                  Delete
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => setDraft(null)}
              >
                Cancel
              </button>
              <button disabled={busy} className="work-flow-primary">
                Save
              </button>
            </div>
          </form>
        </dialog>
      )}
    </section>
  );
}
