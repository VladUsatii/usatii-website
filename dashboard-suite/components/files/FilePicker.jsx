"use client";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { createPortal } from "react-dom";
import { fileEndpoint, fileReferenceMarkdown } from "@/lib/files/references";
import SharedFile from "./SharedFile";
export async function filesRequest(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers } });
  const payload = await response.json();
  if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : payload.error?.message || "Unable to load files.");
  return payload.data;
}
export function FileDialog({ title, onClose, children, closeLabel = "Close" }) {
  const root = useRef(null), reduced = useReducedMotion();
  useEffect(() => {
    const previous = document.activeElement;
    root.current?.querySelector("input,button,[href]")?.focus();
    const key = event => {
      if (event.key === "Escape") { event.stopPropagation(); onClose(); }
      if (event.key !== "Tab") return;
      const nodes = [...root.current.querySelectorAll('button:not([disabled]),input,select,a[href],textarea,[tabindex="0"]')];
      const first = nodes[0], last = nodes.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("keydown", key, true); previous?.focus?.(); };
  }, [onClose]);
  return createPortal(<div className="fixed inset-0 z-[220] flex items-center justify-center bg-slate-950/30 p-4 backdrop-blur-sm" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><motion.section ref={root} role="dialog" aria-modal="true" aria-label={title} initial={{ opacity: 0, y: reduced ? 0 : 14, scale: reduced ? 1 : .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: "spring", stiffness: 380, damping: 32 }} className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/80 bg-white text-slate-950 shadow-2xl"><header className="flex items-center justify-between border-b border-slate-100 px-6 py-5"><h2 className="text-lg font-semibold tracking-tight text-slate-900">{title}</h2><button onClick={onClose} aria-label={closeLabel} className="text-sm text-slate-500 hover:text-slate-900">Close</button></header>{children}</motion.section></div>, document.body);
}
export default function FilePicker({ onClose, onChoose, target, title = "Attach existing file", inline = false, libraryOnly = false }) {
  const [query, setQuery] = useState(""), [source, setSource] = useState(libraryOnly ? "library" : "all"), [files, setFiles] = useState([]), [page, setPage] = useState(0), [more, setMore] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setBusy(true); setError("");
      try { const data = await filesRequest(`/api/dashboard/files?q=${encodeURIComponent(query)}&source=${source}&page=${page}`, { signal: controller.signal }); if (!controller.signal.aborted) { setFiles(current => page ? [...current, ...data.files.filter(file => (!libraryOnly || !file.private) && !current.some(entry => entry.ref === file.ref))] : data.files.filter(file => !libraryOnly || !file.private)); setMore(data.hasMore); } }
      catch (cause) { if (!controller.signal.aborted) setError(cause.message); }
      finally { if (!controller.signal.aborted) setBusy(false); }
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, source, page, libraryOnly]);
  async function choose(file) {
    setBusy(true); setError("");
    try { const result = target ? await filesRequest("/api/dashboard/files", { method: "POST", body: JSON.stringify({ ref: file.ref, ...target }) }) : file; await onChoose?.(result, file); onClose(); }
    catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  const content = <><div className="space-y-3 border-b border-slate-100 px-6 py-4"><input aria-label="Search existing files" placeholder="Find a file by name" value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-slate-500" /><div className="flex flex-wrap gap-2">{[["all","All files"],["library","Library"],["customer","Customers"],["workflow","Work Flow"]].filter(([id]) => !libraryOnly || id === "library").map(([id,label]) => <button key={id} aria-pressed={source === id} onClick={() => { setSource(id); setPage(0); }} className={`rounded-md px-3 py-1.5 text-xs ${source === id ? "bg-slate-900 text-white" : "text-slate-500 hover:bg-slate-100"}`}>{label}</button>)}</div></div><div className="min-h-48 overflow-y-auto px-6 py-2" aria-busy={busy}>{files.map(file => <div key={file.ref} className="flex items-center gap-4 border-b border-slate-100 py-3 last:border-0"><div className="min-w-0 flex-1"><SharedFile file={file} compact anchoredPreview={inline} /><p className="mt-1 truncate text-xs text-slate-500">{file.author} · {file.location} · {file.createdAt ? new Date(file.createdAt).toLocaleDateString() : ""}</p></div><button disabled={busy} onClick={() => choose(file)} className="rounded-md bg-slate-100 px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-200 disabled:opacity-40">{target ? "Attach" : "Select"}</button></div>)}{busy && <p className="py-4 text-sm text-slate-500">Loading…</p>}{!busy && !files.length && !error && <p className="py-8 text-sm text-slate-500">No matching files. Try another name or source.</p>}{error && <p role="alert" className="py-3 text-sm text-rose-700">{error}</p>}{more && <button disabled={busy} onClick={() => setPage(page + 1)} className="my-4 text-sm text-slate-600">Load more files</button>}</div></>;
  if (inline) return <><div className="flex items-center justify-between border-b border-slate-100 px-3 py-2 text-sm font-medium"><span>{title}</span><button type="button" onClick={onClose} className="text-slate-600">Back</button></div>{content}</>;
  return <FileDialog title={title} onClose={onClose}>{content}</FileDialog>;
}
export function UsedInDialog({ file, onClose }) {
  const [data, setData] = useState(null), [error,setError] = useState("");
  useEffect(() => { const controller = new AbortController(); filesRequest(`${fileEndpoint(file.ref)}?action=usage`, { signal: controller.signal }).then(setData).catch(cause => { if (!controller.signal.aborted) setError(cause.message); }); return () => controller.abort(); }, [file.ref]);
  return <FileDialog title={`Used in · ${file.name}`} onClose={onClose}><div className="overflow-y-auto px-6 py-3">{data?.locations.map(location => <a key={location.id} href={location.href} className="block border-b border-slate-100 py-4 last:border-0"><span className="block text-sm font-medium text-slate-900">{location.label}</span><span className="mt-1 block text-xs text-slate-500">{location.detail}</span></a>)}{!data && !error && <p className="py-6 text-sm text-slate-500">Finding connections…</p>}{data && !data.locations.length && <p className="py-6 text-sm text-slate-500">No other accessible connections.</p>}{error && <p role="alert" className="py-4 text-sm text-rose-700">{error}</p>}<p className="py-4 text-xs text-slate-400">Only locations you have permission to view are shown.</p></div></FileDialog>;
}
export function AttachElsewhereDialog({ file, onClose }) {
  const [target,setTarget] = useState("workflow"), [query,setQuery] = useState(""), [destinations,setDestinations] = useState([]), [selected,setSelected] = useState(null), [columnId,setColumnId] = useState(""), [kind,setKind] = useState("job_document"), [busy,setBusy] = useState(false), [error,setError] = useState("");
  useEffect(() => { const controller = new AbortController(); const timer = setTimeout(() => { filesRequest(`/api/dashboard/files?action=destinations&target=${target}&q=${encodeURIComponent(query)}`, { signal: controller.signal }).then(data => setDestinations(data.destinations)).catch(cause => { if (!controller.signal.aborted) setError(cause.message); }); },180); return () => { clearTimeout(timer); controller.abort(); }; }, [query,target]);
  async function attach() { setBusy(true); setError(""); try { await filesRequest("/api/dashboard/files", { method:"POST",body:JSON.stringify({ ref:file.ref,target,...(target === "workflow" ? {itemId:selected.id,columnId:columnId || null} : target === "customer" ? {customerId:selected.id,kind} : {folderId:selected.id || null}) }) }); window.dispatchEvent(new CustomEvent("files:attached",{detail:{itemId:target==="workflow"?selected.id:null}})); onClose(); } catch(cause) { setError(cause.message); } finally {setBusy(false);} }
  return <FileDialog title={`Attach · ${file.name}`} onClose={onClose}><div className="space-y-4 overflow-y-auto p-6"><label className="block text-sm">Destination<select value={target} onChange={event=>{setTarget(event.target.value);setSelected(null);setColumnId("");setError("");}} className="mt-1 w-full rounded-lg border border-slate-200 p-2"><option value="workflow">Work Flow row</option><option value="customer">Customer</option><option value="library">Library folder</option></select></label><input aria-label="Find destination" placeholder="Search destinations" value={query} onChange={event=>{setQuery(event.target.value);setSelected(null);}} className="w-full rounded-lg border border-slate-200 p-2 text-sm" /><div className="max-h-52 overflow-auto">{destinations.map(destination=><button key={destination.id} aria-pressed={selected?.id===destination.id} onClick={()=>{setSelected(destination);setColumnId("");}} className={`block w-full rounded-md px-3 py-2 text-left text-sm ${selected?.id===destination.id ? "bg-slate-100" : "hover:bg-slate-50"}`}>{destination.label}<span className="block text-xs text-slate-500">{destination.detail}</span></button>)}</div>{selected && target==="workflow" && <label className="block text-sm">Files column for this row<select value={columnId} onChange={event=>setColumnId(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 p-2"><option value="">Item files (no column)</option>{selected.columns?.map(column=><option key={column.id} value={column.id}>{column.label}</option>)}</select></label>}{selected && target==="customer" && <label className="block text-sm">Customer section<select value={kind} onChange={event=>setKind(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 p-2">{[["job_document","Documents"],["photo","Photos"],["proposal","Proposal"],["agreement","Agreement"],["inspection","Inspection"],["presentation","Presentations"],["signatures","Signatures"]].map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>}{error&&<p role="alert" className="text-sm text-rose-700">{error}</p>}<button disabled={!selected||busy} onClick={attach} className="w-full rounded-lg bg-slate-900 py-2.5 text-sm font-medium text-white disabled:opacity-40">{busy?"Attaching…":`Attach${selected?` to ${selected.label}`:""}`}</button></div></FileDialog>;
}
export function FileSlashPicker({ value, onChange }) {
  const [open,setOpen] = useState(false);
  const command = /(?:^|\s)\/file(?:\s+[^\n]*)?$/.test(value || "");
  return <><AnimatePresence>{command && <motion.button type="button" initial={{opacity:0,y:4}} animate={{opacity:1,y:0}} onClick={()=>setOpen(true)} className="my-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm text-slate-600 shadow-sm">Choose a file to reference</motion.button>}</AnimatePresence>{open&&<FilePicker title="Reference a file" onClose={()=>setOpen(false)} onChoose={file=>onChange(String(value).replace(/\/file(?:\s+[^\n]*)?$/,fileReferenceMarkdown(file)+" "))}/>}</>;
}
