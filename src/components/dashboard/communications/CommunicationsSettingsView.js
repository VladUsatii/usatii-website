"use client";
import SiteSelect from "@/components/ui/Selector";


import { useCallback, useEffect, useRef, useState } from "react";
import { MoreHorizontal, Search, ShieldOff, X } from "lucide-react";
import { useDismissibleLayer } from "@/components/dashboard/useDismissibleLayer";
import { EmployeeAvatar } from "@/components/shared/EmployeeAvatar";

export function BlockList({ canWrite = false }) {
  const [items,setItems]=useState([]),[loading,setLoading]=useState(true),[openId,setOpenId]=useState(""),[query,setQuery]=useState(""),[addOpen,setAddOpen]=useState(false),[phone,setPhone]=useState(""),[reason,setReason]=useState(""),[busy,setBusy]=useState(false);
  const actionMenuRef=useDismissibleLayer(Boolean(openId),()=>setOpenId(""));
  const refresh=useCallback(async()=>{setLoading(true);try{const response=await fetch("/api/dashboard/communications/blocklist",{cache:"no-store"});const data=await response.json();if(response.ok)setItems(data.items||[]);}finally{setLoading(false);}},[]);
  useEffect(()=>{void refresh();},[refresh]);
  async function unblock(item){const response=await fetch("/api/dashboard/communications/blocklist",{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({blockId:item.id})});if(response.ok)setItems(current=>current.filter(row=>row.id!==item.id));setOpenId("");}
  const visible=items.filter(item=>`${item.phoneNumber||item.phoneNumberE164||""} ${item.contactName||""} ${item.blockedByName||""}`.toLowerCase().includes(query.toLowerCase()));
  async function add(){if(!phone.trim())return;setBusy(true);try{const response=await fetch("/api/dashboard/communications/blocklist",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({phoneNumber:phone,reason})});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||"Unable to block number.");setItems(data.items||[]);setPhone("");setReason("");setAddOpen(false);}finally{setBusy(false);}}
  return <section className="overflow-visible rounded-2xl border border-slate-200 bg-white px-6 py-6"><div className="mx-auto max-w-3xl"><header className="flex items-start justify-between gap-4"><div><h3 className="text-xl font-semibold tracking-tight text-slate-950">Blocklist</h3><p className="mt-1 text-sm text-slate-500">Manage all blocked numbers in your workspace</p></div><button type="button" disabled={!canWrite} onClick={()=>setAddOpen(true)} className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-40">Block a number</button></header><label className="relative mt-5 block"><Search className="absolute left-3 top-3 h-4 w-4 text-slate-400"/><input value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search for a number" className="h-10 w-full rounded-lg border border-slate-300 pl-9 pr-3 text-sm outline-none focus:border-blue-400"/></label><div className="mt-4 overflow-x-auto"><table className="w-full min-w-[620px] text-left text-sm"><thead className="text-xs text-slate-500"><tr><th className="w-[38%] py-3 font-medium">Number</th><th className="w-[28%] py-3 font-medium">Contact</th><th className="py-3 font-medium">Blocked by</th><th className="w-10"/></tr></thead><tbody>{loading?<tr><td colSpan="4" className="py-10 text-center text-slate-400">Loading blocklist…</td></tr>:visible.length===0?<tr><td colSpan="4" className="py-10 text-center text-slate-400"><ShieldOff className="mx-auto mb-2 h-5 w-5"/>No blocked phone numbers.</td></tr>:visible.map(item=><tr key={item.id} className="border-b border-slate-100 last:border-0"><td className="py-3 font-medium tabular-nums text-slate-700">{item.phoneNumber||item.phoneNumberE164}</td><td className="py-3 text-slate-600">{item.contactName||"—"}</td><td className="py-3 text-slate-600"><span className="inline-flex items-center gap-2"><EmployeeAvatar person={{name:item.blockedByName,profilePhotoUrl:item.blockedByProfilePhotoUrl}} size="sm" className="h-6 w-6"/>{item.blockedByName}</span></td><td ref={openId===item.id?actionMenuRef:null} className="relative py-2 text-right"><button type="button" onClick={()=>setOpenId(value=>value===item.id?"":item.id)} aria-label={`Actions for ${item.contactName}`} aria-expanded={openId===item.id} className="rounded-lg p-1.5 hover:bg-slate-100"><MoreHorizontal className="h-4 w-4"/></button>{openId===item.id?<div className="absolute right-0 top-9 z-20 w-36 rounded-lg border bg-white p-1 shadow-xl"><button type="button" disabled={!canWrite} onClick={()=>unblock(item)} className="w-full rounded-md px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40">Unblock number</button></div>:null}</td></tr>)}</tbody></table></div></div>{addOpen?<div className="fixed inset-0 z-[80] grid place-items-center bg-slate-950/35 p-4" onMouseDown={()=>setAddOpen(false)}><div onMouseDown={event=>event.stopPropagation()} className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl"><header className="flex items-center justify-between"><h3 className="text-lg font-semibold">Block a number</h3><button onClick={()=>setAddOpen(false)} aria-label="Close"><X className="h-5 w-5"/></button></header><label className="mt-5 block text-xs font-medium text-slate-600">Phone number<input autoFocus value={phone} onChange={event=>setPhone(event.target.value)} placeholder="(916) 555-0123" className="mt-1.5 h-11 w-full rounded-lg border px-3 text-sm"/></label><label className="mt-3 block text-xs font-medium text-slate-600">Reason (optional)<input value={reason} onChange={event=>setReason(event.target.value)} className="mt-1.5 h-11 w-full rounded-lg border px-3 text-sm"/></label><div className="mt-5 flex justify-end gap-2"><button onClick={()=>setAddOpen(false)} className="rounded-lg border px-4 py-2 text-sm font-semibold">Cancel</button><button disabled={!phone.trim()||busy} onClick={add} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">{busy?"Blocking…":"Block number"}</button></div></div></div>:null}</section>;
}

