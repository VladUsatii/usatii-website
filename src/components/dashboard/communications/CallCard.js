"use client";
import { ConnectionDisclosure } from "../relationships/ConnectionDisclosure";
import AnimatedMenu from "@/components/ui/AnimatedMenu";
import { AnimatePresence } from "framer-motion";

import DateInput from "@/components/ui/DateTimeSelector";

import SiteSelect from "@/components/ui/Selector";


import { AlertCircle, Download, LoaderCircle, MoreHorizontal, Pause, Phone, PhoneCall, PhoneIncoming, PhoneMissed, Play, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { useRef, useState } from "react";
import { formatDateTime, formatDuration } from "@/components/dashboard/communications/ui";
import { CallSummaryCard } from "@/components/dashboard/communications/CallSummaryCard";
import { inferRecordingStatus } from "@/lib/communications/call-state";
import { useDismissibleLayer } from "@/components/dashboard/useDismissibleLayer";

function callLabel(call) {
  const direction=String(call?.direction||"").toLowerCase(),status=String(call?.status||"").toLowerCase();
  if(status==="ringing")return direction==="outbound"?"Calling":"Incoming call";
  if(status==="answered")return "Call in progress";
  if(status==="missed")return "Missed call";
  if(direction==="inbound")return "Inbound call";
  if(direction==="outbound")return "Outbound call";
  return "Call";
}

function CallIcon({call}){
  const direction=String(call?.direction||"").toLowerCase(),status=String(call?.status||"").toLowerCase();
  const className="h-5 w-5 stroke-white text-white";
  if(status==="missed")return <PhoneMissed className={className}/>;
  if(direction==="inbound")return <PhoneIncoming className={className}/>;
  if(direction==="outbound")return <PhoneCall className={className}/>;
  return <Phone className={className}/>;
}

function clock(seconds=0){const value=Math.max(0,Math.floor(Number(seconds)||0));return `${Math.floor(value/60)}:${String(value%60).padStart(2,"0")}`;}
function RecordingPlayer({src,durationSeconds=0}){
  const audioRef=useRef(null);
  const [playing,setPlaying]=useState(false),[current,setCurrent]=useState(0),[duration,setDuration]=useState(Number(durationSeconds)||0),[muted,setMuted]=useState(false),[rate,setRate]=useState(1),[menuOpen,setMenuOpen]=useState(false);
  const menuRef=useDismissibleLayer(menuOpen,()=>setMenuOpen(false));
  const progress=duration>0?Math.min(1,current/duration):0;
  const toggle=async()=>{const audio=audioRef.current;if(!audio)return;if(audio.paused){await audio.play();}else audio.pause();};
  const toggleMuted=()=>{const audio=audioRef.current;if(!audio)return;audio.muted=!audio.muted;setMuted(audio.muted);};
  const cycleRate=()=>{const next=rate===1?1.5:rate===1.5?2:1;const audio=audioRef.current;if(audio)audio.playbackRate=next;setRate(next);};
  const restart=()=>{const audio=audioRef.current;if(!audio)return;audio.currentTime=0;setCurrent(0);setMenuOpen(false);};
  return <div className="mt-3 flex items-center gap-3 rounded-xl bg-blue-100/60 px-4 py-3">
    <audio ref={audioRef} src={src} preload="metadata" onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)} onEnded={()=>setPlaying(false)} onTimeUpdate={(event)=>setCurrent(event.currentTarget.currentTime||0)} onLoadedMetadata={(event)=>setDuration(event.currentTarget.duration||Number(durationSeconds)||0)}/>
    <button type="button" onClick={toggle} aria-label={playing?"Pause recording":"Play recording"} className="grid h-7 w-7 shrink-0 place-items-center text-slate-950 hover:text-blue-700">{playing?<Pause className="h-5 w-5 fill-current"/>:<Play className="ml-0.5 h-5 w-5 fill-current"/>}</button>
    <button type="button" aria-label="Seek recording" className="relative h-7 min-w-20 flex-1" onClick={(event)=>{const box=event.currentTarget.getBoundingClientRect();const ratio=Math.max(0,Math.min(1,(event.clientX-box.left)/box.width));if(audioRef.current)audioRef.current.currentTime=ratio*duration;}}><i className="absolute left-0 right-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-slate-300"/><i className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border border-slate-300 bg-white shadow-sm" style={{left:`${progress*100}%`}}/></button>
    <span className="shrink-0 text-sm tabular-nums text-slate-600">{clock(current||duration)}</span>
    <button type="button" onClick={toggleMuted} aria-label={muted?"Unmute recording":"Mute recording"} aria-pressed={muted} className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-slate-600 hover:bg-white/60 hover:text-blue-700">{muted?<VolumeX className="h-5 w-5"/>:<Volume2 className="h-5 w-5"/>}</button>
    <button type="button" onClick={cycleRate} aria-label={`Playback speed ${rate}x`} className="h-7 shrink-0 rounded-md px-1.5 text-sm font-medium text-slate-600 hover:bg-white/60 hover:text-blue-700">{rate}x</button>
    <span ref={menuRef} className="relative shrink-0">
      <button type="button" onClick={()=>setMenuOpen((open)=>!open)} aria-label="Recording actions" aria-expanded={menuOpen} className="grid h-7 w-7 place-items-center rounded-md text-slate-500 hover:bg-white/60 hover:text-blue-700"><MoreHorizontal className="h-5 w-5"/></button>
      {<AnimatePresence>{menuOpen?<AnimatedMenu role="menu" aria-label="Recording actions menu" className="absolute right-0 top-9 z-30 w-44 rounded-xl border border-slate-100 bg-white p-1.5 text-slate-700 shadow-xl">
        <button type="button" role="menuitem" onClick={restart} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium hover:bg-slate-50"><RotateCcw className="h-3.5 w-3.5"/>Restart recording</button>
        <a role="menuitem" href={src} download className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium hover:bg-slate-50"><Download className="h-3.5 w-3.5"/>Download recording</a>
      </AnimatedMenu>:null}</AnimatePresence>}
    </span>
  </div>;
}

