'use client';
import { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowUp, Sparkles, X } from 'lucide-react';

export function MessageDraftSidebar({ threadId, name, draft, onDraft, onBusy, onClose }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [request, setRequest] = useState('');
  const [requests, setRequests] = useState([]);
  const [preview, setPreview] = useState('');
  const controller = useRef(null);
  const callbacks = useRef({ onDraft, onBusy }); callbacks.current = { onDraft, onBusy };
  const initialDraft = useRef(draft);
  const lastInstruction = useRef('');
  const reduceMotion = useReducedMotion();
  async function generate(instruction = '', currentDraft = draft) {
    if (controller.current) return;
    const abort = new AbortController(); controller.current = abort;
    setBusy(true); callbacks.current.onBusy(true); setError(''); setStatus(''); setPreview('');
    lastInstruction.current = instruction;
    const prior = currentDraft;
    if (instruction) setRequests(values => [...values, instruction]);
    let received = '', shown = 0, finished = false, buffer = '';
    // About 30 tokens per second, with live model output buffered for smooth reading.
    const tick = window.setInterval(() => {
      if (shown < received.length) {
        shown = reduceMotion ? received.length : Math.min(received.length, shown + 6);
        const text = received.slice(0,shown); setPreview(text); callbacks.current.onDraft(text);
      }
    }, 50);
    try {
      const response = await fetch(`/api/dashboard/communications/threads/${threadId}/draft`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: abort.signal, body: JSON.stringify({ instruction, draft: currentDraft, history: requests.slice(-8) }) });
      if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || 'Please try again.'); }
      if (!response.body) throw new Error('Please try again.');
      const reader = response.body.getReader(); const decoder = new TextDecoder();
      while (true) {
        const { value, done } = await reader.read(); if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n'); buffer = lines.pop();
        for (const line of lines.filter(Boolean)) {
          const event = JSON.parse(line);
          if (event.type === 'status') setStatus(event.text);
          if (event.type === 'delta') received += event.text;
          if (event.type === 'error') throw new Error(event.message);
          if (event.type === 'done') finished = true;
        }
      }
      if (!finished || !received.trim()) throw new Error('Please try again.');
      while (shown < received.length && !abort.signal.aborted) await new Promise(resolve => window.setTimeout(resolve,50));
      if (abort.signal.aborted) return;
      callbacks.current.onDraft(received.trim()); setPreview(received.trim());

    } catch (cause) {
      callbacks.current.onDraft(prior);
      if (!abort.signal.aborted) { setPreview(''); setError(cause.message || 'Please try again.'); }
    } finally {
      window.clearInterval(tick);
      if (abort.signal.aborted) callbacks.current.onDraft(prior);
      if (controller.current === abort) controller.current = null;
      callbacks.current.onBusy(false); setBusy(false);
    }
  }
  useEffect(() => {
    const start = window.setTimeout(() => generate('',initialDraft.current), 0);
    return () => { window.clearTimeout(start); controller.current?.abort(); callbacks.current.onBusy(false); };
    // Each sidebar is keyed to its conversation and starts once when opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <motion.aside role="complementary" aria-label="Write with AI" onKeyDown={event => { if (event.key === 'Escape') onClose(); }} initial={{ opacity: 0, x: reduceMotion ? 0 : 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: reduceMotion ? 0 : 24 }} transition={{ duration: .16 }} className="absolute inset-y-0 right-0 z-30 flex w-full flex-col rounded-r-2xl border-l border-slate-200 bg-white shadow-xl sm:w-[350px]">
    <header className="flex items-center justify-between border-b border-slate-100 px-4 py-4"><h3 className="truncate text-sm font-semibold text-slate-900">Draft message to {name}</h3><button type="button" onClick={onClose} aria-label="Close AI" className="ml-2 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button></header>
    <div className="min-h-0 flex-1 overflow-y-auto p-4">
      {requests.slice(-1).map((text,index) => <p key={`${index}:${text}`} className="mb-4 ml-4 rounded-2xl bg-slate-100 px-3 py-2 text-sm text-slate-700">{text}</p>)}
      {busy && !preview ? status ? <motion.p role="status" animate={reduceMotion ? {} : { backgroundPosition: ['200% center', '-200% center'] }} transition={{ duration: 1.5, repeat: Infinity, ease: 'linear' }} style={{ backgroundImage: 'linear-gradient(110deg,#94a3b8 25%,#334155 48%,#94a3b8 70%)', backgroundSize: '200% auto', backgroundClip: 'text', color: 'transparent' }} className="truncate text-sm">{status}</motion.p> : <Sparkles aria-label="Writing" className="h-4 w-4 animate-pulse text-slate-300" /> : null}
      {preview ? <motion.div initial={{ opacity: 0, y: reduceMotion ? 0 : 5 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .15 }} className="rounded-2xl border border-slate-200 p-4"><div className="mb-2 flex items-center gap-2 text-sm font-medium text-slate-700"><Sparkles className="h-4 w-4 text-slate-400"/>Draft message</div><p className="whitespace-pre-wrap text-sm leading-6 text-slate-800">{preview}</p></motion.div> : null}
      {!busy && preview ? <p className="mt-3 text-xs text-slate-400">Ready in your message box. Edit it before sending.</p> : null}
      {error ? <div role="alert" className="text-sm text-rose-600"><p>{error}</p><button type="button" onClick={() => generate(lastInstruction.current)} className="mt-2 text-slate-600 underline">Try again</button></div> : null}
    </div>
    <form onSubmit={event => { event.preventDefault(); if (!busy && request.trim()) { generate(request.trim()); setRequest(''); } }} className="m-3 rounded-2xl border border-slate-200 p-3 focus-within:border-slate-400"><textarea autoFocus aria-label="Ask AI for a change" placeholder="What would you like to say?" rows={2} maxLength={2000} value={request} onChange={event => setRequest(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form.requestSubmit(); } }} disabled={busy} className="w-full resize-none text-sm outline-none placeholder:text-slate-400"/><div className="flex justify-end"><button type="submit" aria-label="Update draft" disabled={busy || !request.trim()} className="grid h-7 w-7 place-items-center rounded-full bg-slate-800 text-white disabled:bg-slate-200"><ArrowUp className="h-4 w-4"/></button></div></form>
  </motion.aside>;
}
