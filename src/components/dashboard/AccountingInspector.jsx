"use client";

import { Children, cloneElement, createContext, useContext, useEffect, useRef, useState } from "react";

import { motion, useReducedMotion } from "framer-motion";
import { rowSpring } from "./WorkFlowMotion";
import { MessageSquare, Paperclip, X } from "lucide-react";
import {
  DiscussionDrawer,
  DiscussionTabs,
  DiscussionUpdate,
  DiscussionComposer,
  PersonAvatar,
} from "./RecordDiscussionUI";
import { createPortal } from "react-dom";
import WorkFlowFilePreview from "./WorkFlowFilePreview";
import WorkFlowMentionText from "./WorkFlowMentionText";
import FilePicker from "@/components/files/FilePicker";
import { fileReferenceMarkdown } from "@/lib/files/references";
import { uploadWorkFlowFile } from "@/lib/workflow-upload-client";

export const AccountingRecordContext = createContext(null);

export function AccountingRecordRow({ record, type, transactionId, children, ...props }) {
  const reduced = useReducedMotion();
  const open = useContext(AccountingRecordContext);
  const inspect = () => open?.({ ...record, entityType: record.entityType || type }, transactionId);
  return (
    <motion.tr layout={reduced ? false : "position"} transition={rowSpring}
      {...props}
      tabIndex={0}
      aria-label={`Open ${record.displayName || record.docNumber || record.qboId}`}
      onClick={(event) => {
        if (!event.target.closest("button,a,input,select,label,textarea")) inspect();
      }}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && event.key === "Enter") inspect();
      }}
    >
      {Children.map(children, (cell, index) =>
        index !== 0 || cell?.type !== "td"
          ? cell
          : cloneElement(
              cell,
              {},
              <div className="accounting-row-name">
                <div>{cell.props.children}</div>
                <button
                  className="accounting-row-chat"
                  type="button"
                  aria-label={"Open updates for " + (record.displayName || record.docNumber || record.qboId)}
                  onClick={inspect}
                >
                  <MessageSquare size={15} />
                </button>
              </div>,
            ),
      )}
    </motion.tr>
  );
}

