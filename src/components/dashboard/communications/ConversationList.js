"use client";
import SiteSelect from "@/components/ui/Selector";


import { ArrowDownLeft, ArrowUpRight, ChevronDown, Filter, Link2, MessageCircle, PhoneCall, PhoneMissed, Play, Plus } from "lucide-react";
import { formatDuration, formatTime, initialsForName } from "@/components/dashboard/communications/ui";
import { hasAnsweredCallEnded, inferRecordingStatus } from "@/lib/communications/call-state";
import { EmployeeAvatar } from "@/components/shared/EmployeeAvatar";

function latestCallBadge(thread) {
  const call = thread?.latestCall || null;
  if (!call) return null;

  const status = String(call.status || "").trim().toLowerCase();
  const recordingStatus = inferRecordingStatus(call);

  if (recordingStatus === "processing") {
    return {
      label: "Recording processing",
      className: "border-violet-200 bg-violet-50 text-violet-700",
    };
  }

  if (status === "ringing") {
    return {
      label: "Ringing",
      className: "border-amber-200 bg-amber-50 text-amber-700",
    };
  }

  if (status === "answered" && !call.endedAt) {
    return {
      label: "On call",
      className: "border-blue-200 bg-blue-50 text-blue-700",
    };
  }

  if (status === "missed") {
    return {
      label: "Missed",
      className: "border-rose-200 bg-rose-50 text-rose-700",
    };
  }

  if (recordingStatus === "failed") {
    return {
      label: "Recording failed",
      className: "border-rose-200 bg-rose-50 text-rose-700",
    };
  }

  if (hasAnsweredCallEnded(call)) {
    return {
      label: "Answered",
      className: "border-emerald-200 bg-emerald-50 text-emerald-700",
    };
  }

  return null;
}

