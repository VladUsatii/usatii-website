"use client";


import { Clock3, ExternalLink, Hand, Mail, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { collaborationColor, userInitials } from "@/lib/collaboration-shared";
import { useDashboardTabs } from "@/components/dashboard/DashboardTabs";
import { EmployeeAvatar } from "@/components/shared/EmployeeAvatar";
import { LogoutButton } from "@/components/auth/LogoutButton";

const FIELD_SELECTOR="input:not([type='hidden']):not([data-collaboration-ignore]), textarea, select, [role='combobox']:not(input), [contenteditable='true']";
function controlIdentity(control,index) {
  const tag=control.matches("[role='combobox']:not(input)")?"select":control.tagName.toLowerCase();
  const explicit=control.getAttribute("data-collaboration-field")||control.id||control.getAttribute("name");
  return explicit?`${tag}:${explicit}`:`${tag}:index-${index}`;
}
export function collaborationFieldKey(element) {
  if(!(element instanceof HTMLElement))return "";
  const control=element.closest(FIELD_SELECTOR);
  if(!control||control.matches("[data-collaboration-ignore]"))return "";
  const explicit=control.getAttribute("data-collaboration-field")||control.id||control.getAttribute("name");
  return controlIdentity(control,explicit?-1:[...document.querySelectorAll(FIELD_SELECTOR)].indexOf(control));
}
function collaborationFields() {
  const fields=new Map();
  document.querySelectorAll(FIELD_SELECTOR).forEach((node,index)=>{const key=controlIdentity(node,index);if(!fields.has(key))fields.set(key,node);});
  return fields;
}
export function findCollaborationField(key) {return key?collaborationFields().get(key)||null:null;}

const MOBILE_APP_TAB = "mobile-app";
export const PRESENCE_IDLE_WARNING_MS = 29 * 60 * 1000;
export const PRESENCE_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

function presenceDetail(person, activeTab) {
  if (person.activeTab === MOBILE_APP_TAB) return "On the app";
  return person.activeTab === activeTab ? "Viewing this page" : `Viewing ${person.activeTab}`;
}

function RemoteFieldMarkers({ people, activeTab, currentUserId }) {
  const [, redraw] = useState(0);
  const hasRemoteFields=people.some(person=>person.id!==currentUserId&&person.activeTab===activeTab&&person.fieldKey);
  useEffect(() => {
    if(!hasRemoteFields)return;
    let frame;
    const update=()=>{if(frame)return;frame=requestAnimationFrame(()=>{frame=null;redraw(value=>value+1);});};
    window.addEventListener("resize", update); window.addEventListener("scroll", update, true);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("resize", update); window.removeEventListener("scroll", update, true); };
  }, [hasRemoteFields]);
  if (typeof document === "undefined"||!hasRemoteFields) return null;
  const fields=collaborationFields();
  const fieldCounts = new Map();
  return createPortal(people.map((person) => {
    if (person.id === currentUserId || person.activeTab !== activeTab || !person.fieldKey) return null;
    const field = fields.get(person.fieldKey);
    if (!field) return null;
    const rect = field.getBoundingClientRect();
    const color = collaborationColor(person.id);
    const markerIndex = fieldCounts.get(person.fieldKey) || 0;
    fieldCounts.set(person.fieldKey, markerIndex + 1);
    return <div key={`${person.id}:${person.connectionId}`} className="pointer-events-none fixed z-[70]" style={{ left: rect.left + 6 + markerIndex * 6, top: rect.top + 6 }}>
      <span className="absolute -left-1.5 -top-1.5 rounded-sm border-2" style={{ width: rect.width, height: rect.height, borderColor: color, opacity: 0.42 }} />
      <span className="block w-[3px] rounded-full shadow-sm" style={{ height: Math.max(14, Math.min(24, rect.height - 12)), backgroundColor: color }} />
      <span className="absolute left-0 top-full mt-0.5 whitespace-nowrap rounded px-1 py-0.5 text-[9px] font-bold text-white shadow" style={{ backgroundColor: color }}>{userInitials(person.name, person.email)}</span>
    </div>;
  }), document.body);
}

