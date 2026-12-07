"use client";
import AnimatedMenu from "@/components/ui/AnimatedMenu";
import { AnimatePresence } from "framer-motion";


import SiteSelect from "@/components/ui/Selector";
import { useState } from "react";
import { useRouter } from "next/navigation";


const STATUS_OPTIONS = [
  { value: "new", label: "New" },
  { value: "contact_attempted", label: "Contact Attempted" },
  { value: "contacted", label: "Contacted" },
  { value: "solicitor", label: "Solicitor" },
  { value: "out_of_scope", label: "Out of Scope" },
  { value: "spam_scam", label: "Spam/Scam" },
  { value: "in_review", label: "In Review" },
  { value: "qualified", label: "Qualified" },
  { value: "appointment_scheduled", label: "Appointment Scheduled" },
  { value: "estimate_sent", label: "Estimate Sent" },
  { value: "won", label: "Won" },
  { value: "lost", label: "Lost" },
  { value: "declined", label: "Declined" },
  { value: "closed", label: "Closed" },
];

export function QuoteStatusUpdater({ quoteRequestId, currentStatus, canDecline, canDelete = false, canWrite = false, onDeleted = null }) {
  const router = useRouter();
  const [status, setStatus] = useState(currentStatus || "new");
  const [declineReason, setDeclineReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const availableStatuses = STATUS_OPTIONS.filter((option) => option.value !== "declined" || canDecline);
  async function handleSave() {
    setError("");
    setSuccess("");

    if (!canWrite) {
      setError("Read-only mode. Request inquiry write access to update status.");
      return;
    }

    if (status === "declined" && !canDecline) {
      setError("Only the owner can decline requests.");
      return;
    }

    setPending(true);

    try {
      const response = await fetch(`/api/admin/quote-requests/${quoteRequestId}/status`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          status,
          declineReason,
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(String(data?.error || "Unable to update request."));
        return;
      }

      setSuccess("Updated.");
      router.refresh();
    } catch {
      setError("Unable to update request.");
    } finally {
      setPending(false);
    }
  }

  async function handleDelete() {
    setError("");
    setSuccess("");
    if (!canDelete || pending) return;
    if (!window.confirm("Permanently delete this lead? This cannot be undone.")) return;

    setPending(true);
    try {
      const response = await fetch(`/api/admin/quote-requests/${quoteRequestId}`, { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(String(data?.error || "Unable to permanently delete lead."));
        return;
      }
      onDeleted?.(String(quoteRequestId));
      router.refresh();
    } catch {
      setError("Unable to permanently delete lead.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <SiteSelect label="Lead status" value={status} disabled={!canWrite||pending} options={availableStatuses} onChange={event=>setStatus(event.target.value)}/>
        <button
          type="button"
          disabled={!canWrite || pending}
          onClick={handleSave}
          className="inline-flex h-9 items-center border border-[#D1B064] bg-[#D1B064] px-3 text-xs font-semibold text-black disabled:opacity-60"
        >
          {pending ? "Saving" : "Save"}
        </button>
        {canDelete ? (
          <button
            type="button"
            disabled={pending}
            onClick={handleDelete}
            className="inline-flex h-9 items-center border border-rose-300 bg-white px-3 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 disabled:opacity-60"
          >
            Delete
          </button>
        ) : null}
      </div>

      {status === "declined" ? (
        <textarea
          value={declineReason}
          disabled={!canWrite || pending}
          onChange={(event) => setDeclineReason(event.target.value)}
          placeholder="Decline reason"
          className="min-h-[60px] w-full border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
        />
      ) : null}

      {error ? <p className="text-[11px] text-rose-700">{error}</p> : null}
      {success ? <p className="text-[11px] text-emerald-700">{success}</p> : null}
    </div>
  );
}