function ThreadRow({ thread, active = false, onSelect = null, tab="chats", teamMembers=[] }) {
  const unread = Number(thread?.unreadCount || 0);
  const preview = thread?.lastPreview || "No activity yet";
  const badge = latestCallBadge(thread);

  const call=thread?.latestCall,status=String(call?.status||"").toLowerCase(),direction=String(call?.direction||"").toLowerCase(),missed=status==="missed",voicemail=call?.callType==="voicemail",handlerName=String(call?.handlerName||"").trim(),handler=teamMembers.find((member)=>String(member.id)===String(call?.initiatedByUserId))||teamMembers.find((member)=>String(member.name).toLowerCase()===handlerName.toLowerCase());
  if(tab==="calls"&&call){const handlerLabel=direction==="outbound"?`${handlerName||"You"} called`:missed?(handlerName?`${handlerName} didn’t answer`:"You didn’t answer"):`${handlerName||"Team"} answered`;return <button type="button" onClick={()=>onSelect?.(thread)} className={`grid w-full grid-cols-[minmax(150px,1.3fr)_minmax(110px,1fr)_minmax(150px,1.6fr)_36px_64px_76px] items-center gap-3 rounded-xl px-4 py-3 text-left text-sm transition hover:bg-slate-50 ${active?"bg-slate-100":"bg-white"}`}><span className="flex min-w-0 items-center gap-3"><span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-blue-500 text-xs font-semibold text-white">{initialsForName(thread?.contact?.name)}</span><b className="truncate font-semibold text-slate-900">{thread?.contact?.name||"Unknown"}</b></span><span className={`flex items-center gap-2 ${missed||voicemail?"text-red-500":"text-slate-600"}`}>{voicemail?<PhoneCall className="h-4 w-4"/>:missed?<PhoneMissed className="h-4 w-4"/>:direction==="outbound"?<ArrowUpRight className="h-4 w-4"/>:<ArrowDownLeft className="h-4 w-4"/>}{voicemail?"Voicemail":missed?"Missed call":"Call ended"}</span><span className="flex min-w-0 items-center gap-2 text-slate-600">{handlerName?<EmployeeAvatar person={handler||{name:handlerName}} size="sm" className="h-7 w-7"/>:null}<span className="truncate">{handlerLabel}</span></span><span className="grid h-7 w-7 place-items-center rounded-full bg-slate-100 text-slate-500">{call?.recordingUrl?<Play className="h-3 w-3 fill-current"/>:null}</span><span className="tabular-nums text-slate-600">{missed||voicemail?"–":formatDuration(call?.durationSeconds||0)}</span><span className="text-right text-slate-500">{formatTime(thread?.lastActivityAt)}</span></button>;}
  return (
    <button
      type="button"
      onClick={() => onSelect?.(thread)}
      className={`w-full border-b border-slate-200 px-3 py-3 text-left transition hover:bg-slate-50 ${active ? "bg-slate-50" : "bg-white"}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-200 text-sm font-semibold text-slate-700">
            {initialsForName(thread?.contact?.name)}
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-900">{thread?.contact?.name || "Unknown"}</p>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
              <p className="truncate text-xs text-slate-600">{preview}</p>
              {badge ? (
                <span className={`inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${badge.className}`}>
                  {badge.label}
                </span>
              ) : null}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-xs text-slate-500">{formatTime(thread?.lastActivityAt)}</span>
          {unread > 0 ? <span className="inline-flex h-2.5 w-2.5 rounded-full bg-amber-400" /> : null}
        </div>
      </div>
    </button>
  );
}

export function ConversationList({
  threads = [],
  activeThreadId = "",
  loading = false,
  stale = false,
  tab = "chats",
  quickFilter = "open",
  onSelectThread = null,
  onTabChange = null,
  onQuickFilterChange = null,
  direction = "",
  onDirectionChange = null,
  handledByTeam = "",
  onHandledByTeamChange = null,
  communicationTeams = [],
  teamMembers = [],
  dateRange = "",
  onDateRangeChange = null,
  inboxMode = "both",
  onNewText = null,
}) {
  const options = tab === "calls"
    ? ["open", "missed", "voicemail", "unresponded"]
    : ["open", "unread", "unresponded"];
  return (
    <section className="flex h-full min-h-[520px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white xl:min-h-0">
      <header className="space-y-3 border-b border-slate-200 px-3 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex gap-1 text-sm font-semibold">
            {inboxMode!=="calls" ?
            <button
              type="button"
              onClick={() => onTabChange?.("chats")}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 ${tab === "chats" ? "text-slate-950" : "text-slate-400 hover:bg-slate-50"}`}
            >
              <MessageCircle className="h-3.5 w-3.5" />Chats
            </button>:null}
            {inboxMode!=="chats" ?
            <button
              type="button"
              onClick={() => onTabChange?.("calls")}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 ${tab === "calls" ? "text-slate-950" : "text-slate-400 hover:bg-slate-50"}`}
            >
              <PhoneCall className="h-3.5 w-3.5" />Calls
            </button>:null}
          </div>
          <div className="flex items-center gap-1.5">
            {inboxMode === "chats" && onNewText ? <button type="button" onClick={onNewText} className="grid h-8 w-8 place-items-center rounded-lg bg-slate-900 text-white hover:bg-slate-700" aria-label="New text message"><Plus className="h-4 w-4" /></button> : null}
          </div>
        </div>
        <div className="flex gap-1.5 overflow-x-auto pb-0.5 text-xs [scrollbar-width:none]">
          {options.map((option) => (
            <button key={option} type="button" onClick={() => onQuickFilterChange?.(option)} className={`shrink-0 rounded-full px-3 py-1.5 font-medium capitalize ${quickFilter === option ? "bg-blue-50 text-blue-700" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}>
              {option}{option === "open" ? <ChevronDown className="ml-1 inline h-3.5 w-3.5" /> : null}
            </button>
          ))}
          {tab === "calls" ? <label className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 font-medium ${direction ? "bg-blue-50 text-blue-700" : "bg-slate-100 text-slate-700"}`}><ChevronDown className="h-3.5 w-3.5" /><span>{direction === "inbound" ? "Incoming" : direction === "outbound" ? "Outgoing" : "Direction"}</span><SiteSelect aria-label="Call direction" value={direction} onChange={(event) => onDirectionChange?.(event.target.value)} className="absolute h-px w-px opacity-0"><option value="">All directions</option><option value="inbound">Incoming</option><option value="outbound">Outgoing</option></SiteSelect></label> : null}
          {tab === "calls" ? <label className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 font-medium ${handledByTeam ? "bg-blue-50 text-blue-700" : "bg-slate-100 text-slate-700"}`}><Link2 className="h-3.5 w-3.5" /><span>{communicationTeams.find((team) => String(team.key) === handledByTeam)?.name || "Handled by team"}</span><SiteSelect aria-label="Handled by team" value={handledByTeam} onChange={(event) => onHandledByTeamChange?.(event.target.value)} className="absolute h-px w-px opacity-0"><option value="">All teams</option>{communicationTeams.map((team) => <option key={team.key} value={team.key}>{team.name}</option>)}</SiteSelect></label> : null}
          <label className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 font-medium ${dateRange ? "bg-blue-50 text-blue-700" : "bg-slate-100 text-slate-700"}`}><Filter className="h-3.5 w-3.5" /><span>{dateRange === "today" ? "Today" : dateRange === "7d" ? "Last 7 days" : dateRange === "30d" ? "Last 30 days" : "Filter"}</span><SiteSelect aria-label="Date range" value={dateRange} onChange={(event) => onDateRangeChange?.(event.target.value)} className="absolute h-px w-px opacity-0"><option value="">Any time</option><option value="today">Today</option><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option></SiteSelect></label>
        </div>
        {stale ? <p className="text-xs text-amber-700">Updates paused due to connection errors.</p> : null}
      </header>

      <div className="flex-1 overflow-y-auto">
        {loading && threads.length === 0 ? (
          <p className="px-3 py-4 text-sm text-slate-500">Loading conversations…</p>
        ) : null}

        {threads.length === 0 ? (
          <p className="px-3 py-4 text-sm text-slate-500">No conversations in this filter.</p>
        ) : (
          threads.map((thread) => (
            <ThreadRow
              key={thread.id}
              thread={thread}
              active={thread.id === activeThreadId}
              onSelect={onSelectThread}
              tab={tab}
              teamMembers={teamMembers}
            />
          ))
        )}
      </div>

      <footer className="border-t border-slate-200 px-3 py-2 text-xs text-slate-500">
        <p className="inline-flex items-center gap-1">
          {inboxMode==="chats"?<MessageCircle className="h-3.5 w-3.5"/>:<PhoneCall className="h-3.5 w-3.5" />}
          {threads.length} thread{threads.length === 1 ? "" : "s"}
        </p>
      </footer>
    </section>
  );
}