export function DashboardCollaborationPresence({ currentUserId = "" }) {
  const { activeTab, setActiveTab, playground } = useDashboardTabs();
  const [people, setPeople] = useState([]);
  const [selected, setSelected] = useState(null);
  const [hovered, setHovered] = useState(null);
  const [message, setMessage] = useState("");
  const [idleMode,setIdleMode]=useState("active");
  const rootRef = useRef(null);
  const stateRef = useRef({ activeTab, fieldKey: null });
  const connectionIdRef = useRef(typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
  const requestRef = useRef({ running: false, queued: false });
  const peopleRef = useRef([]);
  const idleModeRef=useRef("active");
  const resumePresenceRef=useRef(()=>{});
  const presencePaused=idleMode==="paused";

  useEffect(()=>{idleModeRef.current=idleMode;},[idleMode]);
  useEffect(()=>{
    if(idleMode==="warning")return;
    const paused=idleMode==="paused";
    if(paused)document.documentElement.dataset.presencePaused="true";
    else delete document.documentElement.dataset.presencePaused;
    window.dispatchEvent(new CustomEvent("dashboard-presence-idle-change",{detail:{paused}}));
    return()=>{if(paused)delete document.documentElement.dataset.presencePaused;};
  },[idleMode]);

  const syncPresence = useCallback(async function syncPresence() {
    if(idleModeRef.current==="paused" || document.hidden || navigator.onLine === false)return;
    if (requestRef.current.running) { requestRef.current.queued = true; return; }
    requestRef.current.running = true;
    try {
      const response = await fetch("/api/dashboard/collaboration/presence", {
        method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...stateRef.current, connectionId: connectionIdRef.current, heartbeatOnly: document.hidden }),
      });
      if (response.ok) {
        const payload = await response.json();
        if (Array.isArray(payload.people)) {
          peopleRef.current = payload.people;
          setPeople(payload.people);
        }
      }
    } catch { /* Presence is best-effort and never blocks dashboard work. */ }
    finally {
      requestRef.current.running = false;
      if (requestRef.current.queued) { requestRef.current.queued = false; syncPresence(); }
    }
  }, []);

  useEffect(()=>{
    let warningTimer;
    let pauseTimer;
    const arm=()=>{
      window.clearTimeout(warningTimer);
      window.clearTimeout(pauseTimer);
      warningTimer=window.setTimeout(()=>setIdleMode("warning"),PRESENCE_IDLE_WARNING_MS);
      pauseTimer=window.setTimeout(()=>setIdleMode("paused"),PRESENCE_IDLE_TIMEOUT_MS);
    };
    const activity=()=>{if(idleModeRef.current==="active")arm();};
    resumePresenceRef.current=()=>{idleModeRef.current="active";setIdleMode("active");arm();};
    arm();
    const events=["pointerdown","keydown","wheel","touchstart"];
    events.forEach(event=>window.addEventListener(event,activity,{passive:true}));
    return()=>{resumePresenceRef.current=()=>{};window.clearTimeout(warningTimer);window.clearTimeout(pauseTimer);events.forEach(event=>window.removeEventListener(event,activity));};
  },[]);

  useEffect(()=>{const update=event=>{const detail=event.detail;if(detail?.clear){if(stateRef.current.recordRef?.type===detail.clear.type&&stateRef.current.recordRef?.id===detail.clear.id)stateRef.current.recordRef=null;}else stateRef.current.recordRef=detail;syncPresence();};window.addEventListener("relationship-record-context",update);return()=>window.removeEventListener("relationship-record-context",update);},[syncPresence]);
  useEffect(() => {
    stateRef.current.activeTab = activeTab;
    const timer = window.setTimeout(syncPresence, 150);
    return () => window.clearTimeout(timer);
  }, [activeTab, syncPresence]);

  useEffect(() => {
    let timer;
    let cancelled = false;
    const schedule = async () => {
      if(idleModeRef.current==="paused")return;
      await syncPresence();
      if (cancelled||idleModeRef.current==="paused") return;
      if (document.hidden) { timer = window.setTimeout(schedule, 25_000); return; }
      const others = peopleRef.current.filter((person) => person.id !== currentUserId);
      const sameField = others.some((person) => person.activeTab === stateRef.current.activeTab && person.fieldKey && person.fieldKey === stateRef.current.fieldKey);
      const samePage = others.some(person => person.activeTab === stateRef.current.activeTab);
      const delay = sameField ? 10_000 : samePage ? 30_000 : 60_000;
      timer = window.setTimeout(schedule, delay);
    };
    schedule();
    const onVisibility = () => { if (!document.hidden) syncPresence(); };
    const leave = () => playground ? Promise.resolve() : fetch("/api/dashboard/collaboration/presence", {
      method: "DELETE", keepalive: true, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ connectionId: connectionIdRef.current }),
    }).catch(() => {});
    const onPageHide = () => { leave(); };
    document.addEventListener("visibilitychange", onVisibility); window.addEventListener("pagehide", onPageHide);
    return () => { cancelled = true; window.clearTimeout(timer); document.removeEventListener("visibilitychange", onVisibility); window.removeEventListener("pagehide", onPageHide); leave(); };
  }, [currentUserId, presencePaused, syncPresence, playground]);

  useEffect(() => {
    let timer;
    const updateField = (target) => {
      const next = collaborationFieldKey(target) || null;
      if (stateRef.current.fieldKey === next) return;
      stateRef.current.fieldKey = next;
      window.clearTimeout(timer); timer = window.setTimeout(syncPresence, 180);
    };
    const onFocus = (event) => updateField(event.target);
    const onBlur = () => { window.clearTimeout(timer); timer = window.setTimeout(() => updateField(document.activeElement), 100); };
    document.addEventListener("focusin", onFocus); document.addEventListener("focusout", onBlur);
    return () => { window.clearTimeout(timer); document.removeEventListener("focusin", onFocus); document.removeEventListener("focusout", onBlur); };
  }, [syncPresence]);

  useEffect(() => {
    const close = (event) => { if (rootRef.current && !rootRef.current.contains(event.target)) setSelected(null); };
    document.addEventListener("mousedown", close); return () => document.removeEventListener("mousedown", close);
  }, []);

  const uniquePeople = useMemo(() => {
    const byUser = new Map();
    const rank = (person) => person.connectionId === connectionIdRef.current ? 3 : person.activeTab === activeTab ? 2 : person.activeTab !== MOBILE_APP_TAB ? 1 : 0;
    for (const person of people) {
      const existing = byUser.get(person.id);
      if (!existing || rank(person) > rank(existing)) byUser.set(person.id, person);
    }
    return [...byUser.values()];
  }, [activeTab, people]);
  async function wave(person) {
    setMessage("Sending wave…");
    const response = await fetch("/api/dashboard/collaboration/wave", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ targetUserId: person.id }) });
    setMessage(response.ok ? "Wave sent 👋" : "Wave could not be sent.");
  }

  return <div ref={rootRef} className="relative flex items-center" aria-label="People currently in the app">
    {uniquePeople.length ? <div className="flex -space-x-2">{uniquePeople.slice(0, 6).map((person) => {
      const onMobileApp = person.activeTab === MOBILE_APP_TAB; const samePage = person.activeTab === activeTab; const detail = person.recordContext ? `Viewing ${person.recordContext.label}` : presenceDetail(person, activeTab); const color = collaborationColor(person.id);
      return <div key={person.id} className="group relative">
        <button type="button" onMouseEnter={(event)=>{const rect=event.currentTarget.getBoundingClientRect();setHovered({id:person.id,name:person.name,detail,left:rect.right,top:rect.bottom+8});}} onMouseLeave={()=>setHovered(null)} onFocus={(event)=>{const rect=event.currentTarget.getBoundingClientRect();setHovered({id:person.id,name:person.name,detail,left:rect.right,top:rect.bottom+8});}} onBlur={()=>setHovered(null)} onClick={() => { setSelected(selected === person.id ? null : person.id); setMessage(""); setHovered(null); }} className={`relative grid h-9 w-9 place-items-center rounded-full border-[3px] bg-slate-200 text-[11px] font-black text-slate-700 shadow-sm transition hover:z-10 hover:scale-105 ${samePage || onMobileApp ? "opacity-100" : "opacity-45"}`} style={{ borderColor: color }} aria-describedby={hovered?.id===person.id?"dashboard-presence-tooltip":undefined} aria-label={`${person.name}, ${onMobileApp ? "on the app" : samePage ? "on this page" : `on ${person.activeTab}`}`}><EmployeeAvatar person={person} size="sm" className="h-full w-full" /></button>
        {selected === person.id ? <div className="absolute right-0 top-full z-[60] mt-2 w-56 rounded-xl border border-slate-200 bg-white p-2 shadow-xl"><div className="border-b border-slate-100 px-2 pb-2"><p className="text-sm font-bold text-slate-950">{person.name}</p><p className="truncate text-xs text-slate-500">{person.email}</p></div>
          <p className="px-2 py-1.5 text-xs font-medium text-slate-500">{detail}</p>
          {person.recordContext?<a href={person.recordContext.href} className="block px-2 py-2 text-xs font-semibold text-slate-700">Viewing {person.recordContext.label}</a>:null}{person.id !== currentUserId ? <><button onClick={() => wave(person)} className="mt-1 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-slate-50"><Hand className="h-4 w-4" />Wave</button>{!onMobileApp ? <button onClick={() => { setActiveTab(person.activeTab || "overview"); setSelected(null); }} className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-slate-50"><ExternalLink className="h-4 w-4" />Go to their current tab</button> : null}<a href={`mailto:${encodeURIComponent(person.email || "")}`} className="flex items-center gap-2 rounded-lg px-2 py-2 text-sm hover:bg-slate-50"><Mail className="h-4 w-4" />Email</a></> : <><p className="px-2 py-2 text-xs text-slate-500">This is you.</p><div className="border-t border-slate-100 pt-1"><LogoutButton className="flex min-h-10 w-full items-center rounded-lg px-2 text-left text-sm font-semibold text-rose-700 transition hover:bg-rose-50" /></div></>}
          {message ? <p className="px-2 py-1 text-xs font-semibold text-emerald-700">{message}</p> : null}</div> : null}
      </div>;
    })}{uniquePeople.length > 6 ? <span className="grid h-9 w-9 place-items-center rounded-full border-2 border-white bg-slate-700 text-[10px] font-bold text-white">+{uniquePeople.length - 6}</span> : null}</div> : <span className="grid h-9 w-9 place-items-center rounded-full border border-slate-200 bg-slate-50 text-slate-400" title="Connecting live presence"><Users className="h-4 w-4" /></span>}
    {hovered&&typeof document!=="undefined"?createPortal(<div id="dashboard-presence-tooltip" role="tooltip" className="pointer-events-none fixed z-[200] w-max max-w-56 -translate-x-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-left shadow-lg" style={{left:hovered.left,top:hovered.top}}><b className="block text-xs font-semibold text-slate-800">{hovered.name}</b><span className="mt-0.5 block text-xs text-slate-500">{hovered.detail}</span></div>,document.body):null}
    {idleMode!=="active"&&typeof document!=="undefined"?createPortal(<div className="fixed inset-0 z-[250] grid place-items-center bg-slate-950/45 p-4" role="presentation"><section role="dialog" aria-modal="true" aria-labelledby="presence-idle-title" className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-slate-950 shadow-2xl"><span className="grid h-12 w-12 place-items-center rounded-full bg-amber-50 text-amber-700"><Clock3 className="h-6 w-6"/></span><h2 id="presence-idle-title" className="mt-4 text-xl font-black">{idleMode==="paused"?"Presence paused":"Still working?"}</h2><p className="mt-2 text-sm leading-6 text-slate-600">{idleMode==="paused"?"You were inactive for 30 minutes, so live presence updates stopped to conserve system resources.":"You have been inactive for 29 minutes. Live presence will pause in one minute unless you confirm you are still here."}</p><button type="button" autoFocus onClick={()=>resumePresenceRef.current()} className="mt-6 w-full rounded-xl bg-[#D1B064] px-4 py-3 text-sm font-black text-slate-950 hover:bg-[#c4a354]">I&apos;m still here</button></section></div>,document.body):null}
    <RemoteFieldMarkers people={people} activeTab={activeTab} currentUserId={currentUserId} />
  </div>;
}
