"use client";

import { Mail } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { FileDialog, filesRequest } from "@/components/files/FilePicker";

export default function LibrarySignatureRequest({ file }) {
  const recipientHelpId = useId();
  const menu = useRef(null);
  const [open, setOpen] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [emails, setEmails] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const closeDialog = useCallback(() => { if (!busy) setRequesting(false); }, [busy]);

  useEffect(() => {
    if (!open) return;
    function closeOutside(event) {
      if (!menu.current?.contains(event.target)) setOpen(false);
    }
    function closeOnEscape(event) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const result = await filesRequest(`/api/dashboard/library/files/${encodeURIComponent(file.id)}/signature-requests/`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ emails }),
      });
      setEmails(result.failed.join(", "));
      if (result.sent.length) setMessage(`Signature request sent to ${result.sent.join(", ")}.`);
      if (result.failed.length) setError(`Could not send to ${result.failed.join(", ")}. You can retry these addresses.`);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <div ref={menu} className="relative shrink-0" data-library-selection-ignore>
      <button type="button" title="Share" aria-label="Share" aria-expanded={open}
        className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
        onClick={() => setOpen(!open)}><Mail className="size-4" aria-hidden="true" /></button>
      {open && <div className="absolute left-0 z-30 w-44 rounded border border-slate-200 bg-white p-1 text-slate-900 shadow-lg">
        <button type="button" className="w-full rounded px-2 py-1.5 text-left hover:bg-slate-100"
          onClick={() => { setOpen(false); setRequesting(true); setMessage(""); setError(""); }}>Request Signature</button>
      </div>}
    </div>
    {requesting && <FileDialog title="Request Signature" onClose={closeDialog}>
      <form className="space-y-4 overflow-y-auto p-6 text-slate-900" onSubmit={submit}>
        <p className="break-words text-sm text-slate-600">{file.name}</p>
        <label className="block text-sm font-medium">Recipients
          <textarea required rows={3} value={emails} maxLength={3000} disabled={busy}
            aria-describedby={recipientHelpId}
            placeholder="name@example.com"
            onChange={(event) => setEmails(event.target.value)}
            className="mt-1.5 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-normal text-slate-900 placeholder:text-slate-500 focus:border-slate-600 focus:outline-none" />
        </label>
        <p id={recipientHelpId} className="text-sm text-slate-600">Separate multiple addresses with commas.</p>
        {message && <p role="status" className="text-sm text-green-800">{message}</p>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <button disabled={busy || !emails.trim()} className="rounded bg-slate-900 px-3 py-2 text-sm text-white disabled:opacity-50">
          {busy ? "Sending…" : "Send request"}
        </button>
      </form>
    </FileDialog>}
  </>;
}