function QuietStatus({kind="processing",children}){
  const Icon=kind==="failed"?AlertCircle:LoaderCircle;
  return <p className="mt-3 flex items-center gap-2 text-sm text-slate-400"><Icon className="h-4 w-4"/><span>{children}</span></p>;
}

function CallWorkflow({ call, canWrite, teamMembers = [], onChanged = null }) {
  const [busy, setBusy] = useState(false);
  const [comment, setComment] = useState("");
  const [taskTitle, setTaskTitle] = useState("");
  const [taskOwner, setTaskOwner] = useState(call?.assignedToUserId || "");
  const [taskDueAt, setTaskDueAt] = useState("");
  const comments = Array.isArray(call?.comments) ? call.comments : [];
  const tasks = Array.isArray(call?.tasks) ? call.tasks : [];
  async function request(url, body) {
    setBusy(true);
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Unable to update call.");
      await onChanged?.();
      return true;
    } finally { setBusy(false); }
  }
  async function updateCall(patch) {
    setBusy(true);
    try {
      const response = await fetch(`/api/dashboard/communications/calls/${call.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "Unable to update call.");
      await onChanged?.();
    } finally { setBusy(false); }
  }
  return <ConnectionDisclosure className="mt-3 rounded-xl border border-slate-100 bg-white px-3" title={`Follow-up${tasks.filter(item => item.status === "open").length ? ` · ${tasks.filter(item => item.status === "open").length}` : ""}`}> 
    <div className="space-y-3 border-t border-slate-100 p-3">
      <div className="grid gap-2 sm:grid-cols-4">
        <label className="space-y-1 text-xs text-slate-500">Owner<SiteSelect disabled={!canWrite || busy} value={call.assignedToUserId || ""} onChange={(event) => updateCall({ assignedToUserId: event.target.value || null })} className="mt-1 h-8 w-full rounded-lg border border-slate-100 bg-white px-2 text-sm text-slate-800"><option value="">Unassigned</option>{teamMembers.map((member) => <option key={member.id} value={member.id}>{member.name || member.email}</option>)}</SiteSelect></label>
        <label className="space-y-1 text-xs text-slate-500">Callback<SiteSelect disabled={!canWrite || busy} value={call.callbackStatus || "none"} onChange={(event) => updateCall({ callbackStatus: event.target.value })} className="mt-1 h-8 w-full rounded-lg border border-slate-100 bg-white px-2 text-sm text-slate-800"><option value="none">None</option><option value="needed">Needed</option><option value="scheduled">Scheduled</option><option value="resolved">Resolved</option></SiteSelect></label>
        <label className="space-y-1 text-xs text-slate-500">Team<SiteSelect disabled={!canWrite || busy} value={call.assignedTeamKey || ""} onChange={(event) => updateCall({ assignedTeamKey: event.target.value })} className="mt-1 h-8 w-full rounded-lg border border-slate-100 bg-white px-2 text-sm text-slate-800"><option value="">No team</option><option value="main-office">Main office</option><option value="production">Production</option><option value="sales">Sales</option><option value="commercial">Commercial</option><option value="manager-on-duty">Manager on duty</option></SiteSelect></label>
        <label className="space-y-1 text-xs text-slate-500">Callback due<DateInput disabled={!canWrite || busy} type="datetime-local" value={call.callbackDueAt ? new Date(call.callbackDueAt).toISOString().slice(0, 16) : ""} onChange={(event) => updateCall({ callbackDueAt: event.target.value ? new Date(event.target.value).toISOString() : null, callbackStatus: event.target.value ? "scheduled" : call.callbackStatus })} className="mt-1 h-8 w-full rounded-lg border border-slate-100 bg-white px-2 text-sm text-slate-800" /></label>
      </div>
      {tasks.length ? <ul className="space-y-1">{tasks.map((task) => <li key={task.id} className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={!canWrite || busy} checked={task.status === "completed"} onChange={() => request(`/api/dashboard/communications/calls/${call.id}/workflow`, { action: "update_task", taskId: task.id, status: task.status === "completed" ? "open" : "completed" })} /><span className={task.status === "completed" ? "text-slate-400 line-through" : "text-slate-700"}>{task.title}</span>{task.dueAt ? <span className="text-xs text-slate-400">{formatDateTime(task.dueAt)}</span> : null}<span className="ml-auto text-xs text-slate-400">{task.ownerName}</span></li>)}</ul> : null}
      {canWrite ? <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_9rem_11rem_auto]"><input value={taskTitle} onChange={(event) => setTaskTitle(event.target.value)} placeholder="Add follow-up" className="h-8 min-w-0 rounded-lg border border-slate-100 px-2 text-sm" /><SiteSelect value={taskOwner} onChange={(event) => setTaskOwner(event.target.value)} className="h-8 rounded-lg border border-slate-100 px-2 text-xs"><option value="">Owner</option>{teamMembers.map((member) => <option key={member.id} value={member.id}>{member.name || member.email}</option>)}</SiteSelect><DateInput aria-label="Follow-up due date" type="datetime-local" value={taskDueAt} onChange={(event) => setTaskDueAt(event.target.value)} className="h-8 rounded-lg border border-slate-100 px-2 text-xs" /><button type="button" disabled={!taskTitle.trim() || busy} onClick={async () => { if (await request(`/api/dashboard/communications/calls/${call.id}/workflow`, { action: "create_task", title: taskTitle, ownerUserId: taskOwner || null, dueAt: taskDueAt ? new Date(taskDueAt).toISOString() : null })) { setTaskTitle(""); setTaskDueAt(""); } }} className="rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white disabled:opacity-40">Add</button></div> : null}
      {comments.length ? <div className="space-y-2">{comments.map((item) => <p key={item.id} className="text-sm text-slate-700"><span className="font-semibold">{item.authorName}</span> {item.body}</p>)}</div> : null}
      {canWrite ? <div className="flex gap-2"><input value={comment} onChange={(event) => setComment(event.target.value)} placeholder="Internal note · use @name to mention" className="h-8 min-w-0 flex-1 rounded-lg border border-slate-100 px-2 text-sm" /><button type="button" disabled={!comment.trim() || busy} onClick={async () => { const lower = comment.toLowerCase(); const mentionedUserIds = teamMembers.filter((member) => lower.includes(`@${String(member.name || "").toLowerCase()}`)).map((member) => String(member.id)); if (await request(`/api/dashboard/communications/calls/${call.id}/workflow`, { action: "comment", body: comment, mentionedUserIds })) setComment(""); }} className="rounded-lg border border-slate-300 px-3 text-xs font-semibold disabled:opacity-40">Post</button></div> : null}
    </div>
  </ConnectionDisclosure>;
}

export function CallCard({call,canWrite=false,teamMembers=[],onViewTranscript=null,onRegenerateSummary=null,onChanged=null}){
  const isQuo=String(call?.externalCallId||"").startsWith("quo:");
  const recordingStatus=isQuo?(call?.recordingUrl?"ready":"pending"):inferRecordingStatus(call),hasRecording=(recordingStatus==="ready"&&Boolean(call?.recordingUrl)) || (isQuo && Number(call?.durationSeconds)>0 && !["ringing","answered"].includes(call?.status));
  const quoStaffName=teamMembers.find(member=>String(member.id)===String(call?.initiatedByUserId))?.name || call?.handlerName || "Team";
  const protectedRecordingUrl=call?.id?`/api/dashboard/communications/calls/${encodeURIComponent(call.id)}/recording`:"";
  const hasSummary=Boolean(call?.summaryText||call?.transcriptText||(Array.isArray(call?.nextStepsJson)&&call.nextStepsJson.length));
  return <article className="py-5 first:pt-1">
    <div className="flex items-start justify-end gap-3">
      <div className="min-w-0 flex-1">
        <div className="ml-auto max-w-[620px] rounded-[24px] rounded-br-md bg-blue-100/80 p-4"><div className="flex items-center gap-3"><span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-blue-600 text-white"><CallIcon call={call}/></span><div><p className="text-base font-semibold text-blue-950">{call?.callType === "voicemail" ? "Voicemail" : callLabel(call).replace("Outbound call","Call ended").replace("Inbound call","Call ended")}</p><p className="text-sm text-blue-900/65">{isQuo?(String(call?.direction||"").toLowerCase()==="outbound"?`${quoStaffName} called`:`${quoStaffName} received the call`):(String(call?.direction||"").toLowerCase()==="outbound"?"You called":"Called you")} · {formatDuration(call?.durationSeconds||0)}</p></div></div>
        {hasRecording?<RecordingPlayer src={protectedRecordingUrl} durationSeconds={call?.durationSeconds}/>:recordingStatus==="processing"?<QuietStatus>Processing recording</QuietStatus>:recordingStatus==="failed"?<QuietStatus kind="failed">Recording unavailable</QuietStatus>:<p className="mt-2 text-xs text-blue-900/50">No recording · {formatDateTime(call?.startedAt||call?.createdAt)}</p>}</div>
        {hasRecording?<CallSummaryCard call={call} canWrite={canWrite} onViewTranscript={onViewTranscript} onRegenerate={onRegenerateSummary}/>:hasSummary||isQuo?<CallSummaryCard call={call} canWrite={canWrite} onViewTranscript={onViewTranscript} onRegenerate={onRegenerateSummary}/>:null}
        {Array.isArray(call?.tagsJson) && call.tagsJson.length ? <div className="mt-2 flex flex-wrap gap-1">{call.tagsJson.map((tag) => <span key={tag} className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">{tag}</span>)}</div> : null}
        <CallWorkflow call={call} canWrite={canWrite} teamMembers={teamMembers} onChanged={onChanged} />
      </div>
    </div>
  </article>;
}
