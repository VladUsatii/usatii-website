"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChevronDown, Files, KanbanSquare, Paperclip, Plus, ScanSearch, Users } from "lucide-react";
import FilePicker, { FileDialog, filesRequest } from "@/components/files/FilePicker";
import { fileReferenceMarkdown } from "@/lib/files/references";
import { useDismissibleLayer } from "@/components/dashboard/useDismissibleLayer";
import { AI_INTEGRATION_SCOPES, AI_WORKSPACE_SCOPES, canUseAiWorkspaceScope } from "@/lib/ai/workspace-scope";

const references = [
  { key: "files", label: "Link a file", icon: Files },
  { key: "workflow", page: "workflow", label: "Link a Work record", icon: KanbanSquare },
  { key: "customer", page: "customers", label: "Link a customer", icon: Users },
];

const integrationIcons = {
  monday: "ai-context-monday.png",
  quo: "ai-context-quo.png",
  voipms: "ai-context-voipms.png",
  adp: "adp-logo.svg",
  quickbooks: "ai-context-quickbooks.png",
  "google-calendar": "ai-context-google-calendar.svg",
  gmail: "ai-context-gmail.png",
  paypal: "ai-context-paypal.png",
};

function ScopeIcon({ section, tabs }) {
  const file = integrationIcons[section];
  if (file) return <Image src={`/images/brand/${file}`} width={17} height={17} alt="" unoptimized className="size-[17px] shrink-0 object-contain"/>;
  const Icon = tabs.find(tab => tab.id === section)?.icon || ScanSearch;
  return <Icon size={16} aria-hidden="true" className="shrink-0"/>;
}

export function WorkspaceScope({ scope, onChange, tabs = [], pages, disabled }) {
  const [open, setOpen] = useState(false);
  const dismiss = useCallback(() => setOpen(false), [setOpen]);
  const layer = useDismissibleLayer(open, dismiss);
  const access = pages || Object.fromEntries(tabs.map(tab => [tab.id, { view: true }]));
  const integrations = Object.keys(AI_INTEGRATION_SCOPES);
  const sections = ["workspace", ...integrations, ...tabs.map(tab => tab.id)]
    .filter((section, index, options) => options.indexOf(section) === index && canUseAiWorkspaceScope(section, access));
  return <div ref={layer} className="ai-scope">
    <button type="button" className="ai-scope-trigger" aria-label="AI context section" aria-expanded={open}
      disabled={disabled} onClick={() => setOpen(value => !value)}>
      <ScopeIcon section={scope} tabs={tabs}/>{AI_WORKSPACE_SCOPES[scope] || AI_WORKSPACE_SCOPES.workspace}<ChevronDown size={13}/>
    </button>
    <AnimatePresence>{open && <UpMenu label="AI context section">
      {sections.map(section => <button type="button" key={section} aria-pressed={scope === section} onClick={() => {
        onChange(section);
        dismiss();
      }}><ScopeIcon section={section} tabs={tabs}/>{AI_WORKSPACE_SCOPES[section]}</button>)}
    </UpMenu>}</AnimatePresence>
  </div>;
}

function UpMenu({ children, label }) {
  const reduced = useReducedMotion();
  return <motion.div role="group" aria-label={label} className="ai-composer-menu"
    initial={{ opacity: 0, y: reduced ? 0 : 8 }} animate={{ opacity: 1, y: 0 }}
    exit={{ opacity: 0, y: reduced ? 0 : 6 }} transition={{ duration: reduced ? 0 : .15 }}>
    {children}
  </motion.div>;
}

function RecordPicker({ type, onClose, onChoose }) {
  const title = references.find(entry => entry.key === type).label;
  const [query, setQuery] = useState("");
  const [records, setRecords] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams({ action: "references", target: type, q: query });
        const result = await filesRequest("/api/dashboard/files?" + params, { signal: controller.signal });
        if (!controller.signal.aborted) setRecords(result.destinations);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause.message);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [type, query]);
  return <FileDialog title={title} onClose={onClose}>
    <div className="flex min-h-0 flex-col gap-3 p-4">
      <input aria-label="Search records" placeholder="Search by name" value={query}
        onChange={event => setQuery(event.target.value)} className="rounded-lg border px-3 py-2 text-sm"/>
      <div className="min-h-20 overflow-y-auto" aria-busy={loading}>
        {error ? <p role="alert" className="p-2 text-sm text-rose-700">{error}</p> : null}
        {loading ? <p className="p-2 text-sm text-slate-500">Searching…</p> : null}
        {!loading && !error && !records.length ? <p className="p-2 text-sm text-slate-500">No matching records.</p> : null}
        {!loading && !error && records.map(record => <button key={record.id} type="button" className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-neutral-100"
          onClick={() => { onChoose(`[${String(record.label).replace(/[\[\]\r\n]/g, " ")}](${record.href})`); onClose(); }}>
          {record.label}{record.detail ? <span className="block text-xs text-slate-500">{record.detail}</span> : null}
        </button>)}
      </div>
    </div>
  </FileDialog>;
}

export function ComposerAddMenu({ disabled, allowImages, canUploadImages, canUploadDocuments, onFiles, onReference, tabs = [] }) {
  const [open, setOpen] = useState(false);
  const [picker, setPicker] = useState("");
  const input = useRef(null);
  const dismiss = useCallback(() => setOpen(false), [setOpen]);
  const closePicker = useCallback(() => setPicker(""), []);
  const layer = useDismissibleLayer(open, dismiss);
  return <div ref={layer} className="relative">
    <button type="button" className="ai-attach-button rounded-lg hover:bg-neutral-100 disabled:opacity-40" aria-label="Add files or records"
      disabled={disabled} aria-expanded={open} onClick={() => setOpen(value => !value)}><Plus size={21}/></button>
    <input ref={input} type="file" aria-label="Upload files" hidden multiple
      accept={[canUploadDocuments && ".pdf,.docx,.xlsx,.txt,.csv", allowImages && canUploadImages && "image/jpeg,image/png,image/webp"].filter(Boolean).join(",")}
      onChange={event => { onFiles(event.target.files); event.target.value = ""; }}/>
    <AnimatePresence>{open && <UpMenu label="Add files or records">
      <button type="button" disabled={!canUploadDocuments && !canUploadImages} onClick={() => { input.current?.click(); dismiss(); }}><Paperclip size={16}/>Upload files</button>
      {references.filter(entry => !entry.page || tabs.some(tab => tab.id === entry.page)).map(({ key, label, icon: Icon }) =>
        <button key={key} type="button" onClick={() => { setPicker(key); dismiss(); }}><Icon size={16}/>{label}</button>)}
    </UpMenu>}</AnimatePresence>
    {picker === "files" ? <FilePicker title="Link a file" onClose={closePicker} onChoose={file => onReference(fileReferenceMarkdown(file))}/> : null}
    {picker && picker !== "files" ? <RecordPicker type={picker} onClose={closePicker} onChoose={onReference}/> : null}
  </div>;
}
