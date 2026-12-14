"use client";
import BugReportMenuItem from "@/components/common/BugReportMenuItem";
import RefreshButton from "@/components/ui/RefreshButton";
import AnimatedMenu from "@/components/ui/AnimatedMenu";
import { AnimatePresence } from "framer-motion";

import SiteSelect from "@/components/ui/Selector";
import DateInput from "@/components/ui/DateTimeSelector";


import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Clock3, Copy, ExternalLink, LayoutGrid, List, Mail, MapPin, MoreHorizontal, Plus, Repeat2, Search, Trash2, UserRound, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { localClosedCalendarBlocks } from "@/lib/business-hours";
import { calendarDragTimeKey } from "@/lib/customer-appointment-occurrences";
import { parseIcsEvents } from "@/lib/ics-calendar";

import { CalendarDateTime, DescriptionInput, CalendarLocation } from "@/components/dashboard/CalendarEditorControls";
import { calendarEventLayout } from "@/lib/calendar-layout";
import { deviceTimeZone, fromZonedDateTime, zoneLabel, zoneOptions, zonedDateTime } from "@/lib/calendar-time";

function weekDays(anchor) {
  const start = new Date(anchor);
  start.setHours(12, 0, 0, 0);
  start.setDate(start.getDate() - start.getDay());
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    return localDate(date);
  });
}

function localDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

