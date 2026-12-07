"use client";
import DateInput from "@/components/ui/DateTimeSelector";

import SiteSelect from "@/components/ui/Selector";


import { X } from "lucide-react";
import { useEffect, useState } from "react";

function nowLocalIsoInput() {
  const date = new Date();
  const tzOffsetMs = date.getTimezoneOffset() * 60 * 1000;
  const local = new Date(date.getTime() - tzOffsetMs);
  return local.toISOString().slice(0, 16);
}

export function CallLogModal({
  open = false,
  canWrite = false,
  contact = null,
  thread = null,
  inboxId = "",
  onClose = null,
  onSave = null,
}) {
  const [draft, setDraft] = useState({
    direction: "outbound",
    status: "ended",
    startedAt: nowLocalIsoInput(),
    endedAt: nowLocalIsoInput(),
    durationSeconds: 0,
    notes: "",
    transcriptText: "",
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft({
      direction: "outbound",
      status: "ended",
      startedAt: nowLocalIsoInput(),
      endedAt: nowLocalIsoInput(),
      durationSeconds: 0,
      notes: "",
      transcriptText: "",
    });
  }, [open]);

  if (!open) return null;

  async function handleSubmit(event) {
    event.preventDefault();
    if (!canWrite || !contact?.id || saving) return;

    setSaving(true);
    try {
      const ok = await onSave?.({
        contactId: contact.id,
        threadId: thread?.id,
        inboxId: inboxId || thread?.inboxId,
        direction: draft.direction,
        status: draft.status,
        startedAt: draft.startedAt ? new Date(draft.startedAt).toISOString() : undefined,
        endedAt: draft.endedAt ? new Date(draft.endedAt).toISOString() : undefined,
        durationSeconds: Number(draft.durationSeconds || 0),
        notes: draft.notes,
        transcriptText: draft.transcriptText,
        fromNumber: draft.direction === "inbound" ? contact.phone : "",
        toNumber: draft.direction === "outbound" ? contact.phone : "",
      });

      if (ok !== false) {
        onClose?.();
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <form onSubmit={handleSubmit} className="w-full max-w-xl space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
        <header className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-semibold text-slate-900">Log call</h3>
            <p className="text-sm text-slate-500">{contact?.name || "Contact"}</p>
          </div>
          <button
            type="button"
            onClick={() => onClose?.()}
            className="rounded-lg border border-slate-200 bg-slate-50 p-1.5 text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="grid gap-2 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-xs uppercase tracking-[0.08em] text-slate-500">Direction</span>
            <SiteSelect
              value={draft.direction}
              onChange={(event) => setDraft((current) => ({ ...current, direction: event.target.value }))}
              className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 text-sm text-slate-900"
            >
              <option value="outbound">Outbound</option>
              <option value="inbound">Inbound</option>
            </SiteSelect>
          </label>
          <label className="space-y-1">
            <span className="text-xs uppercase tracking-[0.08em] text-slate-500">Outcome</span>
            <SiteSelect
              value={draft.status}
              onChange={(event) => setDraft((current) => ({ ...current, status: event.target.value }))}
              className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 text-sm text-slate-900"
            >
              <option value="ended">Ended</option>
              <option value="answered">Answered</option>
              <option value="missed">Missed</option>
              <option value="failed">Failed</option>
              <option value="logged">Logged</option>
            </SiteSelect>
          </label>

          <label className="space-y-1">
            <span className="text-xs uppercase tracking-[0.08em] text-slate-500">Started</span>
            <DateInput
              type="datetime-local"
              value={draft.startedAt}
              onChange={(event) => setDraft((current) => ({ ...current, startedAt: event.target.value }))}
              className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 text-sm text-slate-900"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs uppercase tracking-[0.08em] text-slate-500">Ended</span>
            <DateInput
              type="datetime-local"
              value={draft.endedAt}
              onChange={(event) => setDraft((current) => ({ ...current, endedAt: event.target.value }))}
              className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 text-sm text-slate-900"
            />
          </label>

          <label className="space-y-1 sm:col-span-2">
            <span className="text-xs uppercase tracking-[0.08em] text-slate-500">Duration (seconds)</span>
            <input
              type="number"
              min={0}
              max={172800}
              value={draft.durationSeconds}
              onChange={(event) => setDraft((current) => ({ ...current, durationSeconds: event.target.value }))}
              className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 text-sm text-slate-900"
            />
          </label>

          <label className="space-y-1 sm:col-span-2">
            <span className="text-xs uppercase tracking-[0.08em] text-slate-500">Notes</span>
            <textarea
              value={draft.notes}
              onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))}
              rows={3}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-sm text-slate-900"
            />
          </label>

          <label className="space-y-1 sm:col-span-2">
            <span className="text-xs uppercase tracking-[0.08em] text-slate-500">Transcript</span>
            <textarea
              value={draft.transcriptText}
              onChange={(event) => setDraft((current) => ({ ...current, transcriptText: event.target.value }))}
              rows={4}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-sm text-slate-900"
            />
          </label>
        </div>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => onClose?.()}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!canWrite || saving}
            className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white disabled:bg-slate-300"
          >
            {saving ? "Saving…" : "Save call"}
          </button>
        </div>
      </form>
    </div>
  );
}
