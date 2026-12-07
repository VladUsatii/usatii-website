"use client";
import { useChatAutoScroll } from "@/components/chat/useChatAutoScroll";
import AnimatedMenu from "@/components/ui/AnimatedMenu";
import { AnimatePresence } from "framer-motion";
import SiteSelect from "@/components/ui/Selector";


import { ArrowLeft, Check, Eye, MessageSquare, MoreHorizontal, Phone, Users } from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import { CallCard } from "@/components/dashboard/communications/CallCard";
import { MessageDraftSidebar } from "@/components/dashboard/communications/MessageDraftSidebar";
import { MessageComposer } from "@/components/dashboard/communications/MessageComposer";
import { formatDateTime, initialsForName } from "@/components/dashboard/communications/ui";
import { useDismissibleLayer } from "@/components/dashboard/useDismissibleLayer";
import { EmployeeAvatar } from "@/components/shared/EmployeeAvatar";

const MESSAGE_TIME_GAP_MS = 30 * 60 * 1000;

export function buildTimeline({ messages = [], calls = [], notes = [], newestFirst = false }) {
  const events = [];

  for (const message of messages) {
    events.push({
      type: "message",
      createdAt: message.createdAt,
      data: message,
      sortKey: `m-${message.id}`,
    });
  }

  for (const call of calls) {
    events.push({
      type: "call",
      createdAt: call.createdAt,
      data: call,
      sortKey: `c-${call.id}`,
    });
  }

  for (const note of notes) {
    events.push({
      type: "note",
      createdAt: note.createdAt,
      data: note,
      sortKey: `n-${note.id}`,
    });
  }

  return events.sort((a, b) => {
    const aMs = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const bMs = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    if (aMs !== bMs) return newestFirst ? bMs - aMs : aMs - bMs;
    return newestFirst ? b.sortKey.localeCompare(a.sortKey) : a.sortKey.localeCompare(b.sortKey);
  });
}

export function shouldShowMessageTimeSeparator(previousMessage, message) {
  if (!previousMessage) return true;
  const previousTime = new Date(previousMessage?.createdAt || 0).getTime();
  const currentTime = new Date(message?.createdAt || 0).getTime();
  if (!Number.isFinite(previousTime) || !Number.isFinite(currentTime)) return false;
  return currentTime - previousTime >= MESSAGE_TIME_GAP_MS;
}

const STAFF_BUBBLE_TONES = [
  "bg-[#0a84ff] text-white", "bg-emerald-600 text-white", "bg-violet-600 text-white",
  "bg-amber-600 text-white", "bg-rose-600 text-white", "bg-cyan-700 text-white",
];

export function staffBubbleTone(message) {
  const identity = String(message?.authorUserId || message?.authorName || "unknown");
  let hash = 0;
  for (const character of identity) hash = ((hash << 5) - hash + character.charCodeAt(0)) | 0;
  return STAFF_BUBBLE_TONES[Math.abs(hash) % STAFF_BUBBLE_TONES.length];
}

