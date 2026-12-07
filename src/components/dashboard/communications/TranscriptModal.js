"use client";

import { Copy, RefreshCw, Save, Search, ScrollText, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { formatDateTime } from "@/components/dashboard/communications/ui";

function timestamp(seconds = 0) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, "0")}`;
}

export function TranscriptModal({ open = false, call = null, canWrite = false, saving = false, onClose = null, onSave = null, onRegenerate = null } = {}) {
  const [draft, setDraft] = useState(() => call?.transcriptText || "");
  const [segments, setSegments] = useState(() => Array.isArray(call?.transcriptSegmentsJson) ? call.transcriptSegmentsJson : []);
  const [search, setSearch] = useState("");
  const audioRef = useRef(null);

  const visibleSegments = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return needle ? segments.filter((item) => `${item.speakerName || ""} ${item.text || ""}`.toLowerCase().includes(needle)) : segments;
  }, [search, segments]);

  if (!open || !call) return null;

  async function copyTranscript() {
    const text = String(draft || call.transcriptText || "").trim();
    if (text) await navigator.clipboard.writeText(text).catch(() => {});
  }

  async function saveTranscript() {
    if (await onSave?.(call, draft, segments) !== false) onClose?.();
  }

  function renameSpeaker(speakerId, name) {
    setSegments((items) => items.map((item) => item.speakerId === speakerId ? { ...item, speakerName: name } : item));
  }

  function seek(seconds) {
    if (!audioRef.current) return;
    audioRef.current.currentTime = Number(seconds || 0);
    void audioRef.current.play();
  }

  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
    <div className="flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <header className="flex items-start justify-between gap-4 border-b border-slate-200 px-4 py-3">
        <div><p className="inline-flex items-center gap-1 text-sm font-semibold text-slate-900"><ScrollText className="h-4 w-4" />Transcript</p><p className="mt-1 text-xs text-slate-500">{formatDateTime(call.startedAt || call.createdAt)}</p></div>
        <button type="button" onClick={() => onClose?.()} className="rounded-lg border border-slate-200 bg-slate-50 p-1.5 text-slate-700"><X className="h-4 w-4" /></button>
      </header>
      <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_300px]">
        <section className="flex min-h-0 flex-col border-b border-slate-200 lg:border-b-0 lg:border-r">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            {segments.length ? <label className="flex min-w-52 flex-1 items-center gap-2 rounded-lg border border-slate-200 px-3 py-1.5"><Search className="h-4 w-4 text-slate-400" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search transcript" className="min-w-0 flex-1 text-sm outline-none" /></label> : <span />}
            <div className="flex gap-2"><button type="button" onClick={copyTranscript} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs"><Copy className="h-3.5 w-3.5" />Copy</button>{canWrite ? <button type="button" disabled={saving} onClick={saveTranscript} className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2 py-1 text-xs font-semibold text-white disabled:bg-slate-300"><Save className="h-3.5 w-3.5" />{saving ? "Saving…" : "Save"}</button> : null}</div>
          </div>
          {call.recordingUrl ? <audio ref={audioRef} controls preload="metadata" src={`/api/dashboard/communications/calls/${encodeURIComponent(call.id)}/recording`} className="mx-4 mb-3 w-[calc(100%-2rem)]" /> : null}
          {segments.length ? <div className="min-h-0 flex-1 space-y-1 overflow-y-auto border-t border-slate-200 p-4">
            {visibleSegments.map((segment, index) => <button key={segment.id || `${segment.startSeconds}-${index}`} type="button" onClick={() => seek(segment.startSeconds)} className="grid w-full grid-cols-[3.5rem_minmax(0,1fr)] gap-3 rounded-lg px-2 py-2 text-left hover:bg-slate-50"><span className="text-xs tabular-nums text-slate-400">{timestamp(segment.startSeconds)}</span><span>{canWrite ? <input aria-label={`Rename ${segment.speakerName || "speaker"}`} value={segment.speakerName || "Speaker"} onClick={(event) => event.stopPropagation()} onChange={(event) => renameSpeaker(segment.speakerId, event.target.value)} className="mb-1 block w-full bg-transparent text-xs font-semibold text-slate-700 outline-none" /> : <span className="mb-1 block text-xs font-semibold text-slate-700">{segment.speakerName || "Speaker"}</span>}<span className="text-sm leading-5 text-slate-700">{segment.text}</span></span></button>)}
            {!visibleSegments.length ? <p className="py-8 text-center text-sm text-slate-500">No matches.</p> : null}
          </div> : canWrite ? <textarea value={draft} onChange={(event) => setDraft(event.target.value)} className="min-h-72 flex-1 resize-none border-t border-slate-200 p-4 text-sm outline-none" placeholder="Transcript text will appear here." /> : <pre className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap border-t border-slate-200 p-4 text-sm text-slate-800">{draft || "No transcript available yet."}</pre>}
        </section>
        <aside className="space-y-4 overflow-y-auto p-4"><div><p className="text-sm font-semibold text-slate-900">Summary</p><p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">{call.summaryText || "No summary yet."}</p></div>{Array.isArray(call.nextStepsJson) && call.nextStepsJson.length ? <div><p className="text-sm font-semibold text-slate-900">Next steps</p><ul className="mt-2 space-y-1 text-sm text-slate-600">{call.nextStepsJson.map((line, index) => <li key={`${line}-${index}`}>• {line}</li>)}</ul></div> : null}{canWrite ? <button type="button" disabled={saving} onClick={() => onRegenerate?.(call)} className="inline-flex items-center gap-1 rounded-lg border border-violet-300 bg-violet-50 px-3 py-2 text-sm text-violet-700"><RefreshCw className="h-4 w-4" />Regenerate</button> : null}</aside>
      </div>
    </div>
  </div>;
}
