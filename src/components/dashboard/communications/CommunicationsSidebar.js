"use client";
import AnimatedMenu from "@/components/ui/AnimatedMenu";
import { AnimatePresence } from "framer-motion";

import { BarChart3, BellOff, Check, Circle, Contact, MessageCircle, MessageSquare, Moon, Phone, Search, Settings2, Smile, Users, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useDismissibleLayer } from "@/components/dashboard/useDismissibleLayer";
import { EmployeeAvatar } from "@/components/shared/EmployeeAvatar";

const NAV_ITEMS = [
  { id: "threads", label: "Search", icon: Search },
  { id: "activity", label: "Activity", icon: MessageSquare },
  { id: "contacts", label: "Contacts", icon: Contact },
  { id: "analytics", label: "Analytics", icon: BarChart3 },
  { id: "settings", label: "Settings", icon: Settings2 },
];

function displayInboxNumber(inbox) {
  const raw = String(inbox?.phoneNumberE164 || inbox?.phoneNumber || "").trim();
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) {
    return `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  return raw;
}

export function CommunicationsSidebar({
  currentUser = null,
  teamMembers = [],
  communicationTeams = [],
  presenceItems = [],
  inboxes = [],
  activeView = "threads",
  selectedInboxId = "",
  onSelectView = null,
  onSelectInbox = null,
  className = "",
}) {
  const userName = currentUser?.name || currentUser?.email || "Staff";
  const currentPerson = teamMembers.find((member)=>String(member.id)===String(currentUser?.id)) || currentUser;
  const presenceByUser = new Map(presenceItems.map((item) => [String(item.userId || ""), item]));
  const statusDot = (status) => status === "available" || status === "online" || status === "on_call" ? "bg-emerald-500" : status === "away" || status === "idle" ? "bg-amber-400" : "bg-slate-300";
  const statusLabel = (status) => status === "available" || status === "online" ? "Online" : status === "away" || status === "idle" ? "Away" : status === "dnd" ? "Do not disturb" : status === "on_call" ? "On call" : "Offline";
  const currentStatus = presenceByUser.get(String(currentUser?.id || ""))?.status || "offline";
  const persistedCustomStatus = presenceByUser.get(String(currentUser?.id || ""))?.customStatusText || "";
  const [presenceOpen, setPresenceOpen] = useState(false);
  const [selectedStatus, setSelectedStatus] = useState(currentStatus);
  const [customStatus, setCustomStatus] = useState(persistedCustomStatus);
  const [customStatusDraft, setCustomStatusDraft] = useState(persistedCustomStatus);
  const [customStatusEditing, setCustomStatusEditing] = useState(false);
  const [presenceError, setPresenceError] = useState("");
  const [presenceBusy, setPresenceBusy] = useState(false);
  const [teamModal, setTeamModal] = useState("");
  const [teamSearch, setTeamSearch] = useState("");
  const selectedTeam = communicationTeams.find((team) => team.key === teamModal) || null;
  const modalMembers = teamModal === "all" ? teamMembers : (selectedTeam?.members || []);
  const presenceMenuRef = useDismissibleLayer(presenceOpen, () => setPresenceOpen(false));
  useEffect(() => setSelectedStatus(currentStatus), [currentStatus]);
  useEffect(() => { setCustomStatus(persistedCustomStatus); setCustomStatusDraft(persistedCustomStatus); }, [persistedCustomStatus]);
  async function updatePresence(status) {
    setPresenceBusy(true);
    setPresenceError("");
    try {
      const response = await fetch("/api/dashboard/communications/presence", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({ status, surface:"web_active" }) });
      const data=await response.json().catch(()=>({}));
      if (!response.ok) throw new Error(data.error||"Unable to update presence.");
      setSelectedStatus(status);
      setPresenceOpen(false);
    } catch(error) { setPresenceError(String(error?.message||"Unable to update presence.")); }
    finally { setPresenceBusy(false); }
  }
  async function saveCustomStatus(value=customStatusDraft) {
    setPresenceBusy(true);
    setPresenceError("");
    try {
      const response=await fetch("/api/dashboard/communications/presence",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({status:["available","away","dnd"].includes(selectedStatus)?selectedStatus:"available",surface:"web_active",customStatusText:value.trim()})});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.error||"Unable to save status.");
      setCustomStatus(value.trim());
      setCustomStatusDraft(value.trim());
      setCustomStatusEditing(false);
    } catch(error) { setPresenceError(String(error?.message||"Unable to save status.")); }
    finally { setPresenceBusy(false); }
  }

  return (
    <aside className={`flex h-full min-h-[520px] flex-col overflow-visible rounded-2xl border border-slate-200 bg-white p-3 xl:min-h-0 ${className}`}>
      <header ref={presenceMenuRef} className="relative border-b border-slate-200 pb-3">
        <button type="button" onClick={() => setPresenceOpen(value => !value)} aria-expanded={presenceOpen} className="flex w-full items-center gap-2 rounded-xl p-1 text-left transition hover:bg-slate-50">
          <span className="relative"><EmployeeAvatar person={currentPerson} size="md" /><i className={`absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-white ${statusDot(selectedStatus)}`}/></span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-900">{userName}</p>
            <p className="inline-flex items-center gap-1 text-xs text-slate-500">
              {statusLabel(selectedStatus)}
            </p>
          </div>
        </button>
        {<AnimatePresence>{presenceOpen ? <AnimatedMenu className="absolute left-0 top-12 z-40 w-[286px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
          <div className="flex items-center gap-3 px-5 py-4"><span className="relative"><EmployeeAvatar person={currentPerson} size="md" className="h-11 w-11" /><i className={`absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full border-2 border-white ${statusDot(selectedStatus)}`}/></span><div className="min-w-0"><p className="truncate text-base font-semibold text-slate-950">{userName}</p><p className="truncate text-sm text-slate-500">{customStatus|| (statusLabel(selectedStatus)==="Online"?"Active":statusLabel(selectedStatus))}</p></div></div>
          {customStatusEditing?<form className="mx-3 mb-3 rounded-xl border border-blue-300 bg-white p-2 shadow-sm" onSubmit={(event)=>{event.preventDefault();void saveCustomStatus();}}><label className="flex items-center gap-2"><Smile className="h-5 w-5 shrink-0 text-slate-500"/><input autoFocus maxLength={120} value={customStatusDraft} onChange={(event)=>setCustomStatusDraft(event.target.value)} placeholder="What’s your status?" className="h-8 min-w-0 flex-1 text-sm text-slate-800 outline-none"/></label><div className="mt-2 flex justify-end gap-2"><button type="button" onClick={()=>{setCustomStatusDraft(customStatus);setCustomStatusEditing(false);}} className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-500 hover:bg-slate-50">Cancel</button>{customStatus?<button type="button" disabled={presenceBusy} onClick={()=>void saveCustomStatus("")} className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50">Clear</button>:null}<button type="submit" disabled={presenceBusy} className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">{presenceBusy?"Saving…":"Save"}</button></div></form>:<button type="button" onClick={()=>setCustomStatusEditing(true)} className="mx-3 mb-3 flex w-[calc(100%-1.5rem)] items-center gap-3 rounded-xl border border-slate-200 px-4 py-3 text-left text-sm text-slate-500 shadow-sm transition hover:border-blue-200 hover:bg-blue-50/40 hover:text-slate-700"><Smile className="h-5 w-5"/><span className="min-w-0 flex-1 truncate">{customStatus||"Set your status"}</span></button>}
          {presenceError?<p role="alert" className="mx-4 mb-2 text-xs font-medium text-rose-600">{presenceError}</p>:null}
          <div className="border-t border-slate-100 p-1.5">
          {[
            ["available","Available",Circle,"text-emerald-500"],
            ["away","Set yourself as away",Moon,"text-amber-500"],
            ["dnd","Do Not Disturb",BellOff,"text-violet-600"],
          ].map(([status,label,Icon,tone]) => <button key={status} type="button" disabled={presenceBusy} onClick={() => updatePresence(status)} aria-pressed={selectedStatus===status} className={`flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left text-base text-slate-800 hover:bg-slate-50 disabled:opacity-50 ${selectedStatus===status?"bg-slate-100":""}`}><Icon className={`h-5 w-5 ${tone} ${status==="available"?"fill-current":""}`}/><span className="flex-1">{label}</span>{selectedStatus===status?<Check className="h-4 w-4 text-slate-700"/>:null}</button>)}
          </div>
        </AnimatedMenu> : null}</AnimatePresence>}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
      <nav className="mt-3 space-y-1">
        {NAV_ITEMS.map((item) => {
          const active = activeView === item.id;
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectView?.(item.id)}
              className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm ${
                active ? "bg-slate-50 text-slate-900" : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              <Icon className="h-4 w-4" />
              {item.label}
            </button>
          );
        })}
      </nav>

      <section className="mt-4 border-t border-slate-200 pt-3">
        <p className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-500">Inboxes</p>
        <div className="mt-2 space-y-1">
          {inboxes.map((inbox) => {
            const active = selectedInboxId ? selectedInboxId === inbox.id : inbox.isDefault;
            const isPhone=inbox.provider==="asterisk";
            const InboxIcon=isPhone?Phone:MessageCircle;
            const phoneNumber=displayInboxNumber(inbox);
            return (
              <button
                key={inbox.id}
                type="button"
                onClick={() => onSelectInbox?.(inbox.id)}
                className={`w-full rounded-lg border px-2 py-1.5 text-left ${
                  active
                    ? "border-slate-200 bg-slate-50 text-slate-900"
                    : "border-transparent bg-transparent text-slate-600 hover:bg-slate-50"
                }`}
              >
                <p className="flex items-center gap-2 truncate text-sm font-medium">
                  <InboxIcon className="h-3.5 w-3.5 shrink-0 text-slate-400"/><span className="truncate">{inbox.name}</span>
                </p>
                <p className="mt-0.5 truncate pl-5.5 text-xs tabular-nums text-slate-500">{phoneNumber || (isPhone?"Phone inbox":"Text inbox")}</p>
              </button>
            );
          })}
        </div>
      </section>

      <section className="mt-4 flex-1 border-t border-slate-200 pt-3">
        <div className="flex items-center justify-between"><p className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-500">Your team</p><button type="button" onClick={()=>setTeamModal("all")} className="text-[10px] font-semibold text-blue-600 hover:underline">View all</button></div>
        <div className="mt-2 grid grid-cols-2 gap-1.5">{communicationTeams.map(team=><button key={team.key} type="button" onClick={()=>setTeamModal(team.key)} className="rounded-lg border border-slate-200 px-2 py-2 text-left hover:bg-slate-50"><span className="block text-xs font-semibold">{team.name}</span><span className="text-[10px] text-slate-400">{team.members?.length||0} members</span></button>)}</div>
        <ul className="mt-2 space-y-1">
          {teamMembers.slice(0, 8).map((member) => {
            const status = presenceByUser.get(String(member.id))?.status || member.status || "offline";
            return <li key={member.id} className="flex items-center gap-2 rounded-lg px-2 py-1 text-sm text-slate-700">
              <EmployeeAvatar person={member} size="sm" className="h-6 w-6" />
              <span className="min-w-0 flex-1 truncate">{member.name}</span>
              <span className="inline-flex items-center gap-1 text-[10px] text-slate-500"><i className={`h-2 w-2 rounded-full ${statusDot(status)}`} />{statusLabel(status)}</span>
            </li>;
          })}
        </ul>
      </section>

      <footer className="space-y-1 border-t border-slate-200 pt-3">
        <a
          href="https://www.usatii.com"
          target="_blank"
          rel="noreferrer"
          className="block px-2 pt-2 text-right font-sans text-[0.98rem] font-black italic tracking-[-0.03em] text-slate-400 transition-colors hover:text-slate-700"
        >
          USATII MEDIA
        </a>
      </footer>
      </div>
      {teamModal ? <div className="fixed inset-0 z-[70] grid place-items-center bg-slate-950/35 p-4" onMouseDown={()=>setTeamModal("")}><section onMouseDown={event=>event.stopPropagation()} className="max-h-[88vh] w-full max-w-4xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"><header className="flex items-center gap-5 px-8 pb-6 pt-8"><span className="grid h-16 w-16 place-items-center rounded-xl border border-slate-200 bg-slate-50 text-3xl">{teamModal==="all"?<Users className="h-7 w-7 text-slate-500"/>:selectedTeam?.emoji}</span><div className="flex-1"><h2 className="text-2xl font-semibold text-slate-700">{teamModal==="all"?`${modalMembers.length} team members`:selectedTeam?.name||"Team"}</h2></div><button type="button" onClick={()=>setTeamModal("")} aria-label="Close members" className="rounded-lg p-2 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5"/></button></header><div className="px-8 pb-8">{teamModal!=="all"?<label className="relative block"><Search className="absolute left-5 top-3.5 h-5 w-5 text-slate-800"/><input autoFocus value={teamSearch} onChange={event=>setTeamSearch(event.target.value)} placeholder="Search name or email…" className="h-12 w-full rounded-lg border border-slate-300 pl-12 pr-4 text-base outline-none focus:border-blue-400"/></label>:null}<div className={`${teamModal!=="all"?"mt-6":""} max-h-[62vh] overflow-y-auto`}><div className={`grid ${teamModal==="all"?"grid-cols-[minmax(0,1.6fr)_minmax(110px,.6fr)_minmax(100px,.6fr)]":"grid-cols-2"} px-0 py-3 text-sm font-semibold text-slate-600`}>{teamModal==="all"?<><span/><span>Role</span><span>Status</span></>:<><span>Name</span><span>Email</span></>}</div>{modalMembers.filter(member=>`${member.name||""} ${member.email||""}`.toLowerCase().includes(teamSearch.toLowerCase())).map(member=>{const status=presenceByUser.get(String(member.id))?.status||member.status||"offline";const role=member.isOwner?"Owner":String(member.role||"").toLowerCase()==="admin"?"Admin":"Member";return <div key={member.id} className={`grid ${teamModal==="all"?"grid-cols-[minmax(0,1.6fr)_minmax(110px,.6fr)_minmax(100px,.6fr)]":"grid-cols-2"} items-center py-3 text-base`}><span className="flex min-w-0 items-center gap-4"><span className="relative"><EmployeeAvatar person={member} size="md" className="h-11 w-11"/>{teamModal!=="all"?<i className={`absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full border-2 border-white ${statusDot(status)}`}/>:null}</span><span className="min-w-0"><b className="block truncate font-medium text-slate-900">{member.name||member.email}</b>{teamModal==="all"?<span className="block truncate text-sm text-slate-400">{member.email}</span>:null}</span></span>{teamModal==="all"?<><span className="text-slate-600">{role}</span><span className="inline-flex items-center gap-2 text-sm text-slate-500"><i className={`h-2.5 w-2.5 rounded-full ${statusDot(status)}`}/>{statusLabel(status)}</span></>:<span className="truncate text-slate-600">{member.email}</span>}</div>;})}</div></div></section></div>:null}
    </aside>
  );
}