function GreetingManager({ inboxId, canManage = false }) {
  const [greetings, setGreetings] = useState([]);
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const refresh = useCallback(async () => {
    if (!inboxId) return;
    const response = await fetch(`/api/dashboard/communications/inboxes/${inboxId}/greetings`, { cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (response.ok) setGreetings(data.greetings || []);
  }, [inboxId]);
  useEffect(() => { void refresh(); }, [refresh]);
  async function action(body) {
    setBusy(true);
    try {
      const response = await fetch(`/api/dashboard/communications/inboxes/${inboxId}/greetings`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Unable to update greeting.");
      setGreetings(data.greetings || greetings);
    } finally { setBusy(false); }
  }
  async function upload(file) {
    if (!file) return;
    setBusy(true);
    try {
      const reserve = await fetch(`/api/dashboard/communications/inboxes/${inboxId}/greetings`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "presign", fileName: file.name || "recorded-greeting.webm", contentType: file.type || "audio/webm", sizeBytes: file.size }) });
      const reserved = await reserve.json();
      if (!reserve.ok) throw new Error(reserved.error || "Unable to prepare greeting upload.");
      const put = await fetch(reserved.uploadUrl, { method: "PUT", headers: reserved.headers, body: file });
      if (!put.ok) throw new Error("Unable to upload greeting.");
      await action({ action: "complete", name: String(file.name || "Recorded greeting").replace(/\.[^.]+$/, ""), objectKey: reserved.objectKey, contentType: file.type || "audio/webm", sizeBytes: file.size });
    } finally { setBusy(false); }
  }
  async function toggleRecord() {
    if (recording) { recorderRef.current?.stop(); return; }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const recorder = new MediaRecorder(stream);
    chunksRef.current = [];
    recorder.ondataavailable = (event) => { if (event.data.size) chunksRef.current.push(event.data); };
    recorder.onstop = async () => { stream.getTracks().forEach((track) => track.stop()); setRecording(false); const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" }); await upload(new File([blob], "Recorded greeting.webm", { type: blob.type })); };
    recorderRef.current = recorder;
    recorder.start();
    setRecording(true);
  }
  return <div className="space-y-3">
    {greetings.length ? <div className="space-y-2">{greetings.map((greeting) => <div key={greeting.id} className="rounded-lg border border-slate-200 p-2"><div className="flex items-center justify-between gap-2"><span className="truncate text-sm font-medium text-slate-800">{greeting.name}{greeting.isActive ? " · Active" : ""}</span>{canManage ? <div className="flex gap-2">{!greeting.isActive ? <button type="button" disabled={busy} onClick={() => action({ action: "activate", greetingId: greeting.id })} className="text-xs font-semibold text-blue-600">Use</button> : null}<button type="button" disabled={busy} onClick={() => action({ action: "delete", greetingId: greeting.id })} className="text-xs font-semibold text-rose-600">Delete</button></div> : null}</div><audio controls preload="none" src={`/api/dashboard/communications/inboxes/${inboxId}/greetings/${greeting.id}/audio`} className="mt-2 h-8 w-full" /></div>)}</div> : <p className="text-sm text-slate-500">No greeting uploaded.</p>}
    {canManage ? <div className="flex flex-wrap gap-2"><label className="cursor-pointer rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700">Upload<input type="file" accept="audio/*" disabled={busy} onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ""; }} className="hidden" /></label><button type="button" disabled={busy} onClick={toggleRecord} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${recording ? "bg-rose-600 text-white" : "border border-slate-300 text-slate-700"}`}>{recording ? "Stop recording" : "Record"}</button></div> : null}
  </div>;
}

function CallTagManager({ canManage = false }) {
  const [tags, setTags] = useState([]);
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  useEffect(() => { fetch("/api/dashboard/communications/call-tags", { cache: "no-store" }).then((response) => response.json()).then((data) => setTags(data.tags || [])).catch(() => {}); }, []);
  async function request(method, body) { const response = await fetch("/api/dashboard/communications/call-tags", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); const data = await response.json().catch(() => ({})); if (response.ok) setTags(data.tags || []); }
  return <details className="group overflow-hidden rounded-xl border border-slate-200 bg-white"><summary className="cursor-pointer list-none px-4 py-3 text-sm font-semibold text-slate-900">Call tags <span className="float-right text-slate-400">⌄</span></summary><div className="space-y-2 border-t border-slate-200 p-3">{tags.map((tag) => <label key={tag.id} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm"><input type="checkbox" checked={tag.isActive} disabled={!canManage} onChange={(event) => request("PATCH", { id: tag.id, isActive: event.target.checked })} /><span className="font-medium text-slate-800">{tag.name}</span><span className="ml-auto truncate text-xs text-slate-500">{tag.detectionPrompt}</span></label>)}{canManage ? <div className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]"><input value={name} onChange={(event) => setName(event.target.value)} placeholder="Tag name" className="h-9 rounded-lg border border-slate-200 px-2 text-sm" /><input value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="Apply when…" className="h-9 rounded-lg border border-slate-200 px-2 text-sm" /><button type="button" disabled={!name.trim()} onClick={async () => { await request("POST", { name, detectionPrompt: prompt }); setName(""); setPrompt(""); }} className="rounded-lg bg-slate-900 px-3 text-sm font-semibold text-white disabled:opacity-40">Add</button></div> : null}</div></details>;
}

const EMPTY_ACCOUNT = {
  name: "",
  domain: "",
  website: "",
  address: "",
  notes: "",
};

const EMPTY_CUSTOM_FIELD = {
  key: "",
  label: "",
  fieldType: "text",
  optionsJson: "",
  isRequired: false,
  isActive: true,
  sortOrder: 0,
};

export function CommunicationsSettingsView({
  canManageInboxSettings = false,
  canWrite = false,
  inboxes = [],
  teamMembers = [],
  accounts = [],
  customFieldDefinitions = [],
  duplicateGroups = [],
  duplicateGroupsLoading = false,
  selectedInboxId = "",
  draftInbox = null,
  presenceItems = [],
  presenceLoading = false,
  onSelectInbox = null,
  onChangeDraft = null,
  onSaveInbox = null,
  onCreateInbox = null,
  onDeleteInbox = null,
  saving = false,
  settingsActionLoading = "",
  onCreateAccount = null,
  onCreateCustomField = null,
  onToggleCustomField = null,
  onImportContacts = null,
  onExportContacts = null,
  onMergeDuplicateGroup = null,
}) {
  const [accountDraft, setAccountDraft] = useState(EMPTY_ACCOUNT);
  const [customFieldDraft, setCustomFieldDraft] = useState(EMPTY_CUSTOM_FIELD);
  const [importFileName, setImportFileName] = useState("");
  const [newInbox, setNewInbox] = useState({ name: "", emoji: "💬", phoneNumber: "", provider: "voipms" });
  const activeInbox = draftInbox || null;
  const presenceByUserId = new Map(
    (Array.isArray(presenceItems) ? presenceItems : []).map((item) => [String(item.userId || ""), item]),
  );
  const presenceByEmail = new Map(
    (Array.isArray(presenceItems) ? presenceItems : []).map((item) => [String(item.email || "").toLowerCase(), item]),
  );
  const availabilityRows = [
    ...teamMembers.map((member) => {
      const email = String(member?.email || "").toLowerCase();
      const livePresence = presenceByUserId.get(String(member?.id || "")) || presenceByEmail.get(email) || null;
      return {
        userId: String(member?.id || ""),
        name: member?.name || member?.email || "Staff member",
        email: member?.email || "",
        extension: livePresence?.extension || "",
        status: livePresence?.status || "offline",
        sipRegisteredAt: livePresence?.sipRegisteredAt || null,
      };
    }),
    ...(Array.isArray(presenceItems) ? presenceItems : []).filter((item) => {
      const userId = String(item.userId || "");
      const email = String(item.email || "").toLowerCase();
      return !teamMembers.some((member) => String(member?.id || "") === userId || String(member?.email || "").toLowerCase() === email);
    }),
  ];

  async function handleCreateAccount(event) {
    event.preventDefault();
    const ok = await onCreateAccount?.(accountDraft);
    if (ok !== false) {
      setAccountDraft(EMPTY_ACCOUNT);
    }
  }

  async function handleCreateCustomField(event) {
    event.preventDefault();
    const ok = await onCreateCustomField?.({
      ...customFieldDraft,
      optionsJson: customFieldDraft.optionsJson,
      sortOrder: Number(customFieldDraft.sortOrder || 0),
    });
    if (ok !== false) {
      setCustomFieldDraft(EMPTY_CUSTOM_FIELD);
    }
  }

  async function handleImportFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setImportFileName(file.name || "");
    const csvText = await file.text();
    await onImportContacts?.(csvText);
    event.target.value = "";
  }

  return (
    <section className="mx-auto min-h-0 max-w-5xl space-y-3 overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-5 shadow-sm xl:h-full">
      <header className="border-b border-slate-100 pb-4">
        <p className="text-xs font-medium uppercase tracking-[0.12em] text-slate-400">Workspace</p>
        <h3 className="mt-1 text-xl font-semibold tracking-tight text-slate-950">Communications settings</h3>
        <p className="mt-1 text-sm text-slate-500">Configure phone and text inboxes, access, contacts, and team availability.</p>
      </header>

      <details open className="group overflow-hidden rounded-xl border border-slate-200 bg-white">
        <summary className="cursor-pointer list-none px-4 py-3 text-sm font-semibold text-slate-900 marker:hidden">Inbox settings <span className="float-right text-slate-400 transition group-open:rotate-180">⌄</span></summary>
        <div className="space-y-3 border-t border-slate-200 p-3">
        <label className="space-y-1 text-sm">
          <span className="text-xs uppercase tracking-[0.08em] text-slate-500">Inbox</span>
          <SiteSelect
            value={selectedInboxId || inboxes[0]?.id || ""}
            onChange={(event) => onSelectInbox?.(event.target.value)}
            className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-slate-900"
          >
            {inboxes.map((inbox) => (
              <option key={inbox.id} value={inbox.id}>
                {inbox.emoji || "👍"} {inbox.name}
              </option>
            ))}
          </SiteSelect>
        </label>

        <div className="grid gap-2 sm:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span className="text-xs uppercase tracking-[0.08em] text-slate-500">Inbox name</span>
            <input
              value={activeInbox?.name || ""}
              onChange={(event) => onChangeDraft?.({ ...activeInbox, name: event.target.value })}
              disabled={!canManageInboxSettings}
              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-slate-900 disabled:opacity-70"
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-xs uppercase tracking-[0.08em] text-slate-500">Icon</span>
            <input
              value={activeInbox?.emoji || ""}
              onChange={(event) => onChangeDraft?.({ ...activeInbox, emoji: event.target.value })}
              disabled={!canManageInboxSettings}
              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-slate-900 disabled:opacity-70"
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-xs uppercase tracking-[0.08em] text-slate-500">Messaging DID</span>
            <input
              value={activeInbox?.phoneNumber || ""}
              onChange={(event) => onChangeDraft?.({ ...activeInbox, phoneNumber: event.target.value })}
              disabled={!canManageInboxSettings}
              placeholder="+19165551234"
              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-slate-900 disabled:opacity-70"
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-xs uppercase tracking-[0.08em] text-slate-500">Provider</span>
            <SiteSelect value={activeInbox?.provider || "asterisk"} onChange={(event) => onChangeDraft?.({ ...activeInbox, provider: event.target.value })} disabled={!canManageInboxSettings} className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-slate-900 disabled:opacity-70">
              <option value="asterisk">Asterisk (voice)</option>
              <option value="voipms">VoIP.ms (text)</option>
              <option value="manual">Manual log</option>
            </SiteSelect>
          </label>
        </div>

        {activeInbox?.provider === "voipms" ? <fieldset className="rounded-xl border border-slate-200 bg-white p-3" disabled={!canManageInboxSettings}>
          <legend className="px-1 text-xs font-semibold uppercase tracking-[0.08em] text-slate-500">People who can work this text number</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {teamMembers.map((member) => { const checked=(activeInbox.assignedUserIds||[]).map(String).includes(String(member.id)); return <label key={member.id} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm"><input type="checkbox" checked={checked} onChange={(event)=>{const current=(activeInbox.assignedUserIds||[]).map(String);const next=event.target.checked?[...new Set([...current,String(member.id)])]:current.filter((id)=>id!==String(member.id));onChangeDraft?.({...activeInbox,assignedUserIds:next});}}/><span className="truncate text-slate-800">{member.name||member.email}</span></label>; })}
          </div>
          <p className="mt-2 text-xs text-slate-500">Use one person for Alicia, Ciana, and Max; select the current manager for MOD; select all five production users for Production.</p>
        </fieldset> : null}

        {activeInbox?.provider === "asterisk" ? (
          <details className="rounded-xl border border-slate-200 bg-white">
            <summary className="cursor-pointer list-none px-3 py-2 text-sm font-semibold text-slate-900">Recording and voicemail <span className="float-right text-slate-400">⌄</span></summary>
            <fieldset className="grid gap-3 border-t border-slate-200 p-3 sm:grid-cols-2" disabled={!canManageInboxSettings}>
              {[
                ["recordingEnabled", "Record calls"],
                ["transcriptionEnabled", "Transcribe and summarize"],
                ["voicemailEnabled", "Accept voicemail"],
                ["deleteTranscriptsWithRecording", "Delete transcript with recording"],
              ].map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 text-sm text-slate-800">
                  <input
                    type="checkbox"
                    checked={Boolean(activeInbox.callSettings?.[key])}
                    onChange={(event) => onChangeDraft?.({ ...activeInbox, callSettings: { ...(activeInbox.callSettings || {}), [key]: event.target.checked } })}
                  />
                  {label}
                </label>
              ))}
              <label className="space-y-1 text-sm">
                <span className="text-xs text-slate-500">Keep recordings (days)</span>
                <input type="number" min="1" max="3650" value={activeInbox.callSettings?.recordingRetentionDays || 90} onChange={(event) => onChangeDraft?.({ ...activeInbox, callSettings: { ...(activeInbox.callSettings || {}), recordingRetentionDays: Number(event.target.value || 90) } })} className="h-9 w-full rounded-lg border border-slate-200 px-2" />
              </label>
              <label className="space-y-1 text-sm">
                <span className="text-xs text-slate-500">Callback target (minutes)</span>
                <input type="number" min="1" max="10080" value={activeInbox.callSettings?.callbackSlaMinutes || 30} onChange={(event) => onChangeDraft?.({ ...activeInbox, callSettings: { ...(activeInbox.callSettings || {}), callbackSlaMinutes: Number(event.target.value || 30) } })} className="h-9 w-full rounded-lg border border-slate-200 px-2" />
              </label>
            </fieldset>
            <div className="border-t border-slate-200 p-3"><GreetingManager inboxId={activeInbox.id} canManage={canManageInboxSettings} /></div>
          </details>
        ) : null}

        <button
          type="button"
          disabled={!canManageInboxSettings || !activeInbox || saving}
          onClick={() => onSaveInbox?.(activeInbox)}
          className="inline-flex items-center rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:bg-slate-300"
        >
          {saving ? "Saving…" : "Save inbox settings"}
        </button>
        {canManageInboxSettings ? <div className="border-t border-slate-200 pt-3"><p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Create text inbox</p><div className="grid gap-2 sm:grid-cols-[3.5rem_1fr_1fr_auto]"><input aria-label="New inbox icon" value={newInbox.emoji} onChange={(event) => setNewInbox((value) => ({ ...value, emoji: event.target.value }))} className="h-9 rounded-lg border border-slate-200 bg-white px-2" /><input aria-label="New inbox name" value={newInbox.name} onChange={(event) => setNewInbox((value) => ({ ...value, name: event.target.value }))} placeholder="Alicia texts" className="h-9 min-w-0 rounded-lg border border-slate-200 bg-white px-2 text-sm" /><input aria-label="New inbox DID" value={newInbox.phoneNumber} onChange={(event) => setNewInbox((value) => ({ ...value, phoneNumber: event.target.value }))} placeholder="+19165551234" className="h-9 min-w-0 rounded-lg border border-slate-200 bg-white px-2 text-sm" /><button type="button" disabled={!newInbox.name.trim() || !newInbox.phoneNumber.trim() || saving} onClick={async () => { if (await onCreateInbox?.(newInbox)) setNewInbox({ name: "", emoji: "💬", phoneNumber: "", provider: "voipms" }); }} className="rounded-lg bg-slate-900 px-3 text-sm font-semibold text-white disabled:opacity-40">Create</button></div>
        <button type="button" disabled={!activeInbox || activeInbox.isDefault || saving} onClick={() => { if (window.confirm(`Delete ${activeInbox?.name}? Empty inboxes only can be deleted.`)) onDeleteInbox?.(activeInbox.id); }} className="mt-3 text-xs font-semibold text-rose-600 disabled:text-slate-400">Delete selected inbox</button></div> : null}
        </div>
      </details>

      <BlockList canWrite={canWrite} />

      <details className="group overflow-hidden rounded-xl border border-slate-200 bg-white">
        <summary className="cursor-pointer list-none px-4 py-3 text-sm font-semibold text-slate-900">Team availability <span className="float-right text-slate-400 group-open:rotate-180">⌄</span></summary>
        <div className="border-t border-slate-200 p-3">
          {presenceLoading ? (
            <p className="mt-2 text-sm text-slate-500">Refreshing browser-phone presence…</p>
          ) : availabilityRows.length > 0 ? (
            <div className="mt-3 space-y-2">
              {availabilityRows.map((item) => (
                <div key={item.userId} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
                  <div>
                    <p className="font-semibold text-slate-900">{item.name || item.email || "Staff member"}</p>
                    <p className="text-xs text-slate-500">
                      Ext {item.extension || "unassigned"}{item.sipRegisteredAt ? " · registered" : ""}
                    </p>
                  </div>
                  <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-semibold uppercase tracking-[0.08em] text-slate-700">
                    {String(item.status || "offline").replaceAll("_", " ")}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-sm text-slate-500">No live browser-phone presence has been reported yet.</p>
          )}
        </div>
      </details>

      <CallTagManager canManage={canManageInboxSettings} />

      <details className="group overflow-hidden rounded-xl border border-slate-200 bg-white">
        <summary className="cursor-pointer list-none px-4 py-3 text-sm font-semibold text-slate-900">Contact import and export <span className="float-right text-slate-400 group-open:rotate-180">⌄</span></summary>
        <div className="border-t border-slate-200 p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-slate-900">Contact import/export</p>
            <button
              type="button"
              onClick={() => onExportContacts?.()}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900"
            >
              Export CSV
            </button>
          </div>
          <p className="mt-1 text-sm text-slate-500">Import structured contact data and custom field values using CSV. Export uses the same shape for round-tripping.</p>
          <label className={`mt-3 flex items-center gap-2 rounded-lg border border-dashed border-slate-300 bg-white px-3 py-3 text-sm text-slate-700 ${!canWrite ? "opacity-60" : ""}`}>
            <input type="file" accept=".csv,text/csv" className="hidden" onChange={handleImportFile} disabled={!canWrite} />
            <span className="font-semibold text-slate-900">{settingsActionLoading === "import" ? "Importing…" : "Choose CSV file"}</span>
            <span className="truncate text-slate-500">{importFileName || "No file selected"}</span>
          </label>
        </div>
      </details>

      <details className="group overflow-hidden rounded-xl border border-slate-200 bg-white">
        <summary className="cursor-pointer list-none px-4 py-3 text-sm font-semibold text-slate-900">Company and account grouping <span className="float-right text-slate-400 group-open:rotate-180">⌄</span></summary>
        <div className="border-t border-slate-200 p-3">
          <form onSubmit={handleCreateAccount} className="mt-3 space-y-2">
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                required
                value={accountDraft.name}
                onChange={(event) => setAccountDraft((current) => ({ ...current, name: event.target.value }))}
                className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-900"
                placeholder="Account name"
              />
              <input
                value={accountDraft.domain}
                onChange={(event) => setAccountDraft((current) => ({ ...current, domain: event.target.value }))}
                className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-900"
                placeholder="Domain"
              />
            </div>
            <button
              type="submit"
              disabled={!canManageInboxSettings || settingsActionLoading === "account"}
              className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white disabled:bg-slate-300"
            >
              {settingsActionLoading === "account" ? "Saving…" : "Create account"}
            </button>
          </form>
          <div className="mt-3 space-y-2">
            {accounts.length === 0 ? <p className="text-sm text-slate-500">No grouped accounts yet.</p> : null}
            {accounts.slice(0, 16).map((account) => (
              <div key={account.id} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
                <p className="font-semibold text-slate-900">{account.name}</p>
                <p className="text-xs text-slate-500">{account.domain || account.website || "No domain configured"}</p>
              </div>
            ))}
          </div>
        </div>
      </details>

      <details className="group overflow-hidden rounded-xl border border-slate-200 bg-white">
        <summary className="cursor-pointer list-none px-4 py-3 text-sm font-semibold text-slate-900">Custom fields <span className="float-right text-slate-400 group-open:rotate-180">⌄</span></summary>
        <div className="border-t border-slate-200 p-3">
          <form onSubmit={handleCreateCustomField} className="mt-3 space-y-2">
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                value={customFieldDraft.label}
                onChange={(event) => setCustomFieldDraft((current) => ({ ...current, label: event.target.value }))}
                className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-900"
                placeholder="Field label"
                required
              />
              <input
                value={customFieldDraft.key}
                onChange={(event) => setCustomFieldDraft((current) => ({ ...current, key: event.target.value }))}
                className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-900"
                placeholder="field_key (optional)"
              />
              <SiteSelect
                value={customFieldDraft.fieldType}
                onChange={(event) => setCustomFieldDraft((current) => ({ ...current, fieldType: event.target.value }))}
                className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-900"
              >
                {["text", "textarea", "select", "number", "date", "email", "phone"].map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </SiteSelect>
              <input
                value={customFieldDraft.optionsJson}
                onChange={(event) => setCustomFieldDraft((current) => ({ ...current, optionsJson: event.target.value }))}
                className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-900"
                placeholder="Options (comma-separated for select)"
              />
            </div>
            <label className="inline-flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={customFieldDraft.isRequired}
                onChange={(event) => setCustomFieldDraft((current) => ({ ...current, isRequired: event.target.checked }))}
              />
              Required field
            </label>
            <div>
              <button
                type="submit"
                disabled={!canManageInboxSettings || settingsActionLoading === "custom-field"}
                className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white disabled:bg-slate-300"
              >
                {settingsActionLoading === "custom-field" ? "Saving…" : "Create custom field"}
              </button>
            </div>
          </form>
          <div className="mt-3 space-y-2">
            {customFieldDefinitions.length === 0 ? <p className="text-sm text-slate-500">No custom fields configured yet.</p> : null}
            {customFieldDefinitions.map((field) => (
              <div key={field.id} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
                <div>
                  <p className="font-semibold text-slate-900">{field.label}</p>
                  <p className="text-xs text-slate-500">
                    {field.key} · {field.fieldType}{field.isRequired ? " · required" : ""}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!canManageInboxSettings || settingsActionLoading === `custom-field-${field.id}`}
                  onClick={() => onToggleCustomField?.(field, { isActive: !field.isActive })}
                  className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 disabled:opacity-60"
                >
                  {field.isActive ? "Active" : "Inactive"}
                </button>
              </div>
            ))}
          </div>
        </div>
      </details>

      <details className="group overflow-hidden rounded-xl border border-slate-200 bg-white">
        <summary className="cursor-pointer list-none px-4 py-3 text-sm font-semibold text-slate-900">Duplicate contact resolver <span className="float-right text-slate-400 group-open:rotate-180">⌄</span></summary>
        <div className="border-t border-slate-200 p-3">
          <p className="mt-1 text-sm text-slate-500">Groups are suggested from matching email, phone, or name/company patterns. The top-ranked contact is kept as the primary record.</p>
          <div className="mt-3 space-y-2">
            {duplicateGroupsLoading ? <p className="text-sm text-slate-500">Scanning contacts for duplicates…</p> : null}
            {!duplicateGroupsLoading && duplicateGroups.length === 0 ? (
              <p className="text-sm text-slate-500">No duplicate groups found.</p>
            ) : null}
            {duplicateGroups.map((group) => (
              <div key={group.id} className="rounded-lg border border-slate-200 bg-white px-3 py-3 text-sm">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900">{group.contacts[0]?.name || "Duplicate group"}</p>
                    <p className="text-xs text-slate-500">{(group.reasons || []).join(" · ")}</p>
                  </div>
                  <button
                    type="button"
                    disabled={!canWrite || !onMergeDuplicateGroup || settingsActionLoading === `merge-${group.id}`}
                    onClick={() => onMergeDuplicateGroup?.(group)}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-900 disabled:opacity-60"
                  >
                    {settingsActionLoading === `merge-${group.id}` ? "Merging…" : "Merge into primary"}
                  </button>
                </div>
                <div className="mt-2 space-y-1">
                  {group.contacts.map((contact) => (
                    <div key={contact.id} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5">
                      <span className="truncate text-slate-800">
                        {contact.name}
                        {contact.id === group.primaryContactId ? " (primary)" : ""}
                      </span>
                      <span className="text-xs text-slate-500">
                        {contact.phone || contact.email || contact.account?.name || contact.company || "No key data"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </details>

    </section>
  );
}
