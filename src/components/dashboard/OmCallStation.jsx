"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowUp, TriangleAlert, Check, Headphones, MapPin, Phone, Power } from "lucide-react";
import {
  leadClock,
  leadValue,
  omDay,
  omFields,
  queueLeads,
} from "@/lib/workflow-platform/om-queue";
import { OM_ZONE } from "@/lib/workflow-platform/om-cadence";
import { zonedDateTime } from "@/lib/calendar-time";
import { OM_TEST_DIAL } from "@/lib/workflow-platform/om-test-dial";
import OmCallBar from "./OmCallBar";
import styles from "./OmCallStation.module.css";

const endpoint = "/api/work-flow/v1/om-station";
const choices = {
  scheduled: "Appointment booked",
  callback: "Callback requested",
  missed: "No answer",
  rehash: "Interested later",
  declined: "Not interested",
  dnc: "Do not contact",
};
const post = (api, body) =>
  api(endpoint, { method: "POST", body: JSON.stringify(body) }).then(
    (r) => r.data,
  );
function callScript(kind, name, service) {
  const opening = "Hi " + name + ", this is [your name] with USATII.";
  if (kind === "Callback")
    return [
      opening,
      "You asked us to call back about " +
        service +
        ". Is now still a good time to talk?",
      "Where did we leave off, and what would you like to do next?",
    ];
  if (kind === "Rehash")
    return [
      opening,
      "We spoke a while back about " +
        service +
        ". We also work on other parts of the home.",
      "What project are you thinking about next?",
    ];
  if (kind === "Retry")
    return [
      opening,
      "I’m following up on your request about " +
        service +
        ". Do you have a moment?",
      "What would you like help with, and when would a consultation work for you?",
    ];
  return [
    opening,
    "Thanks for reaching out about " +
      service +
      ". What are you hoping to change in your home?",
    "When would be a good time for us to come take a look?",
  ];
}
function Heartbeat({ current, next, paused, ready, station, now, phase }) {
  const clock = leadClock(current || next);
  let label = ready ? "Queue clear" : "Loading queue";
  let delta = null;
  let overdue = false;
  if (paused) label = "Paused";
  else if (station?.call_started_at || (phase && !["Preparing call", "Call unavailable"].includes(phase.label))) {
    label = phase?.label || "Record outcome";
    if (phase?.started) delta = Math.max(0, now - phase.started);
  } else if (clock) {
    const remaining = clock.due == null ? null : clock.due - now;
    overdue = remaining != null && remaining <= 0;
    label = clock.label + (remaining == null ? " due today" : overdue ? " overdue" : " due in");
    if (remaining != null) delta = Math.abs(remaining);
  }
  const seconds = Math.floor((delta || 0) / 1000);
  const timer = seconds >= 86400 ? Math.floor(seconds / 86400) + "d " + Math.floor(seconds % 86400 / 3600) + "h"
    : (seconds >= 3600 ? Math.floor(seconds / 3600) + ":" : "") + String(Math.floor(seconds / 60) % 60).padStart(seconds >= 3600 ? 2 : 1, "0") + ":" + String(seconds % 60).padStart(2, "0");
  return <div className={styles.heartbeat} data-urgent={overdue}>
    <span>{label}</span>{delta != null && <time aria-label={label}>{timer}</time>}
  </div>;
}
export default function OmCallStation({ data, api, onItemSaved, canWrite }) {
  const reduced = useReducedMotion();
  const pauseKey = "om-paused:" + data.currentPrincipalId;
  const [paused, setPaused] = useState(
    () => sessionStorage.getItem(pauseKey) === "yes",
  );
  const [items, setItems] = useState([]),
    [ready, setReady] = useState(false),
    [station, setStation] = useState(null),
    [now, setNow] = useState(Date.now);
  const [outcome, setOutcome] = useState(""),
    [date, setDate] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [feedback, setFeedback] = useState(null);
  const [callStation, setCallStation] = useState(null);
  const [phase, setPhase] = useState(null);
  const [callBusy, setCallBusy] = useState(false);
  const [refresh, setRefresh] = useState(0),
    [cycle, setCycle] = useState(0);
  const fieldMap = useMemo(() => omFields(data.columns), [data.columns]);
  const today = omDay(now);
  const minute = Math.floor(now / 60000);
  const queue = useMemo(
    () => queueLeads(items, fieldMap, today, minute * 60000),
    [items, fieldMap, today, minute],
  );
  const upcoming = useMemo(
    () =>
      items
        .flatMap((item) => {
          const clock = item.omTiming,
            instant = Date.parse(clock?.next_due_at || "");
          if (!Number.isFinite(instant) || instant <= minute * 60000) return [];
          return queueLeads([item], fieldMap, omDay(instant), instant);
        })
        .sort((a, b) => a.due.localeCompare(b.due))
        .slice(0, 3),
    [items, fieldMap, minute],
  );
  const current = canWrite
    ? queue.find((q) => q.item.id === station?.item_id)
    : queue[0];
  const [assessment, setAssessment] = useState(null);
  const stationId = station?.id;
  const revision = current ? String(current.item.revision) : null;
  const assessmentKey = stationId + ":" + revision;
  const result = assessment?.key === assessmentKey ? assessment : null;
  useEffect(() => {
    if (!stationId || !revision) return;
    let active = true;
    post(api, {action: "qualify", id: stationId, revision})
      .then(value => { if (active) setAssessment({...value, key: assessmentKey}); })
      .catch(() => { if (active) setAssessment({qualified: false, key: assessmentKey}); });
    return () => { active = false; };
  }, [api, stationId, revision, assessmentKey]);
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const lock = useRef(false);
  useEffect(() => {
    let active = true;
    async function read() {
      try {
        const rows = new Map();
        let offset = 0;
        for (;;) {
          const { data: page } = await api(
            "/api/work-flow/v1/boards/" +
              data.board.id +
              "?omTimers=1&limit=500&offset=" +
              offset,
          );
          if (!active) return;
          for (const item of page.items) rows.set(item.id, item);
          if (!page.hasMoreItems) break;
          if (
            !Number.isSafeInteger(page.nextOffset) ||
            page.nextOffset <= offset
          )
            throw Error("Unable to load the rest of the queue.");
          offset = page.nextOffset;
        }
        if (active) {
          setItems([...rows.values()]);
          setReady(true);
        }
      } catch (e) {
        if (active) setError(e.message);
      }
    }
    read();
    return () => {
      active = false;
    };
  }, [api, data.board.id, data.board.revision, refresh]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    const reload = setInterval(() => setRefresh((v) => v + 1), 60000);
    return () => {
      clearInterval(timer);
      clearInterval(reload);
    };
  }, []);
  useEffect(() => {
    if (!ready || paused || !canWrite || busy) return;
    let active = true,
      running = false;
    async function claim() {
      if (running || lock.current) return;
      running = true;
      try {
        const ids = queueRef.current.map((q) => q.item.id);
        let next = null;
        for (let i = 0; i < Math.max(1, ids.length); i += 500) {
          const result = await post(api, {
            action: "claim",
            ids: ids.slice(i, i + 500),
          });
          next = result.station;
          if (next) break;
        }
        if (!active || lock.current) return;
        if (next && !queueRef.current.some((q) => q.item.id === next.item_id)) {
          await post(api, { action: "release", id: next.id });
          next = null;
        }
        if (active) {
          setStation(next);
          setNow(Date.now());
        }
      } catch (e) {
        if (active) setError(e.message);
      } finally {
        running = false;
      }
    }
    claim();
    const timer = setInterval(claim, 12000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [api, ready, paused, canWrite, busy, cycle, queue]);
  useEffect(() => {
    setCallStation(null);
    setCallBusy(false);
    setOutcome("");
    setDate("");
  }, [station?.id]);
  useEffect(() => {
    if (feedback && !feedback.confirmation) {
      const timer = setTimeout(() => setFeedback(null), 2000);
      return () => clearTimeout(timer);
    }
  }, [feedback]);
  async function pause() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      if (!paused && station)
        await post(api, { action: "release", id: station.id });
      sessionStorage.setItem(pauseKey, paused ? "no" : "yes");
      setPaused(!paused);
      setStation(null);
      setError("");
    } catch (e) {
      setError(e.message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function finish(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    if (!current || !station || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const { item } = await post(api, {
        action: "finish",
        id: station.id,
        revision: String(current.item.revision),
        outcome,
        date,
        manualReview: outcome === "scheduled" && form.has("manualReview"),
      });
      setItems((rows) =>
        rows.map((r) =>
          r.id === item.id
            ? { ...r, ...item, values: { ...r.values, ...item.values } }
            : r,
        ),
      );
      onItemSaved(item.id, item);
      setFeedback({
        win: outcome === "scheduled",
        label: choices[outcome],
        confirmation: item.omTiming?.confirmation,
        id: station.id,
      });
      setStation(null);
      setCycle((v) => v + 1);
    } catch (e) {
      setError(e.message);
      setRefresh((v) => v + 1);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const val = (label) =>
    current ? leadValue(current.item, fieldMap, label) : "";
  const service =
    val("Service (Text)") || val("Service") || "your home project";
  const name = current?.item.name || "";
  async function openCall() {
    if (!station || !canWrite || lock.current) return;
    setCallStation(station.id);
    setCallBusy(true);
  }
  async function authorizeDial() {
    const result = await post(api, { action: "call", id: station.id });
    setStation(result.station);
  }
  async function recordDial() {
    const save = () => post(api, {action: "dialed", id: station.id});
    const { item } = await save().catch(save);
    setItems(rows => rows.map(row => row.id === item.id ? {...row, ...item, values: {...row.values, ...item.values}} : row));
    onItemSaved(item.id, item);
  }
  const callPhase = useCallback(label => {
    setPhase(previous => previous?.id === stationId && previous.label === label ? previous : {
      id: stationId, label, started: ["Connected", "Wrap-up"].includes(label) ? Date.now() : null,
    });
  }, [stationId]);
  const needsDate = ["scheduled", "callback"].includes(outcome);
  const nextLeads = queue.filter((lead) => lead.item.id !== current?.item.id).slice(0, 4);
  return (
    <section
      className={styles.station}
      aria-label="Office manager call station"
    >
      <header className={styles.top}>
        <div>
          <Headphones size={22} />
          <h2>Call queue</h2>
        </div>
        <div>
          <button className="work-flow-tool" type="button" onClick={pause} disabled={callBusy || busy || !canWrite}>
            <Power size={15} />
            {paused ? "Clock in" : "Clock out of queue"}
          </button>
          <Heartbeat current={current} next={upcoming[0]} paused={paused} ready={ready} station={station} now={now} phase={phase?.id === station?.id ? phase : null} />
        </div>
      </header>
      {error && (
        <p role="alert">
          {error}{" "}
          <button className="work-flow-tool"
            onClick={() => {
              setError("");
              setRefresh((v) => v + 1);
            }}
          >
            Refresh
          </button>
        </p>
      )}
      {feedback && (
        <div key={feedback.id} className={styles.feedback} role="status">
          <Check size={18} />
          {feedback.label}
          {feedback.confirmation && <span>{feedback.confirmation.length
            ? feedback.confirmation.map(step => step.action + " · " + new Date(step.at).toLocaleString("en-US", { timeZone: OM_ZONE, month:"short", day:"numeric", hour:"numeric", minute:"2-digit" }) + " PT").join(" / ")
            : "Booked under 24 hours ahead · no separate confirmation required"}</span>}
          {feedback.confirmation && <button type="button" className="work-flow-tool" onClick={() => setFeedback(null)}>Dismiss</button>}
          {feedback.win && (
            <span className={styles.confetti} aria-hidden="true">
              {Array.from({ length: 32 }, (_, i) => (
                <i
                  key={i}
                  style={{
                    "--i": i,
                    "--x": ((i * 37) % 100) + "%",
                    "--color": ["#ffad56", "#8669ed", "#27b894", "#ff7595"][
                      i % 4
                    ],
                  }}
                />
              ))}
            </span>
          )}
        </div>
      )}
      {current && !paused && canWrite && (
        <form onSubmit={finish} className={styles.controls}>
          <label>
            Call outcome
            <select
              value={outcome}
              disabled={busy}
              onChange={(e) => {
                setOutcome(e.target.value);
                setDate("");
              }}
            >
              <option value="">Select outcome</option>
              {Object.entries(choices).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <span role="status" className={styles.qualification}>
            {result ? result.qualified ? <><Check size={16}/> Qualified lead</> : <><TriangleAlert size={16}/> Manual review</> : "Checking qualification…"}
          </span>
          {outcome === "scheduled" && result && !result.qualified && <fieldset key={assessmentKey}>
            <legend>Manual review</legend>
            <p>{result.missing?.length ? "Verify " + result.missing.map(key => ({territory:"service territory", scope:"eligible project scope", ownership:"clientship", participation:"decision-maker availability"})[key]).join(", ") + "." : "Verify territory, scope, ownership, and decision-maker availability."}</p>
            <label><input type="checkbox" name="manualReview" required /> I reviewed the lead and confirmed eligibility.</label>
          </fieldset>}
          {needsDate && (
            <label>
              {outcome === "scheduled"
                ? "Appointment (Pacific)"
                : "Callback (Pacific)"}
              <input
                type="datetime-local"
                required
                min={zonedDateTime(now, OM_ZONE)}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
          )}
          <button className="work-flow-primary" disabled={callBusy || busy || !outcome || (outcome === "scheduled" && !result) || (needsDate && !date)}>
            Save & next <ArrowUp size={15} />
          </button>
        </form>
      )}
      {current && !paused ? (
        <motion.div
          key={current.item.id}
          className={styles.core}
          initial={reduced ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
        >
          <div className={styles.home}>
            <span className={styles.reason}>{current.kind}</span>
            <h3>{name}</h3>
            <p>
              <MapPin size={16} />
              {[val("Address") || val("Address (Location)"), val("City/ZIP")]
                .filter(Boolean)
                .join(" · ") || "Location unavailable"}
            </p>
            <p>{service}</p>
            <button className="work-flow-tool" onClick={openCall} disabled={!OM_TEST_DIAL.number || !station || !canWrite || busy || callStation === station?.id}>
              <Phone size={17} /> Test call · {OM_TEST_DIAL.number}
            </button>
          </div>
          <div className={styles.script}>
            <h3>Call script</h3>
            {callScript(current.kind, name.split(" ")[0], service).map(
              (line) => (
                <p key={line}>{line}</p>
              ),
            )}
          </div>
        </motion.div>
      ) : (
        <div className={styles.empty}>
          <h3>
            {!canWrite
              ? "View-only access"
              : paused
                ? "Clocked out"
                : !ready
                  ? "Loading leads…"
                  : queue.length
                    ? "Finding an available lead…"
                    : "Queue clear"}
          </h3>
          <p>
            {paused
              ? "Clock in when you’re ready to take the next lead."
              : !canWrite
                ? "Work board editing access is required to take calls."
                : ready && !queue.length
                  ? "New inquiries and due follow-ups will appear here."
                  : ""}
          </p>
        </div>
      )}
      {current && station && callStation === station.id && (
        <OmCallBar key={station.id} onBusy={setCallBusy} recordDial={recordDial} authorizeDial={authorizeDial} onPhase={callPhase}
          onMiss={() => setOutcome(value => value || "missed")}
          onClose={() => { setCallStation(null); setCallBusy(false); setPhase(null); }} />
      )}
      {(nextLeads.length > 0 || upcoming.length > 0) && <footer>
        {nextLeads.length > 0 && <h3>Up next</h3>}
        <ol>
          {nextLeads.map((q) => (
              <motion.li layout={!reduced} key={q.item.id}>
                <span>{q.item.name}</span>
                <small>{q.kind}</small>
              </motion.li>
            ))}
        </ol>
        {upcoming.length > 0 && (
          <>
            <h3>Coming due</h3>
            <ol>
              {upcoming.map((q) => (
                <li key={q.item.id}>
                  <span>{q.item.name}</span>
                  <small>
                    {q.kind} ·{" "}
                    {new Date(q.due).toLocaleString("en-US", {
                      timeZone: OM_ZONE,
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}{" "}
                    PT
                  </small>
                </li>
              ))}
            </ol>
          </>
        )}
      </footer>}
    </section>
  );
}