function MessageBubble({ event }) {
  const message = event.data;
  const direction = String(message?.direction || "").toLowerCase();
  const isOutbound = direction === "outbound";
  const isInternal = direction === "internal" || message?.channel === "note";
  const failed = String(message?.status || "").toLowerCase() === "failed";
  const deliveryLabel = (() => {
    const status = String(message?.status || "").toLowerCase();
    if (status === "read") {
      const seenAt = message?.updatedAt ? new Date(message.updatedAt) : null;
      return seenAt && Number.isFinite(seenAt.getTime()) ? `Seen at ${seenAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "Seen";
    }
    if (status === "delivered") return "Delivered";
    if (["sent", "queued"].includes(status)) return "Sent";
    if (status === "logged") return "Logged";
    return "";
  })();

  const bubbleTone = isInternal
    ? "bg-violet-50 border border-violet-200 text-violet-900"
    : isOutbound
      ? staffBubbleTone(message)
      : "bg-[#e9e9eb] text-slate-950";

  return (
    <div className={`w-fit max-w-[76%] ${isOutbound ? "ml-auto" : ""}`}>
      {message?.authorName && (isOutbound || message.channel === "installer_job") ? <p className="mb-1 px-1 text-right text-[11px] font-semibold text-slate-500">{message.authorName}</p> : null}
      <div className={`rounded-[19px] px-3.5 py-2 ${bubbleTone} ${isOutbound ? "rounded-br-md" : "rounded-bl-md"}`}>
        {message.channel === "installer_job" && message.photo?.url?.startsWith("/api/dashboard/communications/installer-chats?photo=") ? <a href={message.photo.url} target="_blank" rel="noreferrer" className="mb-2 block"><img src={message.photo.url} alt={message.photo.name || "Job photo"} loading="lazy" className="max-h-80 w-full rounded-xl object-contain"/></a> : null}
        <p className={`whitespace-pre-wrap break-words text-[15px] leading-5 ${isOutbound ? "text-white" : ""}`}>{message.body}</p>
      </div>
      {failed ? <p className="mt-1 px-1 text-right text-[11px] font-medium text-red-600">Not delivered</p> : null}
      {!failed && isOutbound && deliveryLabel ? <p className="mt-1 px-1 text-right text-[11px] text-slate-400">{deliveryLabel}</p> : null}
    </div>
  );
}

function NoteCard({ note }) {
  return (
    <article className="max-w-[90%] rounded-2xl border border-violet-200 bg-violet-50 px-3 py-2 text-sm text-violet-900">
      <p className="text-[11px] uppercase tracking-[0.08em] text-violet-700">Internal note</p>
      <p className="mt-1 whitespace-pre-wrap">{note.body}</p>
      <p className="mt-1 text-[11px] text-violet-700/80">{formatDateTime(note.createdAt)}</p>
    </article>
  );
}

export function ConversationThread({
  detail = null,
  teamMembers = [],
  canWrite = false,
  provider = null,
  inboxMode = "both",
  loading = false,
  stale = false,
  onSendMessage = null,
  onToggleThreadStatus = null,
  onAssignThread = null,
  onAssignThreadTeam = null,
  onUpdateThreadMembers = null,
  onOpenContact = null,
  onCall = null,
  onMessage = null,
  onLogCall = null,
  onRegenerateSummary = null,
  onViewTranscript = null,
  onEditingChange = null,
  onCallChanged = null,
  onApplyIdentitySuggestion = null,
  onBackToCalls = null,
  onAiPanelChange = null,
}) {
  const [aiOpenFor, setAiOpenFor] = useState(null);
  const [aiDraft, setAiDraft] = useState(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [composerDraft, setComposerDraft] = useState({});
  const aiVisible = Boolean(aiOpenFor?.id === detail?.thread?.id && inboxMode !== "calls");
  useEffect(() => { onAiPanelChange?.(aiVisible); return () => onAiPanelChange?.(false); }, [aiVisible, onAiPanelChange]);
  const messageScrollRef = useChatAutoScroll(inboxMode !== "calls");
  const thread = detail?.thread || null;
  const [menuOpen, setMenuOpen] = useState(false);
  const [accessOpen,setAccessOpen]=useState(false);
  const menuRef=useDismissibleLayer(menuOpen,()=>setMenuOpen(false));
  const accessRef=useDismissibleLayer(accessOpen,()=>setAccessOpen(false));
  const contact = detail?.contact || thread?.contact || null;

  const timeline = useMemo(
    () =>
      buildTimeline({
        messages: inboxMode === "calls" ? [] : (detail?.messages || []),
        calls: detail?.calls || [],
        notes: detail?.notes || [],
        newestFirst: inboxMode === "calls",
      }),
    [detail?.calls, detail?.messages, detail?.notes, inboxMode],
  );
  const calls = Array.isArray(detail?.calls) ? detail.calls : [];
  const latestCall = calls.length > 0 ? calls[calls.length - 1] || null : thread?.latestCall || null;

  if (!thread || !contact) {
    return (
      <section className="flex h-full min-h-[520px] items-center justify-center rounded-2xl border border-slate-100 bg-white p-4 text-center text-slate-500">
        Select a conversation to view messages and calls.
      </section>
    );
  }

  const isClosed = thread.status === "closed";
  const latestCallWasMissed = String(latestCall?.status || "").trim().toLowerCase() === "missed";

  return (
    <section className={`relative flex h-[calc(100dvh-16rem)] min-h-[320px] flex-col overflow-visible xl:h-full rounded-2xl border border-slate-100 bg-white xl:min-h-0 ${aiVisible ? "sm:pr-[350px]" : ""}`}>
      <header className="relative z-20 rounded-t-2xl border-b border-slate-100 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {onBackToCalls ? <button type="button" onClick={onBackToCalls} aria-label="Back to all calls" title="Back to all calls" className="hidden h-9 w-9 shrink-0 place-items-center rounded-xl border border-slate-100 bg-white text-slate-600 shadow-sm transition hover:bg-slate-50 hover:text-slate-950 xl:grid"><ArrowLeft className="h-4 w-4" /></button> : null}
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-200 text-sm font-semibold text-slate-700">
              {initialsForName(contact.name)}
            </div>
            <div className="min-w-0">
              <p className="truncate text-base font-semibold text-slate-900">{contact.name}</p>
              <p className="truncate text-sm text-slate-500">{contact.phone || "No phone"}</p>
            </div>
          </div>

          {thread.source !== "installer_job" ? <div className="flex flex-wrap items-center gap-2">
            <div ref={accessRef} className="relative">
              <button type="button" onClick={()=>setAccessOpen(value=>!value)} aria-label="Conversation access" aria-expanded={accessOpen} className="flex items-center rounded-full border border-slate-100 bg-white px-1.5 py-1 shadow-sm hover:border-slate-200">
                {(detail?.members||[]).slice(0,3).map((member,index)=>{const person=teamMembers.find((item)=>String(item.id)===String(member.userId))||member;return <span key={member.userId} className={`group/member relative ${index?"-ml-1.5":""}`}><EmployeeAvatar person={person} size="sm" className="h-7 w-7 border-2 border-white"/><span className="pointer-events-none absolute right-0 top-9 z-50 hidden w-max min-w-44 rounded-xl bg-[#202027] px-4 py-3 text-left shadow-xl group-hover/member:block"><b className="block text-sm font-semibold text-white">{member.name}</b><span className="mt-0.5 block text-xs font-normal text-slate-300">{member.lastViewedAt?`Last viewed ${formatDateTime(member.lastViewedAt)}`:"Has not viewed yet"}</span></span></span>;})}
                {(detail?.members||[]).length===0?<Users className="mx-1 h-4 w-4 text-slate-500"/>:null}
                {(detail?.members||[]).length>3?<span className="-ml-1 grid h-6 w-6 place-items-center rounded-full border-2 border-white bg-slate-100 text-[9px] font-bold text-slate-600">+{detail.members.length-3}</span>:null}
              </button>
              {<AnimatePresence>{accessOpen?<AnimatedMenu className="absolute right-0 top-10 z-40 w-72 rounded-xl border border-slate-100 bg-white p-2 shadow-2xl"><div className="border-b border-slate-100 px-2 pb-2"><p className="text-xs font-semibold text-slate-900">Conversation access</p><p className="text-[10px] text-slate-400">Choose who can view and write this chat.</p></div><div className="max-h-72 overflow-y-auto py-1">{teamMembers.map(member=>{const existing=(detail?.members||[]).find(item=>String(item.userId)===String(member.id));return <div key={member.id} className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-slate-50"><EmployeeAvatar person={member} size="sm" className="h-7 w-7"/><span className="min-w-0 flex-1 truncate text-xs font-medium">{member.name||member.email}</span><button type="button" disabled={!canWrite} title={existing?"Remove access":"Add read access"} onClick={()=>{const current=detail?.members||[];const next=existing?current.filter(item=>String(item.userId)!==String(member.id)):[...current,{userId:String(member.id),canRead:true,canWrite:true}];onUpdateThreadMembers?.(next);}} className={`grid h-7 w-7 place-items-center rounded-md border ${existing?"border-emerald-200 bg-emerald-50 text-emerald-600":"border-slate-100 text-slate-300"}`}>{existing?<Check className="h-3.5 w-3.5"/>:<Eye className="h-3.5 w-3.5"/>}</button>{existing?<button type="button" disabled={!canWrite} title={existing.canWrite?"Can write":"Read only"} onClick={()=>onUpdateThreadMembers?.((detail?.members||[]).map(item=>String(item.userId)===String(member.id)?{...item,canWrite:!item.canWrite}:item))} className={`rounded-md px-2 py-1 text-[9px] font-semibold ${existing.canWrite?"bg-blue-50 text-blue-600":"bg-slate-100 text-slate-500"}`}>{existing.canWrite?"Write":"Read"}</button>:null}</div>})}</div></AnimatedMenu>:null}</AnimatePresence>}
            </div>
            <SiteSelect aria-label="Assign conversation" disabled={!canWrite} value={thread.assignedToUserId || ""} onChange={(event) => onAssignThread?.(event.target.value || null)} className="h-8 max-w-36 rounded-lg border border-slate-100 bg-white px-2 text-xs text-slate-700"><option value="">Unassigned</option>{teamMembers.map((member) => <option key={member.id} value={member.id}>{member.name || member.email}</option>)}</SiteSelect>
            <SiteSelect aria-label="Assign conversation team" disabled={!canWrite} value={thread.assignedTeamKey || ""} onChange={(event) => onAssignThreadTeam?.(event.target.value || null)} className="h-8 max-w-32 rounded-lg border border-slate-100 bg-white px-2 text-xs text-slate-700"><option value="">No team</option><option value="main-office">Main office</option><option value="production">Production</option><option value="sales">Sales</option><option value="commercial">Commercial</option><option value="manager-on-duty">Manager on duty</option></SiteSelect>
            <button
              type="button"
              onClick={() => onCall?.(contact)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-900 hover:border-slate-200"
            >
              <Phone className="h-3.5 w-3.5" />
              Call
            </button>
            <button
              type="button"
              onClick={() => onMessage?.(contact)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-900 hover:border-slate-200"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Message
            </button>
            <div ref={menuRef} className="relative">
              <button type="button" onClick={() => setMenuOpen((value) => !value)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" title="More actions" aria-expanded={menuOpen}><MoreHorizontal className="h-4 w-4" /></button>
              {<AnimatePresence>{menuOpen ? <AnimatedMenu className="absolute right-0 top-9 z-30 w-44 overflow-hidden rounded-xl border border-slate-100 bg-white py-1 text-sm shadow-xl">
                <button type="button" onClick={() => { onOpenContact?.(contact); setMenuOpen(false); }} className="w-full px-3 py-2 text-left text-slate-700 hover:bg-slate-50">Open contact</button>
                <button type="button" onClick={() => { onLogCall?.(contact, thread); setMenuOpen(false); }} className="w-full px-3 py-2 text-left text-slate-700 hover:bg-slate-50">Log call</button>
                <button type="button" disabled={!canWrite} onClick={() => { onToggleThreadStatus?.(isClosed ? "open" : "closed"); setMenuOpen(false); }} className="w-full px-3 py-2 text-left text-slate-700 hover:bg-slate-50 disabled:opacity-50">{isClosed ? "Reopen conversation" : "Mark conversation done"}</button>
              </AnimatedMenu> : null}</AnimatePresence>}
            </div>
          </div> : null}
        </div>
        {latestCallWasMissed ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2">
            <div>
              <p className="text-sm font-semibold text-rose-900">Missed call</p>
              <p className="text-xs text-rose-700">
                {contact.name} called on {formatDateTime(latestCall?.createdAt || latestCall?.startedAt)}.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onCall?.(contact)}
              className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
            >
              <Phone className="h-3.5 w-3.5" />
              Call back
            </button>
          </div>
        ) : null}
        {stale ? <p className="mt-2 text-xs text-amber-700">Data may be stale. Retrying updates…</p> : null}
      </header>

      <div ref={messageScrollRef} className="relative z-0 min-h-0 flex-1 space-y-2 overflow-y-auto rounded-b-2xl bg-white px-5 py-5">
        {(detail?.identitySuggestions || []).length > 0 ? (
          <section className="mb-4 space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-3">
            <div>
              <p className="text-sm font-semibold text-amber-950">Customer details found in this conversation</p>
              <p className="text-xs text-amber-800">Review each detail before adding it to the canonical customer identity.</p>
            </div>
            {(detail.identitySuggestions || []).map((suggestion) => (
              <div key={suggestion.id} className="flex items-center justify-between gap-3 rounded-xl bg-white px-3 py-2 shadow-sm">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-700">{suggestion.field}</p>
                  <p className="truncate text-sm font-medium text-slate-950">{suggestion.value}</p>
                </div>
                <button type="button" disabled={!canWrite} onClick={() => onApplyIdentitySuggestion?.(suggestion)} className="shrink-0 rounded-lg bg-amber-500 px-2.5 py-1.5 text-xs font-semibold text-amber-950 hover:bg-amber-400 disabled:opacity-50">Add to customer</button>
              </div>
            ))}
          </section>
        ) : null}
        {loading && timeline.length === 0 ? <p className="text-sm text-slate-500">Loading conversation…</p> : null}

        {timeline.length === 0 ? (
          <p className="text-center text-sm text-slate-500">{inboxMode === "chats" ? "No text messages yet." : "No calls yet."}</p>
        ) : (
          timeline.map((event, index) => {
            if (event.type === "message") {
              const previousMessageEvent = timeline.slice(0, index).findLast((item) => item.type === "message");
              const showTime = shouldShowMessageTimeSeparator(previousMessageEvent?.data, event.data);
              return (
                <Fragment key={event.sortKey}>
                  {showTime ? (
                    <p className="py-1 text-center text-[11px] font-medium text-slate-400">
                      {formatDateTime(event.createdAt)}
                    </p>
                  ) : null}
                  <MessageBubble event={event} />
                </Fragment>
              );
            }
            if (event.type === "note") {
              return <NoteCard key={event.sortKey} note={event.data} />;
            }
            return (
              <CallCard
                key={event.sortKey}
                call={event.data}
                canWrite={canWrite}
                teamMembers={teamMembers}
                onViewTranscript={onViewTranscript}
                onRegenerateSummary={onRegenerateSummary}
                onChanged={onCallChanged}
              />
            );
          })
        )}
      </div>

      {inboxMode !== "calls" ? <div className="border-t border-slate-100">
        <MessageComposer
          threadKey={thread.id}
          aiEnabled={thread.source !== "installer_job"}
          aiBusy={aiBusy && aiOpenFor?.id === thread.id}
          aiDraft={aiDraft}
          onDraftChange={text => setComposerDraft(current => ({ ...current, [thread.id]: text }))}
          onOpenAi={draft => setAiOpenFor({ id: thread.id, draft })}
          canWrite={canWrite}
          provider={provider}
          isSmsInbox={inboxMode === "chats"}
          disabled={isClosed}
          onSend={onSendMessage}
          onEditingChange={onEditingChange}
        />
      </div> : null}
      <AnimatePresence>{aiOpenFor?.id === thread.id && inboxMode !== "calls" ? <MessageDraftSidebar key={thread.id} threadId={thread.id} name={contact.name} draft={composerDraft[thread.id] ?? aiOpenFor.draft} onDraft={text => { setAiDraft({ threadKey: thread.id, text }); setComposerDraft(current => ({ ...current, [thread.id]: text })); }} onBusy={setAiBusy} onClose={() => setAiOpenFor(null)}/> : null}</AnimatePresence>
    </section>
  );
}
