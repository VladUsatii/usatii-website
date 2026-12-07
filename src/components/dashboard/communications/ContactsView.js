"use client";

import { Download, Phone, Plus, Search } from "lucide-react";
import { formatDateTime } from "@/components/dashboard/communications/ui";

function TonePill({ tone = "slate", children }) {
  const toneClass = {
    emerald: "border-emerald-200 bg-emerald-50 text-emerald-800",
    amber: "border-amber-200 bg-amber-50 text-amber-800",
    rose: "border-rose-200 bg-rose-50 text-rose-800",
    slate: "border-slate-200 bg-slate-50 text-slate-700",
    blue: "border-blue-200 bg-blue-50 text-blue-800",
  }[tone] || "border-slate-200 bg-slate-50 text-slate-700";

  return (
    <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${toneClass}`}>
      {children}
    </span>
  );
}

function toneForHealth(score) {
  if (score >= 80) return "emerald";
  if (score >= 55) return "amber";
  return "rose";
}

export function ContactsView({
  contacts = [],
  loading = false,
  canWrite = false,
  search = "",
  onSearchChange = null,
  onCreateContact = null,
  onEditContact = null,
  onOpenThread = null,
  onCall = null,
  onMessage = null,
  onExportContacts = null,
}) {
  return (
    <section className="min-h-0 space-y-3 overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-4 xl:h-full">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2 top-2.5 h-4 w-4 text-slate-500" />
          <input
            value={search}
            onChange={(event) => onSearchChange?.(event.target.value)}
            className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-2 text-sm text-slate-900 outline-none focus:border-blue-500"
            placeholder="Search contacts"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onExportContacts?.()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-900 hover:border-slate-300"
          >
            <Download className="h-4 w-4" />
            Export CSV
          </button>
          <button
            type="button"
            disabled={!canWrite}
            onClick={() => onCreateContact?.()}
            className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:bg-slate-300"
          >
            <Plus className="h-4 w-4" />
            Create contact
          </button>
        </div>
      </header>

      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="min-w-full text-left text-xs text-slate-700">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="px-3 py-2">Name</th>
              <th className="px-3 py-2">Account</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2">Priority</th>
              <th className="px-3 py-2">Owner</th>
              <th className="px-3 py-2">Health</th>
              <th className="px-3 py-2">Complete</th>
              <th className="px-3 py-2">Tags</th>
              <th className="px-3 py-2">Phone</th>
              <th className="px-3 py-2">Email</th>
              <th className="px-3 py-2">Last contact</th>
              <th className="px-3 py-2">Idle</th>
              <th className="px-3 py-2">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={13} className="px-3 py-4 text-slate-500">
                  Loading contacts…
                </td>
              </tr>
            ) : contacts.length === 0 ? (
              <tr>
                <td colSpan={13} className="px-3 py-4 text-slate-500">
                  No contacts found.
                </td>
              </tr>
            ) : (
              contacts.map((contact) => (
                <tr key={contact.id} className="border-t border-slate-200 align-top">
                  <td className="px-3 py-2">
                    <div className="space-y-0.5">
                      <p className="text-sm font-semibold text-slate-900">{contact.name}</p>
                      <p className="text-[11px] text-slate-500">{contact.role || "No role"}</p>
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="space-y-0.5">
                      <p className="font-medium text-slate-800">{contact.account?.name || contact.company || "-"}</p>
                      {contact.callerIdentityJson?.city || contact.callerIdentityJson?.state ? (
                        <p className="text-[11px] text-slate-500">
                          {[contact.callerIdentityJson?.city, contact.callerIdentityJson?.state].filter(Boolean).join(", ")}
                        </p>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <TonePill tone={contact.status === "active" ? "emerald" : contact.status === "blocked" ? "rose" : "slate"}>
                      {contact.status || "new"}
                    </TonePill>
                  </td>
                  <td className="px-3 py-2">
                    <TonePill tone={contact.priority === "urgent" ? "rose" : contact.priority === "high" ? "amber" : "slate"}>
                      {contact.priority || "normal"}
                    </TonePill>
                  </td>
                  <td className="px-3 py-2">{contact.relationshipOwnerName || "-"}</td>
                  <td className="px-3 py-2">
                    <TonePill tone={toneForHealth(Number(contact.healthScore || 0))}>
                      {Number(contact.healthScore || 0)}
                    </TonePill>
                  </td>
                  <td className="px-3 py-2">{Number(contact.completenessScore || 0)}%</td>
                  <td className="px-3 py-2">
                    <div className="flex max-w-[180px] flex-wrap gap-1">
                      {(contact.tags || []).slice(0, 3).map((tag) => (
                        <TonePill key={`${contact.id}-${tag}`} tone="blue">
                          {tag}
                        </TonePill>
                      ))}
                      {(contact.tags || []).length === 0 ? <span className="text-slate-400">-</span> : null}
                    </div>
                  </td>
                  <td className="px-3 py-2">{contact.phone || "-"}</td>
                  <td className="px-3 py-2">{contact.email || "-"}</td>
                  <td className="px-3 py-2">{formatDateTime(contact.lastActivityAt)}</td>
                  <td className="px-3 py-2">
                    {contact.activityStreak?.daysIdle == null ? "-" : `${contact.activityStreak.daysIdle}d`}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        onClick={() => onOpenThread?.(contact)}
                        className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700 hover:border-slate-300"
                      >
                        Open thread
                      </button>
                      <button
                        type="button"
                        onClick={() => onCall?.(contact)}
                        className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700 hover:border-slate-300"
                      >
                        <span className="inline-flex items-center gap-1">
                          <Phone className="h-3 w-3" />
                          Call
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onMessage?.(contact)}
                        className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700 hover:border-slate-300"
                      >
                        Message
                      </button>
                      <button
                        type="button"
                        disabled={!canWrite}
                        onClick={() => onEditContact?.(contact)}
                        className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700 hover:border-slate-300 disabled:opacity-50"
                      >
                        Edit
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
