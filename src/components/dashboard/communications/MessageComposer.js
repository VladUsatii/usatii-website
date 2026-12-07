"use client";

import { ArrowUp, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";

export function MessageComposer({
  threadKey = "default",
  aiEnabled = false,
  aiBusy = false,
  aiDraft = null,
  onOpenAi = null,
  onDraftChange = null,
  canWrite = false,
  disabled = false,
  provider = null,
  isSmsInbox = false,
  onSend = null,
  onEditingChange = null,
}) {
  const reduceMotion = useReducedMotion();
  const appliedAiDraft = useRef(null);
  const textareaRef = useRef(null);
  const [drafts, setDrafts] = useState({});
  const draft = drafts[threadKey] || "";
  const setDraft = value => setDrafts(current => ({...current,[threadKey]:value}));
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (aiDraft?.threadKey === threadKey && appliedAiDraft.current !== aiDraft) {
      appliedAiDraft.current = aiDraft;
      setDrafts(current => ({ ...current, [threadKey]: aiDraft.text }));
    }
  }, [aiDraft, threadKey]);

  useEffect(() => {
    const input = textareaRef.current;
    if (input) { input.style.height = "auto"; input.style.height = `${Math.min(112, input.scrollHeight)}px`; }
  }, [draft]);

  const supportsSmsSend = isSmsInbox || Boolean(provider?.supportsSmsSend);

  useEffect(() => {
    onEditingChange?.(Boolean(draft.trim()));
  }, [draft, onEditingChange]);

  async function handleSubmit(event) {
    event.preventDefault();
    const message = String(draft || "").trim();
    if (!message || !canWrite || disabled || sending || aiBusy) return;

    setSending(true);
    try {
      const ok = await onSend?.(message);
      if (ok !== false) {
        setDraft("");
        onDraftChange?.("");
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <motion.form animate={{ backgroundColor: aiBusy && !reduceMotion ? ["#ffffff", "#f8fafc", "#ffffff"] : "#ffffff" }} transition={{ duration: 1.5, repeat: aiBusy && !reduceMotion ? Infinity : 0 }} onSubmit={handleSubmit} className="bg-white px-3 py-2.5">
      <div className="flex items-end gap-2 rounded-[22px] border border-slate-300 bg-white py-1.5 pl-3.5 pr-1.5 focus-within:border-slate-400">
        <textarea
          ref={textareaRef}
          id="communications-message-composer"
          aria-label="Text message"
          value={draft}
          onChange={(event) => { setDraft(event.target.value); onDraftChange?.(event.target.value); }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder={canWrite ? "Text Message" : "Read-only access"}
          disabled={!canWrite || disabled || sending || aiBusy}
          rows={1}
          className="max-h-28 min-h-7 flex-1 resize-none bg-transparent py-1 text-[15px] leading-5 text-slate-900 outline-none placeholder:text-slate-400 disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={!canWrite || disabled || sending || aiBusy || !draft.trim()}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#0a84ff] text-white transition hover:bg-[#0077e6] disabled:cursor-not-allowed disabled:bg-slate-300"
          aria-label={sending ? "Sending text" : "Send text"}
        >
          <ArrowUp className="h-4 w-4 stroke-[3]" />
        </button>
      </div>

      {aiEnabled && canWrite ? <button type="button" disabled={disabled || sending || aiBusy} onClick={() => onOpenAi?.(draft)} className="mt-2 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"><Sparkles className="h-3.5 w-3.5"/>Write with AI</button> : null}
      {!supportsSmsSend ? (
        <p className="mt-2 px-1 text-xs text-amber-700">Text sending is unavailable for this inbox.</p>
      ) : null}
    </motion.form>
  );
}
