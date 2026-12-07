"use client";
import { motion, useReducedMotion } from "framer-motion";
import { Paperclip, Send, X } from "lucide-react";

export function PersonAvatar({ person, size = 24 }) {
  const initials = String(person?.label || person?.name || "?")
    .split(/\s+/)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return person?.profilePhotoUrl ? (
    <img
      src={person.profilePhotoUrl}
      alt={person.label || "Person"}
      className="rounded-full border-2 border-white object-cover"
      style={{ width: size, height: size }}
    />
  ) : (
    <span
      title={person?.label}
      className="grid shrink-0 place-items-center rounded-full border-2 border-white bg-[#c4c4c4] text-[9px] font-semibold text-[#323338]"
      style={{ width: size, height: size }}
    >
      {initials}
    </span>
  );
}


export function DiscussionDrawerHeader({ title, closeLabel, onClose, children }) {
  return <header className="flex items-center gap-3 px-5 py-4">
    <button type="button" onClick={onClose} className="rounded-md p-2 text-[#676879] hover:bg-[#f5f6f8]" aria-label={closeLabel}><X className="size-4"/></button>
    <h2 className="min-w-0 flex-1 truncate text-xl font-semibold" title={title}>{title}</h2>
    {children}
  </header>;
}

export function DiscussionDrawer({ children, className = "", panelRef, ...props }) {
  const reduced = useReducedMotion();
  return (
    <motion.aside
      ref={panelRef}
      initial={reduced ? false : { x: "100%", opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={reduced ? undefined : { x: "100%", opacity: 0 }}
      transition={{ type: "spring", stiffness: 360, damping: 36 }}
      className={
        "fixed inset-y-0 right-0 z-40 flex w-full max-w-[720px] flex-col border-l border-slate-200 bg-white text-[#172032] shadow-2xl " +
        className
      }
      {...props}
    >
      {children}
    </motion.aside>
  );
}
export function DiscussionTabs({ tabs, active, onChange, updateCount, fileCount, layoutId }) {
  return (
    <nav className="flex gap-5 overflow-x-auto border-b border-slate-200 px-4 pt-3 text-sm">
      {tabs.map((tab) => (
        <button
          key={tab}
          type="button"
          onClick={() => onChange(tab)}
          aria-label={layoutId === "accounting-thread-tab" ? (tab === "Activity" ? "Activity Log" : tab) : undefined}
          aria-pressed={tab === active}
          className={`relative whitespace-nowrap pb-3 ${active === tab ? "font-medium text-blue-700" : "text-slate-500"}`}
        >
          {tab === "Activity" ? "Activity Log" : tab}
          {tab === "Updates" ? ` / ${updateCount}` : ""}
          {tab === "Files" && fileCount ? ` (${fileCount})` : ""}
          {active === tab && (
            <motion.span layoutId={layoutId} className="absolute inset-x-0 bottom-0 h-0.5 bg-blue-600" />
          )}
        </button>
      ))}
    </nav>
  );
}
export function DiscussionUpdate({ author, authorId, date, edited, reply, children, id }) {
  return (
    <article
      id={id}
      className={`rounded-lg border p-3 ${reply ? "ml-6 border-l-4 border-l-blue-200" : "border-slate-200"}`}
    >
      <div className="mb-3 flex items-center gap-2">
        <PersonAvatar person={{ id: authorId, label: author }} size={30} />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-[#323338]">{author}</p>
          <p className="text-xs text-[#9799a6]">
            {new Date(date).toLocaleString()}
            {edited ? " · edited" : ""}
          </p>
        </div>
      </div>
      {children}
    </article>
  );
}
export function DiscussionComposer({
  message,
  setMessage,
  onChange,
  onKeyDown,
  onMention,
  upload,
  sending,
  replyTo,
  post,
  beforeEditor,
  extraActions,
  editorRef,
  editorLabel,
  maxLength,
}) {
  return (
    <div className="overflow-hidden rounded-md border border-slate-300 focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-100">
      {beforeEditor}
      <textarea
        ref={editorRef}
        aria-label={editorLabel}
        maxLength={maxLength}
        value={message}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder={
          replyTo ? "Write a reply and mention others with @" : "Write an update and mention others with @"
        }
        rows={5}
        className="w-full resize-none border-0 bg-white p-3 text-sm !text-black outline-none"
      />
      <div className="flex items-center gap-1 border-t border-slate-200 px-2 py-1.5">
        <button
          type="button"
          onClick={onMention}
          className="grid size-8 place-items-center rounded-md text-sm font-semibold text-[#676879] hover:bg-[#f5f6f8]"
          aria-label="Mention someone"
        >
          @
        </button>
        <label
          className="grid size-8 cursor-pointer place-items-center rounded-md text-[#676879] hover:bg-[#f5f6f8]"
          aria-label="Attach file"
        >
          <Paperclip className="size-4" />
          <input
            type="file"
            className="sr-only"
            disabled={sending}
            onChange={(event) => {
              upload(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </label>
        <button
          type="button"
          onClick={() => setMessage((current) => `${current}🙂`)}
          className="grid size-8 place-items-center rounded-md text-sm text-[#676879] hover:bg-[#f5f6f8]"
          aria-label="Add emoji"
        >
          🙂
        </button>
        <button
          type="button"
          onClick={() =>
            setMessage((current) => `${current}${current && !current.endsWith("\n") ? "\n" : ""}- [ ] `)
          }
          className="grid size-8 place-items-center rounded-md text-xs font-semibold text-[#676879] hover:bg-[#f5f6f8]"
          aria-label="Add checklist"
        >
          ☑
        </button>
        <button
          type="button"
          onClick={() => setMessage((current) => `${current}**bold**`)}
          className="grid size-8 place-items-center rounded-md text-sm font-bold text-[#676879] hover:bg-[#f5f6f8]"
          aria-label="Add bold text"
        >
          B
        </button>
        {extraActions}
        <span className="ml-1 text-xs text-slate-400">⌘ Enter to post</span>
        <button
          type="button"
          onClick={post}
          disabled={sending || !message.trim()}
          className="ml-auto inline-flex items-center gap-2 rounded-md bg-blue-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          <Send className="size-4" />
          {replyTo ? "Post reply" : "Post update"}
        </button>
      </div>
    </div>
  );
}