function Discussion({ target, writable, initialUpdate, tab, onCounts }) {
  const [notes, setNotes] = useState(null);
  const [error, setError] = useState("");
  const [body, setBody] = useState("");
  const [parent, setParent] = useState(null);
  const [sending, setSending] = useState(false);
  const [people, setPeople] = useState([]);
  const [canPost, setCanPost] = useState(writable);
  const [pickFile, setPickFile] = useState(false);
  const [files, setFiles] = useState([]);
  const [attachments, setAttachments] = useState([]);
  const [resolved, setResolved] = useState(false);
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [editText, setEditText] = useState("");
  useEffect(() => {
    onCounts({
      updates: notes?.filter((n) => !n.deleted).length || 0,
      files: files.length,
      participants: [...new Set((notes || []).map((n) => n.author).filter(Boolean))],
    });
  }, [files, notes, onCounts]);
  const deepLink = useRef(initialUpdate);
  const editor = useRef(null);
  const mention = body.match(/(?:^|\s)@([^@\n]*)$/)?.[1];
  const matches =
    mention == null
      ? []
      : [{ id: "everyone", displayName: "everyone" }, ...people]
          .filter((p) => p.displayName.toLowerCase().includes(mention.toLowerCase()))
          .slice(0, 8);
  function choose(person) {
    setBody((current) => current.replace(/@[^@\n]*$/, () => "@" + person.displayName + " "));
    editor.current?.focus();
  }
  const query = new URLSearchParams(target).toString();
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/dashboard/accounting/discussion/files?${query}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (r) => {
        if (!r.ok) throw Error("Unable to load attachments.");
        return r.json();
      })
      .then((data) => {
        if (!controller.signal.aborted) setFiles(data.files || []);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    fetch(`/api/dashboard/accounting/discussion?${query}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw Error("Unable to load discussion.");
        const data = await response.json();
        if (!controller.signal.aborted) {
          setNotes(data.notes || []);
          setPeople(data.people || []);
          setResolved(Boolean(data.resolved));
          if (typeof data.writable === "boolean") setCanPost(data.writable);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [query]);
  useEffect(() => {
    if (notes && deepLink.current) {
      document.getElementById("accounting-note-" + deepLink.current)?.scrollIntoView?.({ block: "center" });
      deepLink.current = null;
    }
  }, [notes]);
  const assets = files.map((f) => ({
    id: f.id,
    logicalName: f.filename,
    createdAt: f.createdAt,
    author: f.author,
    version: {
      originalFilename: f.filename,
      contentType: f.contentType,
      sizeBytes: f.sizeBytes,
      scanStatus: "clean",
      previewMethod: "GET",
      downloadUrl: `/api/dashboard/accounting/discussion/files?${query}&file=${f.id}`,
    },
  }));
  function download(asset) {
    const link = document.createElement("a");
    link.href = asset.version.downloadUrl;
    link.download = asset.logicalName;
    link.click();
  }
  function preview(asset) {
    return (
      <div key={asset.id} className="flex items-center justify-between gap-2">
        <WorkFlowFilePreview
          asset={asset}
          previewAssets={assets}
          onDownload={download}
          hideVersion
          fullWidth
        />
        <button type="button" aria-label={"Download " + asset.logicalName} onClick={() => download(asset)}>
          Download
        </button>
      </div>
    );
  }
  async function post(event) {
    event?.preventDefault();
    setSending(true);
    setError("");
    try {
      const response = await fetch("/api/dashboard/accounting/discussion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...target,
          parent,
          body,
          ...(attachments.length ? { attachmentIds: attachments } : {}),
        }),
      });
      if (!response.ok) throw Error("Unable to post update. Your draft is saved here.");
      setNotes((await response.json()).notes);
      setBody("");
      setParent(null);
      setAttachments([]);
    } catch (e) {
      setError(e.message);
    } finally {
      setSending(false);
    }
  }
  async function upload(file) {
    if (!file) return;
    setSending(true);
    setError("");
    try {
      const result = await uploadWorkFlowFile({
        file,
        destination: "Accounting record",
        path: `/api/dashboard/accounting/discussion/files?${query}`,
        api: async (url, options) => {
          const r = await fetch(url, {
            ...options,
            headers: { "Content-Type": "application/json", ...options.headers },
          });
          const data = await r.json();
          if (!r.ok) throw Error(data.error || "Upload failed.");
          return data;
        },
      });
      setFiles(result.data.files);
      setAttachments((current) => [...new Set([...current, result.data.uploadedId])]);
    } catch (e) {
      setError(e.message);
    } finally {
      setSending(false);
    }
  }
  async function update(payload) {
    setSending(true);
    setError("");
    try {
      const r = await fetch("/api/dashboard/accounting/discussion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...target, ...payload }),
      });
      const result = await r.json();
      if (!r.ok) throw Error(result.error || "Unable to save change.");
      setNotes(result.notes);
      setResolved(Boolean(result.resolved));
      setEditing(null);
      setDeleting(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setSending(false);
    }
  }
  function message(note) {
    return (
      <DiscussionUpdate
        id={"accounting-note-" + note.id}
        key={note.id}
        author={note.author || "Team member"}
        date={note.createdAt}
        edited={Boolean(note.editedAt)}
        reply={Boolean(note.parent)}
      >
        <p className="whitespace-pre-wrap break-words py-1">
          <WorkFlowMentionText text={note.body} people={note.mentions || []} />
        </p>
        {assets.filter((a) => note.attachmentIds?.includes(a.id)).map(preview)}
        {editing === note.id && (
          <div>
            <textarea
              aria-label="Edit update"
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
            />
            <button
              disabled={sending || !editText.trim()}
              onClick={() =>
                update({ action: "edit", noteId: note.id, revision: note.revision, body: editText })
              }
            >
              Save update
            </button>
            <button onClick={() => setEditing(null)}>Cancel edit</button>
          </div>
        )}
        {!note.deleted && (
          <div className="my-2 flex flex-wrap items-center gap-3">
            {[
              ["like", "👍"],
              ["celebrate", "🎉"],
              ["support", "❤️"],
            ].map(([key, glyph]) => {
              const state = note.reactions?.find((r) => r.reaction === key);
              return (
                <button
                  key={key}
                  disabled={!canPost || sending}
                  aria-label={key + " reaction"}
                  aria-pressed={Boolean(state?.reactedByMe)}
                  className="rounded-full border px-2 aria-pressed:bg-blue-100"
                  onClick={() => update({ noteId: note.id, reaction: key, active: !state?.reactedByMe })}
                >
                  {glyph} {state?.count || ""}
                </button>
              );
            })}
          </div>
        )}
        {canPost && note.mine && !note.deleted && (
          <div className="my-2 flex flex-wrap items-center gap-3">
            <button
              onClick={() => {
                setEditing(note.id);
                setEditText(note.body);
              }}
            >
              Edit
            </button>
            {deleting === note.id ? (
              <>
                <button
                  disabled={sending}
                  onClick={() => update({ action: "delete", noteId: note.id, revision: note.revision })}
                >
                  Confirm delete
                </button>
                <button onClick={() => setDeleting(null)}>Cancel</button>
              </>
            ) : (
              <button onClick={() => setDeleting(note.id)}>Delete</button>
            )}
          </div>
        )}
        {canPost && !note.deleted && !note.parent && (
          <button onClick={() => setParent(note.id)}>Reply</button>
        )}
      </DiscussionUpdate>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col text-sm">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {tab === "Files" && (
          <section className="space-y-3">
            {assets.map(preview)}
            {!assets.length && <p>No record attachments yet.</p>}
            {canPost && (
              <label className="inline-flex cursor-pointer items-center gap-2 rounded border px-3 py-2">
                <Paperclip size={16} />
                Upload file
                <input
                  aria-label="Upload record file"
                  className="sr-only"
                  type="file"
                  disabled={sending}
                  onChange={(e) => {
                    upload(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
            )}
          </section>
        )}
        {tab === "Activity" && (
          <ul className="divide-y">
            {[
              ...(notes || []).map((n) => ({
                id: "note" + n.id,
                at: n.editedAt || n.createdAt,
                person: n.author,
                action: n.deleted
                  ? "Deleted an update"
                  : n.editedAt
                    ? "Edited an update"
                    : n.parent
                      ? "Posted a reply"
                      : "Posted an update",
              })),
              ...files.map((f) => ({
                id: "file" + f.id,
                at: f.createdAt,
                person: f.author,
                action: "Attached " + f.filename,
              })),
            ]
              .sort((a, b) => new Date(b.at) - new Date(a.at))
              .map((e) => (
                <li key={e.id} className="py-2">
                  <strong>{e.person || "Team member"}</strong> · {e.action}
                  <p className="text-xs text-slate-500">{new Date(e.at).toLocaleString()}</p>
                </li>
              ))}
            {!notes?.length && !files.length && <li>No discussion activity yet.</li>}
          </ul>
        )}
        {tab === "Updates" && (
          <>
            {notes === null && !error && <p>Loading updates…</p>}
            {Boolean(notes?.length) && (
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <span>{resolved ? "Discussion resolved" : "Open discussion"}</span>
                {canPost && (
                  <button
                    disabled={sending}
                    onClick={() => update({ action: "resolve", resolved: !resolved })}
                  >
                    {resolved ? "Reopen" : "Resolve"}
                  </button>
                )}
              </div>
            )}
            {notes?.length === 0 && (
              <p className="py-10 text-center text-sm text-slate-500">
                No updates yet. Start the discussion with context, a decision, or a question.
              </p>
            )}
            {notes
              ?.filter((note) => !note.parent)
              .map((note) => (
                <div key={note.id} className="space-y-4 border-b border-slate-200 py-4 last:border-0">
                  {message(note)}
                  {notes.filter((reply) => reply.parent === note.id).map(message)}
                </div>
              ))}
          </>
        )}
        {pickFile && (
          <FilePicker
            inline
            onClose={() => setPickFile(false)}
            onChoose={(file) =>
              setBody((current) => (current + " " + fileReferenceMarkdown(file)).trimStart())
            }
          />
        )}
        {error && (
          <p role="alert" className="rounded bg-red-50 p-3 text-red-700">
            {error}
          </p>
        )}
      </div>
      {tab === "Updates" && canPost && notes && (
        <footer className="relative border-t border-slate-200 p-4">
          {attachments.map((id) => (
            <button
              type="button"
              key={id}
              onClick={() => setAttachments((list) => list.filter((x) => x !== id))}
            >
              Attached · {files.find((f) => f.id === id)?.filename} ×
            </button>
          ))}
          {parent && (
            <p>
              Replying to “{notes.find((note) => note.id === parent)?.body.slice(0, 60)}”{" "}
              <button type="button" onClick={() => setParent(null)}>
                Cancel reply
              </button>
            </p>
          )}
          {matches.length > 0 && (
            <div
              aria-label="Mention suggestions"
              className="absolute bottom-full left-4 z-10 mb-1 grid max-h-56 w-72 overflow-y-auto rounded-lg border bg-white p-2 shadow-xl"
            >
              {matches.map((person) => (
                <button
                  type="button"
                  className="px-2 py-1 text-left hover:bg-blue-50"
                  aria-label={person.displayName}
                  key={person.id}
                  onClick={() => choose(person)}
                >
                  <span className="flex items-center gap-2">
                    <PersonAvatar person={{ label: person.displayName }} size={26} />
                    {person.displayName}
                  </span>
                </button>
              ))}
            </div>
          )}
          <DiscussionComposer
            message={body}
            setMessage={setBody}
            onChange={setBody}
            editorRef={editor}
            editorLabel="Write an update"
            maxLength={4000}
            sending={sending}
            replyTo={parent}
            upload={upload}
            post={post}
            onMention={() => {
              setBody((v) => (v.trimEnd() + " @").trimStart());
              editor.current?.focus();
            }}
            extraActions={
              <button
                type="button"
                aria-label="Reference a file"
                title="Reference a file"
                onClick={() => setPickFile(!pickFile)}
              >
                Files
              </button>
            }
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              if (e.metaKey || e.ctrlKey) {
                e.preventDefault();
                if (body.trim() && !sending) post();
              } else if (matches[0] && !e.shiftKey) {
                e.preventDefault();
                choose(matches[0]);
              }
            }}
          />
        </footer>
      )}
    </div>
  );
}

export default function AccountingInspector({ record, realm, writable, onClose, children }) {
  const dialog = useRef(null);
  const [tab, setTab] = useState("Updates");
  const [counts, setCounts] = useState({ updates: 0, files: 0, participants: [] });
  const discussionTab = ["Updates", "Activity", "Files"].includes(tab);
  const title = record.displayName || record.name || record.docNumber || "QBO " + record.qboId;
  useEffect(() => {
    const previous = document.activeElement;
    dialog.current?.focus();
    return () => previous?.focus?.({ preventScroll: true });
  }, []);
  return createPortal(
    <DiscussionDrawer
      panelRef={dialog}
      tabIndex={-1}
      role="dialog"
      aria-label="Accounting record"
      className="accounting-inspector"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !document.querySelector("[data-work-flow-popover]")) onClose();
      }}
    >
      <header className="flex items-center gap-3 px-5 py-4">
        <button
          onClick={onClose}
          aria-label="Close record"
          className="rounded-md p-2 text-[#676879] hover:bg-[#f5f6f8]"
        >
          <X className="size-4" />
        </button>
        <h2 className="min-w-0 flex-1 truncate text-xl font-semibold" title={title}>
          {title}
        </h2>
        <span className="flex -space-x-2">
          {counts.participants.slice(0, 3).map((label) => (
            <PersonAvatar key={label} person={{ label }} size={28} />
          ))}
        </span>
      </header>
      <DiscussionTabs
        tabs={typeof children === "function" ? ["Updates", "Activity", "Files", "Record", "Line items", "Job link", "Receipts", "Review notes", "Source"] : ["Updates", "Activity", "Files", "Record"]}
        active={tab}
        onChange={setTab}
        updateCount={counts.updates}
        fileCount={counts.files}
        layoutId="accounting-thread-tab"
      />
      <div hidden={!discussionTab} className="min-h-0 flex-1">
        <Discussion
          tab={tab}
          onCounts={setCounts}
          initialUpdate={record.updateId}
          target={{ realm: record.realmId || realm, type: record.entityType, id: String(record.qboId) }}
          writable={writable}
        />
      </div>
      <div hidden={discussionTab} className="min-h-0 flex-1 overflow-y-auto">
        {typeof children === "function" ? children(tab) : children || (
          <section className="p-5">
            <h3>{record.displayName || record.name || record.docNumber || record.qboId}</h3>
            <dl className="divide-y">
              {Object.entries(record)
                .filter(([key, value]) => value != null && !["openUpdates", "updateId"].includes(key))
                .map(([key, value]) => (
                  <div key={key} className="flex justify-between gap-4 py-2 text-sm">
                    <dt>{key.replace(/([A-Z])/g, " $1")}</dt>
                    <dd>
                      {typeof value === "object" ? (
                        <details>
                          <summary>View details</summary>
                          <pre className="whitespace-pre-wrap break-all">
                            {JSON.stringify(value, null, 2)}
                          </pre>
                        </details>
                      ) : (
                        String(value)
                      )}
                    </dd>
                  </div>
                ))}
            </dl>
          </section>
        )}
      </div>
    </DiscussionDrawer>,
    document.body,
  );
}
