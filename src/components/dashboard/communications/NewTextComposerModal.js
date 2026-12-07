"use client";

import { useEffect, useState } from "react";
import { LoaderCircle, MessageCircle } from "lucide-react";

export function NewTextComposerModal({ open, inboxName = "", onClose, onSend }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setName(""); setPhone(""); setMessage(""); setError(""); setSending(false);
  }, [open]);

  if (!open) return null;
  async function submit(event) {
    event.preventDefault();
    if (!phone.trim() || !message.trim()) return;
    setSending(true); setError("");
    try {
      if (await onSend?.({ name: name.trim(), phone: phone.trim(), message: message.trim() })) onClose?.();
      else setError("Unable to send the text message.");
    } catch (sendError) { setError(String(sendError?.message || "Unable to send the text message.")); }
    finally { setSending(false); }
  }

  return <div className="fixed inset-0 z-[70] grid place-items-center bg-slate-950/50 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="New text message" onMouseDown={(event) => { if (event.target === event.currentTarget && !sending) onClose?.(); }}>
    <form onSubmit={submit} className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
      <div className="flex items-start gap-3 border-b border-slate-100 pb-4"><span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-50 text-blue-700"><MessageCircle className="h-5 w-5" /></span><div><h2 className="font-semibold text-slate-950">New text</h2><p className="text-sm text-slate-500">Send from {inboxName || "the selected SMS inbox"}.</p></div></div>
      <div className="mt-4 grid gap-3">
        <label className="grid gap-1 text-sm font-medium text-slate-700">Name <span className="font-normal text-slate-400">(optional)</span><input autoFocus value={name} onChange={(event) => setName(event.target.value)} maxLength={180} className="h-10 rounded-lg border border-slate-300 px-3 outline-none focus:border-blue-500" placeholder="Customer name" /></label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">Mobile number<input value={phone} onChange={(event) => setPhone(event.target.value)} required inputMode="tel" autoComplete="tel" className="h-10 rounded-lg border border-slate-300 px-3 outline-none focus:border-blue-500" placeholder="(555) 555-0123" /></label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">Message<textarea value={message} onChange={(event) => setMessage(event.target.value)} required maxLength={6000} rows={5} className="resize-y rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-blue-500" placeholder="Type your message…" /></label>
        {error ? <p role="alert" className="text-sm text-rose-700">{error}</p> : null}
      </div>
      <div className="mt-5 flex justify-end gap-2"><button type="button" onClick={onClose} disabled={sending} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700">Cancel</button><button type="submit" disabled={sending || !phone.trim() || !message.trim()} className="inline-flex items-center gap-2 rounded-lg bg-slate-950 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{sending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}Send text</button></div>
    </form>
  </div>;
}
