"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, LoaderCircle, RotateCcw, X } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AGREEMENT_QUESTIONS } from "@/lib/library-agreement";

function ResearchAnswer({ answer, sources, coverage }) {
  const markdown = answer.replace(/(?<!\[)\[((?:Web \d+|Monday \d+))\](?!\()/g, (original, id) =>
    sources.some((source) => source.id === id) ? `[${id}](#${id.replaceAll(" ", "-")})` : original);
  return <div className="space-y-3">
    <div className="space-y-2 break-words text-sm leading-relaxed [&_blockquote]:border-l-2 [&_blockquote]:pl-2 [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_h4]:font-semibold [&_ol]:list-decimal [&_ol]:pl-5 [&_table]:block [&_table]:overflow-x-auto [&_td]:border [&_td]:p-1 [&_th]:border [&_th]:p-1 [&_ul]:list-disc [&_ul]:pl-5">
      <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml disallowedElements={["img"]} components={{
        a: ({ href, children }) => {
          const source = sources.find((item) => href === `#${item.id.replaceAll(" ", "-")}` || href === item.url);
          return source ? <a href={source.url} target="_blank" rel="noreferrer" title={source.title} className="font-medium text-sky-800 underline">{children}</a> : <span>{children}</span>;
        },
      }}>{markdown}</ReactMarkdown>
    </div>
    {sources.length > 0 && <details open className="text-xs text-slate-700">
      <summary className="cursor-pointer font-semibold">Sources</summary>
      <ul className="mt-1 space-y-1 pl-3">{sources.map(({ id, title, url }) => <li key={id}>
        <a className="break-words text-sky-800 underline" href={url} target="_blank" rel="noreferrer">{id} · {title}</a>
      </li>)}</ul>
    </details>}
    <details className="text-xs text-slate-600">
      <summary className="cursor-pointer font-semibold">What was checked</summary>
      <ul className="mt-1 list-disc space-y-1 pl-4">{coverage.map((item) => <li key={item}>{item}</li>)}</ul>
    </details>
  </div>;
}

export default function LibraryAgreementResearch({ fileId, version, open, onClose }) {
  const [turns, setTurns] = useState([]);
  const [draft, setDraft] = useState("");
  const [reference, setReference] = useState("");
  const [pending, setPending] = useState("load");
  const [failed, setFailed] = useState(null);
  const request = useRef(null);
  const scroll = useRef(null);
  const composer = useRef(null);

  async function run(question, mondayReference = reference, review = false) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setFailed(null);
    const mode = question ? "question" : review ? "review" : "load";
    setPending(mode);
    try {
      const response = await fetch(`/api/dashboard/library/files/${encodeURIComponent(fileId)}/research`, {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ version, question: question || undefined, mondayReference, review }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to review the agreement.");
      if (!controller.signal.aborted) {
        setTurns(result.turns);
        if (mode === "load") setReference(result.mondayReference || "");
      }
    } catch (error) {
      if (!controller.signal.aborted) setFailed({ question, review, message: error.message });
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(null);
      }
    }
  }

  const loadChat = useRef(run);
  useEffect(() => {
    loadChat.current("", "");
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, []);

  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = turns.length > 1 || pending && turns.length ? scroll.current.scrollHeight : 0;
  }, [turns, pending]);

  function send(event) {
    event.preventDefault();
    const question = draft.trim();
    if (!question || request.current) return;
    setDraft("");
    run(question);
  }

  return <aside data-agreement-research aria-label="Agreement research" hidden={!open}
    className={`${open ? "flex" : "hidden"} min-h-0 min-w-0 flex-1 flex-col border-t border-slate-200 bg-white md:w-[min(42%,31rem)] md:flex-none md:border-l md:border-t-0`}>
    <header className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
      <h3 className="font-semibold text-slate-900">Agreement research</h3>
      <button type="button" aria-label="Hide agreement research" className="rounded p-1 hover:bg-slate-100" onClick={onClose}><X className="size-4" /></button>
    </header>
    <div ref={scroll} className="min-h-0 flex-1 space-y-4 overflow-auto overscroll-contain px-4 py-3">
      <div role="log" aria-label="Research conversation" className="space-y-4">
        {turns.map((turn, index) => <article key={index} className="space-y-3 border-b border-slate-200 pb-4">
          <p className="text-sm font-semibold text-slate-900">{turn.initial ? "Agreement review" : turn.question}</p>
          <ResearchAnswer {...turn} />
        </article>)}
      </div>
      {pending && <p role="status" className="flex items-center gap-2 text-sm text-slate-600"><LoaderCircle className="size-4 shrink-0 animate-spin" />{pending === "load" ? "Loading saved conversation…" : pending === "review" ? "Reviewing the agreement and checking sources…" : "Researching your question…"}</p>}
      {failed && <div className="space-y-2 text-sm text-rose-800"><p role="alert">{failed.message}</p>
        <button type="button" className="inline-flex items-center gap-1 font-semibold underline" onClick={() => run(failed.question, reference, failed.review)}><RotateCcw className="size-3" /> Retry</button>
      </div>}
      {!turns.length && !pending && !failed && <div className="flex flex-wrap gap-2">
        {AGREEMENT_QUESTIONS.map((question) => <button key={question} type="button" onClick={() => { setDraft(question); composer.current?.focus(); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-50">{question}</button>)}
      </div>}
    </div>
    <div className="shrink-0 space-y-2 border-t border-slate-200 p-3">
      <details className="text-xs text-slate-700">
        <summary className="cursor-pointer font-semibold">{reference ? "Monday item link" : "Add a Monday item link"}</summary>
        <label className="mt-2 block">
          <span className="sr-only">Monday item link or ID</span>
          <input value={reference} maxLength={500} onChange={(event) => setReference(event.target.value)} placeholder="Monday item link or ID" className="w-full rounded border border-slate-300 px-2 py-1.5" />
        </label>
      </details>
      <button type="button" disabled={Boolean(pending)} onClick={() => run("", reference, true)}
        className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
        Run agreement review
      </button>
      <form onSubmit={send} className="flex items-end gap-2">
        <label className="min-w-0 flex-1">
          <span className="sr-only">Ask a question about this agreement</span>
          <textarea ref={composer} value={draft} maxLength={2400} onChange={(event) => setDraft(event.target.value)}
            placeholder="Ask about this agreement…" rows={2} className="block w-full resize-none rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) send(event);
            }} />
        </label>
        <button type="submit" aria-label="Send question" disabled={Boolean(pending) || !draft.trim()} className="rounded-lg bg-slate-900 p-2 text-white hover:bg-slate-700 disabled:opacity-40"><ArrowUp className="size-4" /></button>
      </form>
    </div>
  </aside>;
}