const DEPARTMENT_COLORS = ["bg-blue-50 text-blue-950", "bg-emerald-50 text-emerald-950", "bg-violet-50 text-violet-950", "bg-amber-50 text-amber-950", "bg-cyan-50 text-cyan-950", "bg-pink-50 text-pink-950"];
const CATEGORY_BORDERS = { meeting: "border-blue-500", deadline: "border-rose-500", job: "border-emerald-500", busy: "border-slate-400" };
const CALENDAR_GRID_HEIGHT = 24 * 60;
function eventColor(item, people = []) {
  if (item.access === "busy" || item.metadata?.redacted) return "border-slate-400 bg-slate-200 text-slate-700";
  const ownerId=String(item.metadata?.ownerIds?.[0]||item.createdByUserId||"");
  const department = String(item.metadata?.department || people.find((person)=>String(person.id)===ownerId)?.department || "General");
  const hash = [...department].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return `${CATEGORY_BORDERS[item.metadata?.category] || CATEGORY_BORDERS.meeting} ${DEPARTMENT_COLORS[hash % DEPARTMENT_COLORS.length]}`;
}
function inputDateTime(value) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return "";
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}
function parseInviteeEmails(value) { return [...new Set(String(value || "").split(/[,;\n]/).map((item) => item.trim().toLowerCase()).filter(Boolean))]; }
function invalidInviteeEmails(value) { return parseInviteeEmails(value).filter((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)); }
function appointmentEmailAttendees(appointment, people = [], principals = [], customer = null) {
  const participantIds = new Set((appointment?.metadata?.participantIds || []).map(String));
  const principalIds = new Set([...(appointment?.metadata?.principalIds || []), ...(appointment?.metadata?.ownerPrincipalIds || []), ...(appointment?.metadata?.participantPrincipalIds || [])].map(String));
  return [...new Set([
    ...(appointment?.metadata?.guests || []),
    customer?.email,
    ...people.filter((person) => participantIds.has(String(person.id))).map((person) => person.name || person.email),
    ...principals.filter((person) => principalIds.has(String(person.id))).map((person) => person.name || person.email),
  ].map((value) => String(value || "").trim()).filter(Boolean))];
}
function emptyEvent(viewer = {}) {
  const start = new Date(); start.setMinutes(Math.ceil(start.getMinutes() / 15) * 15, 0, 0);
  const end = new Date(start.getTime() + 3600000);
  return { title: "", body: "", startsAt: inputDateTime(start), endsAt: inputDateTime(end), assignee: viewer.name || "", metadata: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "America/New_York", recurrence: "none", recurrenceEnd: "", meetingType: "custom_location", location: "", phoneNumber: "", reminders: [{ method: "email", amount: 30, unit: "minutes" }], smsNotifications: false, smsPhoneNumber: "", availability: "busy", visibility: "personal", category: "meeting", department: viewer.department || "", decisionMakerIds: [], ownerIds: viewer.id ? [String(viewer.id)] : [], participantIds: [], principalIds: [], ownerPrincipalIds: [], participantPrincipalIds: [], guests: [] } };
}
function editEventDraft(appointment) {
  const timezone = appointment.metadata?.timezone || deviceTimeZone();
  return { ...appointment, originalStart: appointment.startsAt, originalEnd: appointment.endsAt, startsAt: zonedDateTime(appointment.startsAt, timezone), endsAt: zonedDateTime(appointment.endsAt, timezone), metadata: { ...appointment.metadata, timezone } };
}
export function AppointmentsCalendarTab() {
  const [anchor, setAnchor] = useState(() => new Date());
  const days = useMemo(() => weekDays(anchor), [anchor]);
  const viewerZone = deviceTimeZone();
  const closedByDay = useMemo(() => Object.fromEntries(days.map(day => [day, localClosedCalendarBlocks(day, viewerZone)])), [days, viewerZone]);
  const [appointments, setAppointments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [contextMenu, setContextMenu] = useState(null);
  const [view, setView] = useState("week");
  const [query, setQuery] = useState("");
  const [assignee, setAssignee] = useState("all");
  const [people, setPeople] = useState([]);
  const [principals, setPrincipals] = useState([]);
  const [viewer, setViewer] = useState(null);
  const [eventEditor, setEventEditor] = useState(null);
  const [saving, setSaving] = useState(false);
  const [scopes, setScopes] = useState(() => new Set(["personal", "team", "department", "company"]));
  const [categories, setCategories] = useState(() => new Set(["meeting", "deadline", "job"]));
  const [employeeIds, setEmployeeIds] = useState(() => new Set());
  const [privateNote, setPrivateNote] = useState("");
  const [changeExplanation, setChangeExplanation] = useState("");
  const [changeStart, setChangeStart] = useState("");
  const [changeEnd, setChangeEnd] = useState("");
  const [googleConnection, setGoogleConnection] = useState(null);
  const [draggingAppointment, setDraggingAppointment] = useState(null);
  const [dragPreview, setDragPreview] = useState(null);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const newMenuRef = useRef(null);
  const icsInputRef = useRef(null);
  const weekGridRef = useRef(null);
  const [now, setNow] = useState(() => new Date());

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const from = new Date(`${days[0]}T00:00:00`);
    const to = new Date(`${days[days.length - 1]}T23:59:59`);
    try {
      const params = new URLSearchParams({ from: from.toISOString(), to: to.toISOString() });
      const response = await fetch(`/api/dashboard/customers/appointments/availability?${params}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load the appointments calendar.");
      setAppointments(Array.isArray(data.items) ? data.items : []);
      if (Array.isArray(data.people)) setPeople(data.people);
      if (Array.isArray(data.principals)) setPrincipals(data.principals);
      if (data.viewer) setViewer(data.viewer);
      if (data.googleConnection) setGoogleConnection(data.googleConnection);
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (view !== "week" || !weekGridRef.current) return;
    const current = new Date();
    weekGridRef.current.scrollTop = Math.max(0, current.getHours() * 60 + current.getMinutes() - 120);
  }, [view, days]);
  useEffect(() => {
    const close = () => setContextMenu(null);
    const escape = event => { if (event.key === "Escape" && !event.defaultPrevented) { setContextMenu(null); setNewMenuOpen(false); } };
    window.addEventListener("keydown", escape);
    window.addEventListener("click", close);
    window.addEventListener("resize", close);
    return () => { window.removeEventListener("keydown", escape); window.removeEventListener("click", close); window.removeEventListener("resize", close); };
  }, []);
  useEffect(() => {
    const close = (event) => { if (!newMenuRef.current?.contains(event.target)) setNewMenuOpen(false); };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, []);

  function beginEventCreation(kind) {
    setNewMenuOpen(false); setError("");
    if (kind === "appointment") { window.location.assign("/dashboard?tab=customers&customerSection=Appointments"); return; }
    setEventEditor(emptyEvent(viewer || {}));
  }

  async function importIcs(file) {
    if (!file) return;
    setNewMenuOpen(false); setSaving(true); setError("");
    try {
      const events = parseIcsEvents(await file.text());
      if (!events.length) throw new Error("No valid VEVENT entries were found in that .ics file.");
      for (const event of events.slice(0, 100)) {
        const response = await fetch("/api/dashboard/calendar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...event, assignee: viewer?.name || "", metadata: { timezone: event.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "America/New_York", location: event.location, recurrence:event.recurrence||"none",recurrenceEnd:event.recurrenceEnd||"",icsUid:event.uid||"", visibility: "personal", category: "meeting", meetingType: "custom_location", ownerIds: viewer?.id ? [String(viewer.id)] : [], source: "ics_import" } }) });
        if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || `Unable to import ${event.title}.`); }
      }
      await load();
    } catch (importError) { setError(importError.message || "Unable to import calendar file."); }
    finally { setSaving(false); if (icsInputRef.current) icsInputRef.current.value = ""; }
  }

  async function openDetails(appointment) {
    setSelected(appointment);
    setSelectedCustomer(null);
    setPrivateNote("");
    setContextMenu(null);
    try {
      if (appointment.access !== "busy") {
        const detailResponse = await fetch(`/api/dashboard/calendar/${appointment.seriesEntryId || appointment.id}`, { cache: "no-store" });
        const detailData = await detailResponse.json();
        if (detailResponse.ok) {
          setSelected((current) => current ? { ...current, ...detailData.appointment, canDecide: detailData.canDecide, rsvps: detailData.rsvps, changeRequests: detailData.changeRequests } : current);
          const noteResponse=await fetch(`/api/dashboard/calendar/${appointment.seriesEntryId || appointment.id}/private-note`,{cache:"no-store"});
          if(noteResponse.ok){const noteData=await noteResponse.json();setPrivateNote(noteData.note?.note||"");}
        }
      }
      if (!appointment.customerId) return;
      const response = await fetch(`/api/dashboard/customers/${appointment.customerId}`, { cache: "no-store" });
      const data = await response.json();
      if (response.ok) setSelectedCustomer(data.customer || null);
    } catch {
      // Appointment details remain usable if customer enrichment is unavailable.
    }
  }

  async function savePrivateNote(){const response=await fetch(`/api/dashboard/calendar/${selected.seriesEntryId||selected.id}/private-note`,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({note:privateNote})});if(!response.ok){const data=await response.json();setError(data.error||"Unable to save the private note.");}}
  async function updateRsvp(status){const response=await fetch(`/api/dashboard/calendar/${selected.seriesEntryId||selected.id}/rsvp`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({status})});const data=await response.json();if(!response.ok){setError(data.error||"Unable to update RSVP.");return;}setSelected((current)=>({...current,rsvps:[...(current.rsvps||[]).filter((item)=>item.participantUserId!==String(viewer?.id)),data.rsvp]}));}
  async function requestChange(){const patch={};try { if (changeStart) patch.startsAt = fromZonedDateTime(changeStart, deviceTimeZone()); if (changeEnd) patch.endsAt = fromZonedDateTime(changeEnd, deviceTimeZone()); } catch (error) { setError(error.message); return; }const response=await fetch(`/api/dashboard/calendar/${selected.seriesEntryId||selected.id}/change-requests`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({patch,explanation:changeExplanation})});const data=await response.json();if(!response.ok){setError(data.error||"Unable to submit the change request.");return;}setChangeExplanation("");setChangeStart("");setChangeEnd("");}
  async function reviewChange(requestId,status){const response=await fetch(`/api/dashboard/calendar/change-requests/${requestId}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({status})}),data=await response.json();if(!response.ok){setError(data.error||"Unable to review the change request.");return;}setSelected((current)=>({...current,changeRequests:(current.changeRequests||[]).map((item)=>item.id===requestId?data.changeRequest:item)}));if(status==="approved")await load();}
  async function connectGoogle(){const response=await fetch("/api/google-calendar/connect",{method:"POST"}),data=await response.json();if(!response.ok){setError(data.error||"Unable to connect Google Calendar.");return;}window.location.assign(data.url);}


  async function saveEvent(event) {
    event.preventDefault();
    setSaving(true); setError("");
    try {
      const ownerNames=people.filter((person)=>(eventEditor.metadata?.ownerIds||[]).map(String).includes(String(person.id))).map((person)=>person.name);
      const principalIds=[...new Set([...(eventEditor.metadata?.ownerPrincipalIds||[]),...(eventEditor.metadata?.participantPrincipalIds||[]),...(eventEditor.metadata?.principalIds||[])].map(String))];
      const payload = { type: "appointment", title:eventEditor.title, body:eventEditor.body||"", status:eventEditor.status||"Scheduled", startsAt: fromZonedDateTime(eventEditor.startsAt, eventEditor.metadata.timezone, eventEditor.originalStart), endsAt: fromZonedDateTime(eventEditor.endsAt, eventEditor.metadata.timezone, eventEditor.originalEnd), assignee:ownerNames.join(", ")||eventEditor.assignee||"", metadata: { ...eventEditor.metadata, principalIds, guests: eventEditor.metadata.guests || [] } };
      const editing = Boolean(eventEditor.id);
      const response = await fetch(editing ? `/api/dashboard/calendar/${eventEditor.id}` : "/api/dashboard/calendar", { method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to save the event.");
      setEventEditor(null); setSelected(null); await load();
      if(data.warnings?.length)setError(data.warnings.join(" "));
    } catch (saveError) { setError(saveError.message); } finally { setSaving(false); }
  }

  function toggleSet(setter, value) { setter((current) => { const next = new Set(current); if (next.has(value)) next.delete(value); else next.add(value); return next; }); }
  function mayDecide(item){if(!viewer)return true;const viewerId=String(viewer.id);return item.createdByUserId===viewerId||(item.metadata?.ownerIds||[]).map(String).includes(viewerId)||(item.metadata?.decisionMakerIds||[]).map(String).includes(viewerId);}

  function previewCalendarDrop(event, day) {
    event.preventDefault();
    if (!draggingAppointment) return;
    const gridTop = event.currentTarget.getBoundingClientRect().top;
    const time = calendarDragTimeKey({ snapMinutes: 15, clientY: event.clientY, gridTop, grabOffset: draggingAppointment.grabOffset, durationMinutes: draggingAppointment.durationMinutes });
    if (time) setDragPreview((current) => current?.day === day && current?.time === time ? current : { day, time });
  }

  async function dropCalendarAppointment(event, day) {
    event.preventDefault();
    const item = draggingAppointment;
    const time = dragPreview?.day === day ? dragPreview.time : calendarDragTimeKey({ snapMinutes: 15, clientY: event.clientY, gridTop: event.currentTarget.getBoundingClientRect().top, grabOffset: item?.grabOffset, durationMinutes: item?.durationMinutes });
    setDraggingAppointment(null); setDragPreview(null);
    if (!item || !time) return;
    let nextStart;
    try { nextStart = new Date(fromZonedDateTime(`${day}T${time}`, deviceTimeZone())); }
    catch (error) { setError(error.message); return; }
    const nextEnd = new Date(nextStart.getTime() + item.durationMinutes * 60000);
    const previous = appointments;
    const targetId = item.seriesEntryId || item.id;
    setAppointments((items) => items.map((entry) => (entry.seriesEntryId || entry.id) === targetId ? { ...entry, startsAt: nextStart.toISOString(), endsAt: nextEnd.toISOString() } : entry));
    try {
      const endpoint = item.customerId ? `/api/dashboard/customers/${item.customerId}/entries/${targetId}` : `/api/dashboard/calendar/${targetId}`;
      const response = await fetch(endpoint, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ startsAt: nextStart.toISOString(), endsAt: nextEnd.toISOString() }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to reschedule the event.");
      await load();
    } catch (moveError) {
      setAppointments(previous);
      setError(`${moveError.message} Nothing was changed.`);
    }
  }

  function openCustomer(appointment) {
    window.location.assign(`/dashboard?tab=customers&customerId=${encodeURIComponent(appointment.customerId)}&customerSection=Appointments`);
  }

  async function cancelAppointment(appointment) {
    setContextMenu(null);
    const recurring = appointment.metadata?.recurrence && appointment.metadata.recurrence !== "none";
    if (!window.confirm(`Cancel “${appointment.title}”${recurring ? " and its recurring series" : ""}?\n\nThe customer will receive a cancellation email.`)) return;
    try {
      const response = await fetch(appointment.customerId ? `/api/dashboard/customers/${appointment.customerId}/entries/${appointment.seriesEntryId || appointment.id}` : `/api/dashboard/calendar/${appointment.seriesEntryId || appointment.id}`, { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to cancel appointment.");
      setSelected(null);
      await load();
    } catch (cancelError) {
      setError(cancelError.message);
    }
  }

  function copyWhen(appointment) {
    const when = new Date(appointment.startsAt).toLocaleString([], { weekday: "long", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
    navigator.clipboard?.writeText(`${appointment.title} — ${when}`);
    setContextMenu(null);
  }

  const assignees = useMemo(() => [...new Set(appointments.map((item) => item.assignee).filter(Boolean))].sort(), [appointments]);
  const visibleAppointments = useMemo(() => appointments.filter((item) => {
    const haystack = `${item.title || ""} ${item.assignee || ""} ${item.body || ""} ${item.metadata?.location || ""} ${(item.metadata?.guests || []).join(" ")}`.toLowerCase();
    const scope = item.metadata?.visibility || "personal", category = item.metadata?.category || "meeting", owners = (item.metadata?.ownerIds || []).map(String);
    return (assignee === "all" || item.assignee === assignee) && (item.access === "busy" || scopes.has(scope)) && (item.access === "busy" || categories.has(category)) && (!employeeIds.size || item.access === "busy" || owners.some((id) => employeeIds.has(id))) && (!query.trim() || haystack.includes(query.trim().toLowerCase()));
  }), [appointments, assignee, categories, employeeIds, query, scopes]);
  const todayKey = localDate(now);
  const currentTimeTop = now.getHours() * 60 + now.getMinutes();
  const weekLabel = `${new Date(`${days[0]}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ${new Date(`${days[6]}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`;
  function moveWeek(amount) { setAnchor((current) => { const next = new Date(current); next.setDate(next.getDate() + amount * 7); return next; }); }

  return (
    <div className="mx-auto max-w-[1500px] space-y-5">
      {error ? <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex shrink-0 items-center gap-1.5" aria-label="Calendar navigation">
                <button type="button" onClick={() => moveWeek(-1)} aria-label="Previous week" className="grid h-10 w-10 place-items-center rounded-lg border border-slate-300 bg-white transition hover:bg-slate-50"><ChevronLeft className="h-4 w-4" /></button>
                <button type="button" onClick={() => setAnchor(new Date())} className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold transition hover:bg-slate-50">Today</button>
                <button type="button" onClick={() => moveWeek(1)} aria-label="Next week" className="grid h-10 w-10 place-items-center rounded-lg border border-slate-300 bg-white transition hover:bg-slate-50"><ChevronRight className="h-4 w-4" /></button>
              </div>
              <strong className="min-w-0 truncate pl-1 text-sm font-semibold text-slate-700 sm:text-base" title={weekLabel}>{weekLabel}</strong><span className="text-xs text-slate-600">{zoneLabel(deviceTimeZone())} (this device)</span>
            </div>
            <div className="flex flex-wrap items-center gap-2 lg:justify-end">
              <div ref={newMenuRef} className="relative">
                <button type="button" aria-haspopup="menu" aria-expanded={newMenuOpen} onClick={() => setNewMenuOpen((open) => !open)} className="inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-[#D1B064] px-4 text-sm font-semibold text-slate-950 transition hover:bg-[#c5a352]"><Plus className="h-4 w-4" />New<ChevronDown className="h-4 w-4" /></button>
                {<AnimatePresence>{newMenuOpen ? <AnimatedMenu role="menu" aria-label="Create new" className="absolute right-0 top-12 z-50 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
                  <button role="menuitem" type="button" onClick={() => beginEventCreation("event")} className="flex w-full gap-3 rounded-lg p-3 text-left hover:bg-slate-50"><CalendarDays className="mt-0.5 h-5 w-5 text-[#9b7a2f]"/><span><b className="block text-sm">Event</b><small className="text-slate-500">Meeting, deadline, or general calendar block</small></span></button>
                  <button role="menuitem" type="button" onClick={() => beginEventCreation("appointment")} className="flex w-full gap-3 rounded-lg p-3 text-left hover:bg-slate-50"><UserRound className="mt-0.5 h-5 w-5 text-[#9b7a2f]"/><span><b className="block text-sm">Customer appointment</b><small className="text-slate-500">Continue in Customers → Appointments</small></span></button>
                  <button role="menuitem" type="button" onClick={() => icsInputRef.current?.click()} className="flex w-full gap-3 rounded-lg p-3 text-left hover:bg-slate-50"><CalendarDays className="mt-0.5 h-5 w-5 text-[#9b7a2f]"/><span><b className="block text-sm">Import .ics file</b><small className="text-slate-500">Add up to 100 external calendar events</small></span></button>
                  <BugReportMenuItem onClose={() => setContextMenu(null)} />
      </AnimatedMenu> : null}</AnimatePresence>}
                <input ref={icsInputRef} type="file" accept=".ics,text/calendar" className="hidden" onChange={(event) => importIcs(event.target.files?.[0])} />
              </div>
              <RefreshButton label="Refresh calendar" onClick={load} busy={loading} />
            </div>
          </div>
          <div className="grid gap-2 border-t border-slate-100 pt-4 md:grid-cols-[minmax(220px,1fr)_minmax(210px,280px)_auto] md:items-center">
            <label className="relative min-w-0"><span className="sr-only">Search appointments</span><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search appointments…" className="h-10 w-full rounded-lg border border-slate-300 pl-9 pr-3 text-sm outline-none transition focus:border-[#D1B064] focus:ring-2 focus:ring-[#D1B064]/20" /></label>
            <SiteSelect value={assignee} onChange={(event) => setAssignee(event.target.value)} aria-label="Filter by appointment setter" className="h-10 min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none transition focus:border-[#D1B064] focus:ring-2 focus:ring-[#D1B064]/20"><option value="all">All appointment setters</option>{assignees.map((name) => <option key={name} value={name}>{name}</option>)}</SiteSelect>
            <div role="tablist" aria-label="Calendar view" className="grid h-10 grid-cols-2 rounded-lg bg-slate-100 p-1 md:w-[190px]"><button role="tab" aria-selected={view === "week"} onClick={() => setView("week")} className={`flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm font-semibold transition ${view === "week" ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}><LayoutGrid className="h-4 w-4" />Week</button><button role="tab" aria-selected={view === "agenda"} onClick={() => setView("agenda")} className={`flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm font-semibold transition ${view === "agenda" ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}><List className="h-4 w-4" />Agenda</button></div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-4 border-t border-slate-100 pt-3 text-xs">
          <FilterGroup label="Visibility" values={["personal","team","department","company"]} selected={scopes} onToggle={(value)=>toggleSet(setScopes,value)} />
          <FilterGroup label="Type" values={["meeting","deadline",{value:"job", label:"Project"}]} selected={categories} onToggle={(value)=>toggleSet(setCategories,value)} />
          {viewer?.role === "admin" ? <FilterGroup label="Employees" values={people.map((person)=>({value:String(person.id),label:person.name}))} selected={employeeIds} onToggle={(value)=>toggleSet(setEmployeeIds,value)} /> : null}
          {viewer?.role === "admin"?<button type="button" onClick={connectGoogle} className="ml-auto rounded-lg border border-slate-300 px-3 py-2 font-semibold">{googleConnection?.connected?"Reconnect company calendar":"Connect company calendar"}</button>:null}
          {googleConnection?.connected ? <p className="text-emerald-800">Company calendar connected · {googleConnection.email}</p> : googleConnection?.configured ? <p className="text-amber-800">An administrator needs to connect the company calendar once. Staff can then schedule Google Meets from their own accounts.</p> : null}
          {googleConnection?.configured === false ? <p role="status" className="w-full text-amber-800">Google Meet scheduling needs an administrator to finish the Google Calendar setup.</p> : googleConnection?.lastError ? <p role="status" className="w-full text-amber-800">Google Calendar needs attention: {googleConnection.lastError}</p> : null}
        </div>
      </div>
      {view === "week" ? <div ref={weekGridRef} className="max-h-[72vh] overflow-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex min-w-[964px]">
          <div className="w-16 shrink-0 border-r border-slate-200 bg-slate-50"><div className="sticky top-0 z-30 h-[65px] border-b border-slate-200 bg-slate-50 pt-4 text-center text-[10px] font-bold uppercase text-slate-400">{zoneLabel(viewerZone)}</div><div className="relative h-[1440px]">{Array.from({ length: 24 }, (_, hour) => hour).map((hour) => <span key={hour} className="absolute right-2 -translate-y-1/2 text-[10px] font-semibold text-slate-500" style={{ top: `${hour * 60}px` }}>{new Date(2026, 0, 1, hour).toLocaleTimeString([], { hour: "numeric" })}</span>)}</div></div>
        <div className="grid min-w-[900px] flex-1 grid-cols-7 divide-x divide-slate-200">
          {days.map((day) => {
            const items = visibleAppointments.filter((item) => localDate(item.startsAt) === day);
            const layout = calendarEventLayout(items);
            const closedBlocks = closedByDay[day];
            return <section key={day} className="min-h-[1505px] bg-[linear-gradient(to_bottom,transparent_59px,#e2e8f0_60px)] bg-[length:100%_60px]">
              <header className={`sticky top-0 z-10 border-b px-2 py-3 text-center ${day === todayKey ? "border-[#D1B064] bg-[#FFF8E5]" : "border-slate-200 bg-white"}`}>
                <p className="text-[10px] font-bold uppercase text-slate-500">{new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" })}</p>
                <p className="mt-1 text-sm font-semibold">{new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</p>
              </header>
              <div
                className="relative h-[1440px] p-2"
                onDragOver={(event) => previewCalendarDrop(event, day)}
                onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDragPreview(null); }}
                onDrop={(event) => dropCalendarAppointment(event, day)}
              >
                {closedBlocks.map((block, index) => <div key={`${block.top}-${index}`} className="pointer-events-none absolute inset-x-0 z-[1] border-y border-slate-300/70 bg-slate-200/75" style={{top:block.top,height:block.height}}><span className="absolute right-1.5 top-1 text-[9px] font-bold uppercase tracking-wide text-slate-500">{block.label}</span></div>)}
                {day === todayKey ? <div aria-label="Current time" className="pointer-events-none absolute inset-x-0 z-20 flex items-center" style={{ top: `${currentTimeTop}px` }}><span className="h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-rose-600"/><span className="h-0.5 flex-1 bg-rose-600"/></div> : null}
                {dragPreview?.day === day && draggingAppointment ? <div className="pointer-events-none absolute left-2 right-2 z-30 overflow-hidden rounded-lg border-2 border-dashed border-[#9b7a2f] bg-[#FFF8E5]/95 p-2 shadow-lg" style={{ top: `${Number(dragPreview.time.slice(0,2))*60+Number(dragPreview.time.slice(3,5))}px`, height: `${Math.max(48,Math.min(180,draggingAppointment.durationMinutes))}px` }}><b className="block truncate text-xs">{draggingAppointment.title}</b><span className="text-[11px] font-semibold text-[#765513]">Move to {new Date(`2026-01-01T${dragPreview.time}:00`).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"})}</span></div> : null}
                {items.map((item) => { const date = new Date(item.startsAt); const end = new Date(item.endsAt || item.startsAt); const durationMinutes = Math.max(5, (end.getTime() - date.getTime()) / 60000); const top = Math.max(0, Math.min(CALENDAR_GRID_HEIGHT - 5, date.getHours() * 60 + date.getMinutes())); const height = Math.max(48, Math.min(180, durationMinutes)); const placement=layout.get(item.occurrenceId||item.id); const movable = item.access === "full" && mayDecide(item) && !item.isRecurringOccurrence; return <article key={item.occurrenceId || item.id} draggable={movable} role="button" tabIndex={0} title={movable ? "Drag to reschedule in 15-minute increments" : item.isRecurringOccurrence ? "Edit the recurring series to change its schedule" : undefined} onClick={() => openDetails(item)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") openDetails(item); }} onDragStart={(event) => { if (!movable) { event.preventDefault(); return; } event.dataTransfer.effectAllowed="move"; event.dataTransfer.setData("text/calendar-appointment-id",item.seriesEntryId||item.id); setDraggingAppointment({...item,durationMinutes,grabOffset:Math.max(0,event.clientY-event.currentTarget.getBoundingClientRect().top)}); }} onDragEnd={() => {setDraggingAppointment(null);setDragPreview(null);}} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setContextMenu({ appointment: item, x: event.clientX, y: event.clientY }); }} className={`absolute left-2 right-2 overflow-hidden rounded-lg border-l-4 p-2 text-left shadow-sm transition hover:z-20 hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-[#D1B064] ${movable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"} ${draggingAppointment?.id === item.id ? "opacity-25" : ""} ${eventColor(item,people)}`} style={{ top: `${top}px`, height: `${height}px`, left:`calc(${placement.lane*100/placement.columns}% + 4px)`,right:"auto",width:`calc(${100/placement.columns}% - 8px)` }}>
                  <b className="block text-xs text-slate-950">{item.title || "Occupied"}</b>
                  <span className="mt-1 flex items-center gap-1 text-[11px] text-slate-600"><Clock3 className="h-3 w-3" />{new Date(item.startsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>
                  <span className="mt-1 flex items-center gap-1 truncate text-[11px] text-slate-600"><UserRound className="h-3 w-3" />{item.assignee || "Unassigned"}</span>
                  {item.isRecurringOccurrence ? <span className="mt-1 block text-[10px] font-semibold text-slate-500">Recurring occurrence</span> : null}
                  <MoreHorizontal className="absolute right-1.5 top-1.5 h-3.5 w-3.5 text-slate-400" />
                </article>; })}
              </div>
            </section>;
          })}
        </div>
        </div>
      </div> : <Agenda appointments={visibleAppointments} days={days} onOpen={openDetails} />}
      <p className="flex items-center gap-2 text-xs text-slate-500"><CalendarDays className="h-4 w-4" />Occupied times are loaded from the shared customer appointment schedule.</p>
      {<AnimatePresence>{contextMenu ? <AnimatedMenu className="fixed z-[70] w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-2xl" style={{ left: Math.min(contextMenu.x, window.innerWidth - 240), top: Math.min(contextMenu.y, window.innerHeight - 230) }} onClick={(event) => event.stopPropagation()} role="menu">
        <button className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50" onClick={() => openDetails(contextMenu.appointment)}><CalendarDays className="h-4 w-4" />View details</button>
        {contextMenu.appointment.customerId?<button className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50" onClick={() => openCustomer(contextMenu.appointment)}><ExternalLink className="h-4 w-4" />Open and edit</button>:null}
        <button className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50" onClick={() => copyWhen(contextMenu.appointment)}><Copy className="h-4 w-4" />Copy appointment time</button>
        {mayDecide(contextMenu.appointment)?<button className="flex w-full items-center gap-2 border-t border-slate-100 px-3 py-2 text-left text-sm text-rose-700 hover:bg-rose-50" onClick={() => cancelAppointment(contextMenu.appointment)}><Trash2 className="h-4 w-4" />Cancel appointment</button>:null}
      </AnimatedMenu> : null}</AnimatePresence>}
      {eventEditor ? <EventEditor saveError={error} locations={appointments.map(item=>item.metadata?.location)} draft={eventEditor} setDraft={setEventEditor} people={people} viewer={viewer} saving={saving} onSubmit={saveEvent} onClose={()=>setEventEditor(null)} /> : null}
      {selected ? <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/55 p-4" onMouseDown={() => setSelected(null)}><section className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white shadow-2xl" onMouseDown={(event) => event.stopPropagation()} aria-label="Appointment details">
        <header className="flex items-start justify-between border-b border-slate-200 p-5"><div><p className="text-xs font-bold uppercase tracking-[.15em] text-[#9b7a2f]">Appointment</p><h2 className="mt-1 text-xl font-semibold text-slate-950">{selected.title}</h2><p className="mt-1 text-sm text-slate-500">{selectedCustomer?.name || "Customer appointment"}</p></div><button onClick={() => setSelected(null)} className="rounded-lg border border-slate-200 p-2" aria-label="Close appointment details"><X className="h-4 w-4" /></button></header>
        <div className="space-y-4 p-5 text-sm">
          <div className="grid gap-3 sm:grid-cols-2"><Detail icon={Clock3} label="When" value={new Date(selected.startsAt).toLocaleString([], { weekday: "long", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })} /><Detail icon={UserRound} label="Assigned to" value={selected.assignee || "Unassigned"} /><Detail icon={MapPin} label="Location" value={selected.metadata?.location || "Not specified"} /><Detail icon={Repeat2} label="Repeats" value={selected.metadata?.recurrence && selected.metadata.recurrence !== "none" ? `${selected.metadata.recurrence}${selected.metadata.recurrenceEnd ? ` through ${selected.metadata.recurrenceEnd}` : ""}` : "Does not repeat"} /><Detail icon={Mail} label="Email attendees" value={appointmentEmailAttendees(selected, people, principals, selectedCustomer).join(", ") || "None"} /><Detail icon={CalendarDays} label="Meeting type" value={String(selected.metadata?.meetingType || "appointment").replaceAll("_", " ")} /></div>
          {selected.body ? <div className="rounded-xl border border-slate-200 bg-slate-50 p-4"><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Notes</p><p className="mt-2 whitespace-pre-wrap text-slate-700">{selected.body}</p></div> : null}
          {(selected.metadata?.participantIds||[]).map(String).includes(String(viewer?.id))?<div className="rounded-xl border border-slate-200 p-4"><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Your RSVP</p><div className="mt-2 flex gap-2">{["accepted","tentative","declined"].map((status)=><button key={status} type="button" onClick={()=>updateRsvp(status)} className={`rounded-lg border px-3 py-2 capitalize ${(selected.rsvps||[]).some((item)=>item.participantUserId===String(viewer?.id)&&item.status===status)?"border-[#D1B064] bg-[#FFF8E5]":"border-slate-200"}`}>{status}</button>)}</div></div>:null}
          {selected.metadata?.googleMeetUrl?<a target="_blank" rel="noreferrer" className="block rounded-lg bg-blue-50 p-3 text-blue-700" href={selected.metadata.googleMeetUrl}>Join Google Meet</a>:null}
          {selected.access==="full"?<div className="rounded-xl border border-slate-200 p-4"><p className="text-xs font-bold uppercase tracking-wide text-slate-500">My private internal note</p><textarea value={privateNote} onChange={(event)=>setPrivateNote(event.target.value)} className="mt-2 min-h-20 w-full rounded-lg border border-slate-300 p-2"/><button type="button" onClick={savePrivateNote} className="mt-2 rounded-lg border px-3 py-2 font-semibold">Save private note</button></div>:null}
          {selected.access==="full"&&!selected.canDecide?<div className="rounded-xl border border-slate-200 p-4"><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Request a change</p><div className="mt-2 grid gap-2 sm:grid-cols-2"><EditorField label="Requested start (optional)" type="datetime-local" value={changeStart} onChange={setChangeStart}/><EditorField label="Requested end (optional)" type="datetime-local" value={changeEnd} onChange={setChangeEnd}/></div><textarea value={changeExplanation} onChange={(event)=>setChangeExplanation(event.target.value)} placeholder="Describe the change you need" className="mt-2 min-h-20 w-full rounded-lg border border-slate-300 p-2"/><button type="button" onClick={requestChange} className="mt-2 rounded-lg border px-3 py-2 font-semibold">Submit request</button></div>:null}
          {selected.canDecide&&(selected.changeRequests||[]).length?<div className="rounded-xl border border-slate-200 p-4"><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Change requests</p><div className="mt-2 space-y-2">{selected.changeRequests.map((request)=><div key={request.id} className="rounded-lg bg-slate-50 p-3"><p className="text-slate-700">{request.explanation||"Requested event change"}</p><p className="mt-1 text-xs capitalize text-slate-500">{request.status}</p>{request.status==="pending"?<div className="mt-2 flex gap-2"><button type="button" onClick={()=>reviewChange(request.id,"approved")} className="rounded border border-emerald-300 px-2 py-1 text-emerald-700">Approve</button><button type="button" onClick={()=>reviewChange(request.id,"declined")} className="rounded border border-rose-300 px-2 py-1 text-rose-700">Decline</button></div>:null}</div>)}</div></div>:null}
        </div>
        <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-200 p-4">{selected.canDecide ? <button onClick={() => setEventEditor(editEventDraft(selected))} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-[#D1B064] px-4 text-sm font-semibold">{"Edit event"}</button> : null}{selected.canDecide ? <button onClick={() => cancelAppointment(selected)} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-rose-200 px-4 text-sm font-semibold text-rose-700"><Trash2 className="h-4 w-4" />Cancel</button> : null}{selected.customerId ? <button onClick={() => openCustomer(selected)} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#D1B064] px-4 text-sm font-semibold text-slate-950"><ExternalLink className="h-4 w-4" />Open Customer</button> : null}</footer>
      </section></div> : null}
    </div>
  );
}

function Detail({ icon: Icon, label, value }) {
  return <div className="rounded-xl border border-slate-200 p-3"><p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500"><Icon className="h-4 w-4" />{label}</p><p className="mt-2 capitalize text-slate-800">{value}</p></div>;
}

function Agenda({ appointments, days, onOpen }) {
  const grouped = days.map((day) => ({ day, items: appointments.filter((item) => localDate(item.startsAt) === day).sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt)) }));
  return <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">{grouped.map(({ day, items }) => <section key={day} className="grid border-b border-slate-100 last:border-0 md:grid-cols-[180px_1fr]"><header className="bg-slate-50 p-4"><p className="font-bold text-slate-900">{new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: "long" })}</p><p className="text-sm text-slate-500">{new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { month: "long", day: "numeric" })}</p></header><div className="divide-y divide-slate-100">{items.length ? items.map((item) => <button type="button" key={item.occurrenceId || item.id} onClick={() => onOpen(item)} className="grid w-full gap-2 p-4 text-left transition hover:bg-[#fffaf0] sm:grid-cols-[150px_1fr_180px]"><span className="font-semibold text-[#765513]">{new Date(item.startsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} – {new Date(item.endsAt || item.startsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span><span><b className="block text-slate-950">{item.title || "Occupied"}</b><small className="mt-1 block truncate text-slate-500">{item.metadata?.location || item.body || "No additional details"}</small></span><span className="flex items-center gap-2 text-sm text-slate-600"><UserRound className="h-4 w-4" />{item.assignee || "Unassigned"}</span></button>) : <p className="p-5 text-sm text-slate-400">No appointments</p>}</div></section>)}</div>;
}

function FilterGroup({ label, values, selected, onToggle }) {
  return <fieldset className="flex flex-wrap items-center gap-1.5"><legend className="mr-1 inline font-bold uppercase tracking-wide text-slate-500">{label}</legend>{values.map((entry)=>{const value=typeof entry==="string"?entry:entry.value,labelText=typeof entry==="string"?entry:entry.label;return <button type="button" key={value} aria-pressed={selected.has(value)} onClick={()=>onToggle(value)} className={`rounded-full border px-2.5 py-1 capitalize ${selected.has(value)?"border-[#D1B064] bg-[#FFF8E5] text-[#765513]":"border-slate-200 text-slate-500"}`}>{labelText}</button>})}</fieldset>;
}

function EventEditor({ saveError="", locations=[], draft, setDraft, people, viewer, saving, onSubmit, onClose }) {
  const metadata=draft.metadata||{};
  const smsAttendeeIds=new Set([...(metadata.ownerIds||[]),...(metadata.participantIds||[])].map(String));
  const smsPeople=people.filter(person=>smsAttendeeIds.has(String(person.id)));
  const updateMeta=(patch)=>setDraft((current)=>({...current,metadata:{...current.metadata,...patch}}));
  const toggleId=(key,id)=>{const current=new Set((metadata[key]||[]).map(String));if(current.has(String(id)))current.delete(String(id));else current.add(String(id));updateMeta({[key]:[...current]});};
  const departments=[...new Set(people.map((person)=>person.department).filter(Boolean))].sort();
  const canUseWide=viewer?.role==="admin";
  const guestInput=draft.guestInput??(metadata.guests||[]).join(", "),badInvitees=invalidInviteeEmails(guestInput);
  let endError = "";
  if (draft.startsAt && draft.endsAt) {
    try {
      const start = fromZonedDateTime(draft.startsAt, metadata.timezone, draft.originalStart);
      const end = fromZonedDateTime(draft.endsAt, metadata.timezone, draft.originalEnd);
      if (end <= start) endError = "End must be after the start time.";
    } catch (error) { endError = error.message; }
  }
  const recurrenceError=metadata.recurrence!=="none"&&(!metadata.recurrenceEnd||metadata.recurrenceEnd<draft.startsAt.slice(0, 10))?"Repeat-until must be on or after the event start date.":"";
  const departmentError=metadata.visibility==="department"&&!metadata.department?"Choose a department for department visibility.":"";
  const ownerError=!((metadata.ownerIds||[]).length+(metadata.ownerPrincipalIds||[]).length)?"At least one owner is required.":"";
  const phoneError=metadata.meetingType==="phone_call"&&!String(metadata.phoneNumber||"").trim()?"Enter the number that should be called.":"";
  const guestError=badInvitees.length?`Invalid invitee email${badInvitees.length===1?"":"s"}: ${badInvitees.join(", ")}`:"";
  const errors=[endError,recurrenceError,departmentError,ownerError,phoneError,guestError].filter(Boolean),hasErrors=errors.length>0;
  const guardedSubmit=(event)=>{if(hasErrors){event.preventDefault();return;}onSubmit(event);};
  return <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/60 p-4" onMouseDown={onClose}><form onSubmit={guardedSubmit} onMouseDown={(event)=>event.stopPropagation()} className="max-h-[94vh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
    <div className="flex items-start justify-between"><div><p className="text-xs font-bold uppercase tracking-[.15em] text-[#9b7a2f]">Event details</p><h2 className="mt-1 text-xl font-semibold">{draft.id?"Edit event":"New event"}</h2></div><button type="button" onClick={onClose} aria-label="Close event editor" className="rounded-lg border p-2"><X className="h-4 w-4"/></button></div>
    <div className="mt-5 grid gap-4 md:grid-cols-2">
      <EditorField className="md:col-span-2" label="Title" required value={draft.title} onChange={(value)=>setDraft((current)=>({...current,title:value}))}/>
      <CalendarDateTime label="Starts" required value={draft.startsAt} onChange={(value)=>setDraft((current)=>({...current,startsAt:value}))}/>
      <CalendarDateTime label="Ends" required value={draft.endsAt} error={endError} onChange={(value)=>setDraft((current)=>({...current,endsAt:value}))}/>
      <label className="flex items-center gap-2 text-sm font-medium text-slate-700"><input type="checkbox" checked={metadata.allDay===true} onChange={(event)=>updateMeta({allDay:event.target.checked})}/>All day</label>
      <EditorSelect label="Availability" value={metadata.availability||"busy"} options={[{value:"busy",label:"Busy — blocks this time"},{value:"free",label:"Available — overlaps welcome"},{value:"tentative",label:"Tentative — may be available"}]} onChange={(value)=>updateMeta({availability:value})}/>
      <div>
        <EditorSelect label="Event time zone" value={metadata.timezone} options={zoneOptions(metadata.timezone)} onChange={(timezone)=>updateMeta({timezone})}/>
        <p className="mt-1 text-xs text-slate-500">Start and end times use this zone. The calendar displays {zoneLabel(deviceTimeZone())} (this device).</p>
      </div>
      <EditorSelect label="Event type" value={metadata.category||"meeting"} options={["meeting","deadline",{value:"job", label:"Project"}]} onChange={(value)=>updateMeta({category:value})}/>
      <EditorSelect label="Visibility" value={metadata.visibility||"personal"} options={canUseWide?["personal","team","department","company"]:["personal","team"]} onChange={(value)=>updateMeta({visibility:value})}/>
      <p className="md:col-span-2 text-xs text-slate-500">Personal: invited people. Team: owners’ reporting-line peers and reports. Department: everyone in the selected department. Company: all staff. Existing administrator and supervisor access still applies.</p>
      <label className="text-sm font-medium text-slate-700">Department<SiteSelect aria-invalid={Boolean(departmentError)} className={`mt-1 h-10 w-full rounded-lg border bg-white px-3 ${departmentError?"border-rose-500 bg-rose-50":"border-slate-300"}`} value={metadata.department||""} onChange={(event)=>updateMeta({department:event.target.value})}><option value="">No department</option>{departments.map((department)=><option key={department}>{department}</option>)}</SiteSelect>{departmentError?<span className="mt-1 block text-xs font-medium text-rose-600">{departmentError}</span>:null}</label>
      <EditorSelect label="Appointment type" value={metadata.meetingType||"custom_location"} options={["customer_site","phone_call","in_office","custom_location","google_meet"]} onChange={(value)=>updateMeta({meetingType:value})}/>
      {metadata.meetingType==="phone_call"?<EditorField label="Phone number to call" required value={metadata.phoneNumber||""} error={phoneError} onChange={(value)=>updateMeta({phoneNumber:value})}/>:null}
      <CalendarLocation value={metadata.location||""} suggestions={locations} onChange={(value)=>updateMeta({location:value})}/>
      <EditorSelect label="Repeats" value={metadata.recurrence||"none"} options={["none","daily","weekly","monthly","yearly"]} onChange={(value)=>updateMeta({recurrence:value})}/>
      {metadata.recurrence!=="none"?<EditorField label="Repeat until" type="date" required value={metadata.recurrenceEnd||""} error={recurrenceError} onChange={(value)=>updateMeta({recurrenceEnd:value})}/>:null}
      <p className="md:col-span-2 text-sm text-slate-500">Owner: {people.find(person => String(person.id) === String(draft.createdByUserId || viewer?.id))?.name || (draft.id ? draft.assignee || "Event creator" : viewer?.name || "You")}</p>
      <label className="md:col-span-2 text-sm font-medium text-slate-700">Invitee emails<input aria-label="Invitee emails" aria-invalid={Boolean(guestError)} value={guestInput} placeholder="alex@example.com, sam@example.com" onChange={(event)=>{const value=event.target.value;setDraft((current)=>({...current,guestInput:value,metadata:{...current.metadata,guests:parseInviteeEmails(value)}}));}} className={`mt-1 h-10 w-full rounded-lg border px-3 ${guestError?"border-rose-500 bg-rose-50":"border-slate-300"}`}/>{guestError?<span className="mt-1 block text-xs font-medium text-rose-600">{guestError}</span>:<span className="mt-1 block text-xs font-normal text-slate-500">Add multiple addresses separated by commas, semicolons, or new lines.</span>}</label>
      <div className="md:col-span-2 rounded-xl border border-slate-200 p-3 text-sm"><label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={metadata.smsNotifications===true} onChange={(event)=>updateMeta({smsNotifications:event.target.checked})}/>Send SMS updates and SMS reminders</label>{metadata.smsNotifications?<div className="mt-3 space-y-3"><PersonPicker label="Text reminders" people={smsPeople} selected={(metadata.smsEmployeeIds||[]).filter(id=>smsAttendeeIds.has(String(id)))} onToggle={id=>toggleId("smsEmployeeIds",id)}/><p className="text-xs text-slate-500">Reminders use the saved mobile number on your profile.</p>{metadata.visibility!=="personal"?<EditorField label="Additional mobile number (optional)" type="tel" value={metadata.smsPhoneNumber||""} onChange={value=>updateMeta({smsPhoneNumber:value})}/>:null}</div>:null}</div>
      <div className="md:col-span-2 rounded-xl border border-slate-200 p-3"><div className="flex items-center justify-between"><b className="text-sm">Reminders</b><button type="button" onClick={()=>updateMeta({reminders:[...(metadata.reminders||[]),{method:"email",amount:30,unit:"minutes"}]})} className="text-xs font-semibold text-blue-700">Add reminder</button></div><div className="mt-2 space-y-2">{(metadata.reminders||[]).map((reminder,index)=><div key={index} className="grid grid-cols-[1fr_90px_1fr_auto] gap-2"><SiteSelect className="h-9 rounded border px-2" value={reminder.method} onChange={(event)=>updateMeta({reminders:metadata.reminders.map((item,i)=>i===index?{...item,method:event.target.value}:item)})}><option value="email">Email</option><option value="sms">SMS</option></SiteSelect><input className="h-9 rounded border px-2" type="number" min="0" value={reminder.amount} onChange={(event)=>updateMeta({reminders:metadata.reminders.map((item,i)=>i===index?{...item,amount:Number(event.target.value)}:item)})}/><SiteSelect className="h-9 rounded border px-2" value={reminder.unit} onChange={(event)=>updateMeta({reminders:metadata.reminders.map((item,i)=>i===index?{...item,unit:event.target.value}:item)})}><option value="minutes">Minutes</option><option value="hours">Hours</option><option value="days">Days</option></SiteSelect><button type="button" aria-label="Remove reminder" onClick={()=>updateMeta({reminders:metadata.reminders.filter((_,i)=>i!==index)})}><X className="h-4 w-4"/></button></div>)}</div></div>
      <DescriptionInput value={draft.body||""} onChange={value=>setDraft(current=>({...current,body:typeof value==="function"?value(current.body):value}))}/>
    </div>
    {saveError?<p role="alert" className="mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{saveError}</p>:null}
    {hasErrors?<div role="alert" className="mt-5 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700"><b>Fix before saving:</b><ul className="mt-1 list-disc pl-5">{errors.map((message)=><li key={message}>{message}</li>)}</ul></div>:null}
    <div className="mt-6 flex justify-end gap-2"><button type="button" onClick={onClose} className="rounded-lg border px-4 py-2 text-sm font-semibold">Cancel</button><button disabled={saving||hasErrors} className="rounded-lg bg-[#D1B064] px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-45">{saving?"Saving…":draft.id?"Save changes":"Create event"}</button></div>
  </form></div>;
}

function EditorField({label,className="",onChange,error="",...props}){const Field=["date","datetime-local","month","week"].includes(props.type)?DateInput:"input";return <label className={`${className} text-sm font-medium text-slate-700`}>{label}<Field {...props} aria-label={label} aria-invalid={Boolean(error)} onChange={(event)=>onChange(event.target.value)} className={`mt-1 h-10 w-full rounded-lg border px-3 ${error?"border-rose-500 bg-rose-50":"border-slate-300"}`}/>{error?<span className="mt-1 block text-xs font-medium text-rose-600">{error}</span>:null}</label>}
function EditorSelect({label,value,options,onChange}){return <label className="text-sm font-medium text-slate-700">{label}<SiteSelect value={value} onChange={(event)=>onChange(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 capitalize">{options.map((option)=>{const key=typeof option==="string"?option:option.value;return <option key={key} value={key}>{typeof option==="string"?option.replaceAll("_"," "):option.label}</option>})}</SiteSelect></label>}
function PersonPicker({label,people,selected,onToggle,className="",error=""}){const chosen=new Set(selected.map(String));return <fieldset className={`${className} rounded-xl border p-3 ${error?"border-rose-300 bg-rose-50/40":"border-slate-200"}`}><legend className="px-1 text-sm font-semibold text-slate-700">{label}</legend><div className="flex flex-wrap gap-2">{people.map((person)=><label key={person.id} className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs ${chosen.has(String(person.id))?"border-[#D1B064] bg-[#FFF8E5]":"border-slate-200"}`}><input type="checkbox" checked={chosen.has(String(person.id))} onChange={()=>onToggle(person.id)}/>{person.name}{person.department?` · ${person.department}`:""}</label>)}</div>{error?<p className="mt-2 text-xs font-medium text-rose-600">{error}</p>:null}</fieldset>}
