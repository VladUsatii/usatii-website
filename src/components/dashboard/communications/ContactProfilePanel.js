"use client";
import { ConnectionDisclosure } from "../relationships/ConnectionDisclosure";
import { RelationshipPopover } from "@/components/dashboard/relationships/RelationshipPopover";
import DateInput from "@/components/ui/DateTimeSelector";

import SiteSelect from "@/components/ui/Selector";


import {
  AlertTriangle,
  AtSign,
  BadgePercent,
  BriefcaseBusiness,
  Building2,
  Check,
  ChevronRight,
  Clock3,
  LoaderCircle,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  Shield,
  UserCircle2,
  UserPlus,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { formatDateTime, initialsForName } from "@/components/dashboard/communications/ui";

function FieldRow({ label, icon: Icon, value, editable = false, type = "text", options = [], onChange = null }) {
  return (
    <div className="grid grid-cols-[minmax(86px,0.8fr)_minmax(0,1.2fr)] gap-3 border-b border-slate-100 py-2 text-xs last:border-b-0">
      <span className="inline-flex items-center gap-1 text-slate-500">
        {Icon ? <Icon className="h-3 w-3 text-slate-400" /> : null}
        {label}
      </span>
      {editable ? (type === "select" ? (
        <SiteSelect value={value || ""} onChange={(event) => onChange?.(event.target.value)} className="min-w-0 border-0 border-b border-transparent bg-transparent py-0.5 text-right text-xs text-slate-800 outline-none hover:border-slate-300 focus:border-slate-400">
          <option value="">Unassigned</option>
          {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </SiteSelect>
      ) : (
        <DateInput type={type} value={value || ""} onChange={(event) => onChange?.(event.target.value)} placeholder="—" className="min-w-0 border-0 border-b border-transparent bg-transparent py-0.5 text-right text-xs text-slate-800 outline-none placeholder:text-slate-400 hover:border-slate-300 focus:border-slate-400" />
      )) : <span className="truncate text-right text-slate-800">{value || "-"}</span>}
    </div>
  );
}

function TimelineItem({ item }) {
  if (!item) return null;

  if (item.kind === "call") {
    const call = item.detail;
    return (
      <article className="border-b border-slate-100 py-2 last:border-b-0">
        <p className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-500">Call · {call?.status || "logged"}</p>
        <p className="mt-1 text-sm text-slate-800">{call?.summaryText || call?.transcriptText || "Call activity recorded."}</p>
        <p className="mt-1 text-[11px] text-slate-500">{formatDateTime(item.createdAt)}</p>
      </article>
    );
  }

  if (item.kind === "note") {
    return (
      <article className="border-b border-slate-100 py-2 last:border-b-0">
        <p className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-500">Internal note</p>
        <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{item.detail?.body || item.summary}</p>
        <p className="mt-1 text-[11px] text-slate-500">{formatDateTime(item.createdAt)}</p>
      </article>
    );
  }

  if (item.kind === "activity") {
    const activity = item.detail;
    return (
      <article className="border-b border-slate-100 py-2 last:border-b-0">
        <p className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-500">Activity</p>
        <p className="mt-1 text-sm text-slate-800">
          {(activity?.actorName || "System")} · {String(activity?.type || item.summary || "").replaceAll("_", " ")}
        </p>
        <p className="mt-1 text-[11px] text-slate-500">{formatDateTime(item.createdAt)}</p>
      </article>
    );
  }

  return (
    <article className="border-b border-slate-100 py-2 last:border-b-0">
      <p className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-500">Message</p>
      <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{item.detail?.body || item.summary}</p>
      <p className="mt-1 text-[11px] text-slate-500">{formatDateTime(item.createdAt)}</p>
    </article>
  );
}

export function ContactProfilePanel({
  contact = null,
  notes = [],
  timeline = [],
  teamMembers = [],
  accounts = [],
  customFieldDefinitions = [],
  canWrite = false,
  onAddNote = null,
  onCall = null,
  onMessage = null,
  onOpenEditor = null,
  onSaveContact = null,
  onConvertCustomer = null,
  onEditingChange = null,
}) {
  const [noteDraft, setNoteDraft] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [profileDraft, setProfileDraft] = useState(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [convertingCustomer, setConvertingCustomer] = useState(false);

  useEffect(() => {
    setProfileDraft(contact ? {
      name: contact.name || "",
      company: contact.company || "",
      role: contact.role || "",
      phone: contact.phone || contact.phoneE164 || "",
      email: contact.email || "",
      address: contact.address || "",
      relationshipOwnerUserId: contact.relationshipOwnerUserId || "",
      accountId: contact.accountId || "",
      accessScope: contact.accessScope || "everyone",
    } : null);
  }, [contact]);

  useEffect(() => {
    onEditingChange?.(Boolean(noteDraft.trim()));
  }, [noteDraft, onEditingChange]);

  const customProperties = useMemo(() => {
    const source = contact?.customPropertiesJson;
    if (!source || typeof source !== "object" || Array.isArray(source)) return [];
    const activeKeys = new Set((customFieldDefinitions || []).filter((field) => field.isActive !== false).map((field) => field.key));
    return Object.entries(source)
      .filter(([key]) => activeKeys.has(key))
      .map(([key, value]) => {
        const definition = (customFieldDefinitions || []).find((field) => field.key === key);
        return {
          key,
          label: definition?.label || key,
          value,
        };
      });
  }, [contact?.customPropertiesJson, customFieldDefinitions]);

  const ownerName = teamMembers.find((member) => member.id === contact?.relationshipOwnerUserId)?.name || contact?.relationshipOwnerName || "";
  const accountName = accounts.find((account) => account.id === contact?.accountId)?.name || contact?.account?.name || contact?.company || "";
  const profileChanged = Boolean(profileDraft && ["name", "company", "role", "phone", "email", "address", "relationshipOwnerUserId", "accountId", "accessScope"].some((key) => String(profileDraft[key] || "") !== String(contact?.[key] || (key === "phone" ? contact?.phoneE164 : "") || "")));

  if (!contact) {
    return (
      <aside className="rounded-2xl border border-slate-100 bg-white p-4 text-sm text-slate-500">
        Select a contact to view profile details.
      </aside>
    );
  }

  async function handleAddNote(event) {
    event.preventDefault();
    if (!canWrite || !noteDraft.trim() || savingNote) return;

    setSavingNote(true);
    try {
      const ok = await onAddNote?.(noteDraft.trim());
      if (ok !== false) {
        setNoteDraft("");
      }
    } finally {
      setSavingNote(false);
    }
  }

  async function handleSaveProfile() {
    if (!canWrite || !profileDraft || savingProfile || !profileDraft.name.trim()) return;
    setSavingProfile(true);
    try { await onSaveContact?.({ ...profileDraft, relationshipOwnerUserId: profileDraft.relationshipOwnerUserId || null, accountId: profileDraft.accountId || null }); }
    finally { setSavingProfile(false); }
  }

  async function handleConvertCustomer() {
    if (!canWrite || convertingCustomer) return;
    setConvertingCustomer(true);
    try { await onConvertCustomer?.(contact); }
    finally { setConvertingCustomer(false); }
  }

  return (
    <aside className="h-full overflow-y-auto rounded-2xl border border-slate-100 bg-white p-4">
      <div className="text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500 text-2xl font-semibold text-emerald-50">
          {initialsForName(contact.name)}
        </div>
        {canWrite ? <input value={profileDraft?.name || ""} onChange={(event) => setProfileDraft((current) => ({ ...current, name: event.target.value }))} className="mt-3 w-full border-0 border-b border-transparent bg-transparent text-center text-lg font-semibold text-slate-900 outline-none hover:border-slate-100 focus:border-slate-400" /> : <RelationshipPopover type="communication_contact" id={String(contact.id)}><h3 className="mt-3 text-lg font-semibold text-slate-900">{contact.name}</h3></RelationshipPopover>}
        {canWrite ? <RelationshipPopover type="communication_contact" id={String(contact.id)} /> : null}
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => onCall?.(contact)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-900 hover:border-slate-300"
          >
            <Phone className="h-3.5 w-3.5" />
            Call
          </button>
          <button
            type="button"
            onClick={() => onMessage?.(contact)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-900 hover:border-slate-300"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            Message
          </button>
          {canWrite ? (
            <button
              type="button"
              onClick={() => onOpenEditor?.(contact)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-900 hover:border-slate-300"
            >
              Edit
            </button>
          ) : null}
          {canWrite ? <button type="button" disabled={convertingCustomer} onClick={handleConvertCustomer} className="inline-flex items-center gap-1 rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-900 hover:border-slate-300 disabled:opacity-60">
            {convertingCustomer ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : contact.customerId ? <Check className="h-3.5 w-3.5" /> : <UserPlus className="h-3.5 w-3.5" />}
            {contact.customerId ? "Customer linked" : "Convert to customer"}
          </button> : null}
        </div>
      </div>

      <div className="mt-4">
        <FieldRow label="Company" icon={BriefcaseBusiness} value={profileDraft?.company} editable={canWrite} onChange={(value) => setProfileDraft((current) => ({ ...current, company: value }))} />
        <FieldRow label="Account" icon={Building2} value={profileDraft?.accountId} editable={canWrite} type="select" options={accounts.map((item) => ({ value: item.id, label: item.name }))} onChange={(value) => setProfileDraft((current) => ({ ...current, accountId: value }))} />
        <FieldRow label="Role" icon={UserCircle2} value={profileDraft?.role} editable={canWrite} onChange={(value) => setProfileDraft((current) => ({ ...current, role: value }))} />
        <FieldRow label="Phone" icon={Phone} value={profileDraft?.phone} editable={canWrite} type="tel" onChange={(value) => setProfileDraft((current) => ({ ...current, phone: value }))} />
        <FieldRow label="Email" icon={Mail} value={profileDraft?.email} editable={canWrite} type="email" onChange={(value) => setProfileDraft((current) => ({ ...current, email: value }))} />
        <FieldRow label="Address" icon={MapPin} value={profileDraft?.address} editable={canWrite} onChange={(value) => setProfileDraft((current) => ({ ...current, address: value }))} />
        <FieldRow label="Owner" icon={UserCircle2} value={profileDraft?.relationshipOwnerUserId} editable={canWrite} type="select" options={teamMembers.map((item) => ({ value: item.id, label: item.name || item.email }))} onChange={(value) => setProfileDraft((current) => ({ ...current, relationshipOwnerUserId: value }))} />
        <FieldRow label="Access" icon={Shield} value={profileDraft?.accessScope} editable={canWrite} type="select" options={[{ value: "everyone", label: "Everyone" }, { value: "private", label: "Private" }, { value: "specific_users", label: "Specific users" }]} onChange={(value) => setProfileDraft((current) => ({ ...current, accessScope: value }))} />
        <FieldRow label="Last inbound" icon={Clock3} value={formatDateTime(contact.activityStreak?.lastInboundAt)} />
        <FieldRow label="Last outbound" icon={Clock3} value={formatDateTime(contact.activityStreak?.lastOutboundAt)} />
        {canWrite && profileChanged ? <button type="button" disabled={savingProfile} onClick={handleSaveProfile} className="mt-2 w-full rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-60">{savingProfile ? "Saving…" : "Save changes"}</button> : null}
      </div>

      {(contact.callerIdentityJson?.callerName
        || contact.callerIdentityJson?.callerIdName
        || contact.callerIdentityJson?.email
        || contact.callerIdentityJson?.city
        || contact.callerIdentityJson?.state
        || contact.callerIdentityJson?.country
        || contact.callerIdentityJson?.company
        || contact.callerIdentityJson?.carrier
        || contact.callerIdentityJson?.spamLikely) ? (
          <ConnectionDisclosure title="Caller context" className="mt-5 rounded-xl bg-slate-50 px-3">
            <div className="border-t border-slate-100 px-3 pb-2">
            <FieldRow label="Caller name" icon={AtSign} value={contact.callerIdentityJson?.callerName || contact.callerIdentityJson?.callerIdName} />
            <FieldRow label="Caller email" icon={Mail} value={contact.callerIdentityJson?.email} />
            <FieldRow label="Caller company" icon={Building2} value={contact.callerIdentityJson?.company} />
            <FieldRow
              label="Caller location"
              icon={MapPin}
              value={[contact.callerIdentityJson?.city, contact.callerIdentityJson?.state, contact.callerIdentityJson?.country].filter(Boolean).join(", ")}
            />
            <FieldRow label="Carrier" icon={Phone} value={contact.callerIdentityJson?.carrier} />
            {contact.callerIdentityJson?.spamLikely ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                <span className="inline-flex items-center gap-1 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Provider flagged this caller as likely spam.
                </span>
              </div>
            ) : null}
            </div>
          </ConnectionDisclosure>
        ) : null}

      {customProperties.length > 0 ? (
        <section className="mt-6 space-y-2">
          <h4 className="text-sm font-semibold text-slate-900">Custom fields</h4>
          <div className="space-y-2">
            {customProperties.map((entry) => (
              <FieldRow
                key={`${contact.id}-${entry.key}`}
                label={entry.label}
                icon={BadgePercent}
                value={entry.value == null ? "" : String(entry.value)}
              />
            ))}
          </div>
        </section>
      ) : null}

      <button type="button" onClick={() => setTimelineOpen(true)} className="mt-5 flex w-full items-center justify-between rounded-xl bg-slate-100 px-3 py-2.5 text-left text-sm font-medium text-slate-600 hover:bg-slate-200/70">
        <span>Contact timeline <span className="ml-1 text-slate-400">{timeline.length}</span></span><ChevronRight className="h-4 w-4" />
      </button>

      {timelineOpen ? <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/30 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setTimelineOpen(false); }}>
        <section className="max-h-[82vh] w-full max-w-xl overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-2xl">
          <header className="flex items-center justify-between border-b border-slate-100 px-4 py-3"><div><h3 className="font-semibold text-slate-900">Contact timeline</h3><p className="text-xs text-slate-500">{contact.name}</p></div><button type="button" onClick={() => setTimelineOpen(false)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Close timeline"><X className="h-4 w-4" /></button></header>
          <div className="max-h-[70vh] overflow-y-auto px-4 py-2">
          {(timeline || []).length === 0 ? (
            <p className="text-xs text-slate-500">No timeline activity yet.</p>
          ) : (
            (timeline || []).map((item) => <TimelineItem key={item.id} item={item} />)
          )}
          </div>
        </section>
      </div> : null}

      <ConnectionDisclosure title={`Notes · ${notes.length}`} className="mt-4 border-t border-slate-100 pt-3" defaultOpen>
        <form onSubmit={handleAddNote} className="mt-2 space-y-2">
          <textarea
            value={noteDraft}
            onChange={(event) => setNoteDraft(event.target.value)}
            disabled={!canWrite || savingNote}
            className="min-h-20 w-full resize-y border-0 border-b border-slate-100 bg-transparent px-1 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-slate-400 disabled:opacity-70"
            placeholder="Write a note..."
          />
          <button
            type="submit"
            disabled={!canWrite || !noteDraft.trim() || savingNote}
            className="inline-flex items-center rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white disabled:bg-slate-300"
          >
            {savingNote ? "Saving…" : "Submit"}
          </button>
        </form>

        <div className="mt-3 space-y-2">
          {notes.length === 0 ? (
            <p className="text-xs text-slate-500">No notes yet.</p>
          ) : (
            notes
              .slice()
              .reverse()
              .map((note) => (
                <article key={note.id} className="border-b border-slate-100 py-2 last:border-b-0">
                  <p className="whitespace-pre-wrap text-sm text-slate-700">{note.body}</p>
                  <p className="mt-1 text-[11px] text-slate-500">{formatDateTime(note.createdAt)}</p>
                </article>
              ))
          )}
        </div>
      </ConnectionDisclosure>
    </aside>
  );
}
