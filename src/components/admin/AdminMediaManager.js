"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft, Check, ChevronRight, Cloud, Copy, Download, File, FileAudio, FileImage,
  FileText, FileVideo, Folder, LoaderCircle, MoreHorizontal, Move, RefreshCw, Search,
  Trash2, Upload, X,
} from "lucide-react";

function formatBytes(value) {
  const bytes = Number(value || 0);
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / (1024 ** index)).toFixed(index ? 1 : 0)} ${units[index]}`;
}

function formatDate(value) {
  return value ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—";
}

function kindFor(name, contentType = "") {
  const type = contentType.toLowerCase();
  const ext = name.split(".").pop()?.toLowerCase();
  if (type.startsWith("image/") || ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif"].includes(ext)) return "image";
  if (type.startsWith("video/") || ["mp4", "mov", "webm", "m4v"].includes(ext)) return "video";
  if (type.startsWith("audio/") || ["mp3", "wav", "ogg", "m4a"].includes(ext)) return "audio";
  if (type === "application/pdf" || ext === "pdf") return "pdf";
  if (type.startsWith("text/") || ["txt", "md", "json", "csv", "xml"].includes(ext)) return "text";
  return "file";
}

const kindIcons = { image: FileImage, video: FileVideo, audio: FileAudio, pdf: FileText, text: FileText, file: File };

async function api(url, options) {
  const response = await fetch(url, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.ok === false) throw new Error(body.error || "The media request failed.");
  return body;
}

function Modal({ title, children, onClose }) {
  const reduce = useReducedMotion();
  return <motion.div initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:reduce?0:.14}} className="fixed inset-0 z-[100] grid place-items-center bg-slate-950/40 p-4 backdrop-blur-sm" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <motion.section initial={{opacity:0,y:reduce?0:5}} animate={{opacity:1,y:0}} exit={{opacity:0,y:reduce?0:5}} transition={{duration:reduce?0:.14}} role="dialog" aria-modal="true" aria-label={title} className="w-full max-w-lg rounded-lg border border-slate-200 bg-white p-3 shadow-2xl">
      <div className="flex items-center justify-between gap-4"><h2 className="text-lg font-bold text-slate-950">{title}</h2><button type="button" onClick={onClose} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button></div>
      {children}
    </motion.section>
  </motion.div>;
}

export default function AdminMediaManager() {
  const [employeeRevision, setEmployeeRevision] = useState(0);
  const [prefix, setPrefix] = useState("");
  const [query, setQuery] = useState("");
  const [data, setData] = useState({ folders: [], objects: [], nextCursor: "", bucket: "" });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);
  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const fileInput = useRef(null);

  const load = useCallback(async ({ append = false, cursor = "" } = {}) => {
    setLoading(true); setError("");
    try {
      const params = new URLSearchParams({ prefix, limit: "100" });
      if (query.trim()) params.set("query", query.trim());
      if (cursor) params.set("cursor", cursor);
      const next = await api(`/api/admin/media?${params}`);
      setData((current) => ({ ...next, objects: append ? [...current.objects, ...next.objects] : next.objects, folders: append ? current.folders : next.folders }));
    } catch (requestError) { setError(requestError.message); }
    finally { setLoading(false); }
  }, [prefix, query]);

  useEffect(() => { const timer = setTimeout(() => load(), 250); return () => clearTimeout(timer); }, [load]);

  async function inspect(object) {
    setSelected({ ...object, loading: true });
    try { const result = await api(`/api/admin/media?key=${encodeURIComponent(object.key)}`); setSelected(result.object); }
    catch (requestError) { setError(requestError.message); setSelected(null); }
  }

  async function uploadFile(file, key, overwrite) {
    setBusy(true); setError("");
    try {
      const presigned = await api("/api/admin/media", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "presign-upload", key, contentType: file.type || "application/octet-stream", size: file.size, overwrite }) });
      const upload = await fetch(presigned.result.uploadUrl, { method: "PUT", headers: { "Content-Type": presigned.result.contentType }, body: file });
      if (!upload.ok) throw new Error(`R2 rejected the upload (${upload.status}).`);
      await api("/api/admin/media", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "complete-upload", key, size: file.size }) });
      setEmployeeRevision((value) => value + 1);
      setModal(null); setNotice(`${file.name} uploaded.`); await load();
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  }

  async function copyOrMove(destinationKey, moveObject, overwrite) {
    setBusy(true); setError("");
    try {
      await api("/api/admin/media", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: moveObject ? "move" : "copy", sourceKey: modal.object.key, destinationKey, overwrite }) });
      setEmployeeRevision((value) => value + 1);
      setModal(null); setSelected(null); setNotice(moveObject ? "Object moved." : "Object copied."); await load();
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  }

  async function removeObject() {
    setBusy(true); setError("");
    try {
      await api("/api/admin/media", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: modal.object.key }) });
      setEmployeeRevision((value) => value + 1);
      setModal(null); setSelected(null); setNotice("Object deleted from R2."); await load();
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  }

  const segments = prefix.replace(/\/$/, "").split("/").filter(Boolean);
  return <div className="space-y-4">
    <section className="overflow-hidden rounded-lg border border-slate-200 bg-white ">
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 p-4">
        <div className="mr-auto flex min-w-0 items-center gap-2">
          <span className="grid h-5 w-5 shrink-0 place-items-center rounded-md bg-transparent text-neutral-400"><Cloud className="h-4 w-4" /></span>
          <div className="min-w-0"><h1 className="truncate text-base font-bold text-slate-950">R2 Media</h1><p className="truncate text-xs text-slate-500">{data.bucket || "Cloud storage"}</p></div>
        </div>
        <label className="flex min-w-[220px] flex-1 items-center gap-2 rounded-md border border-slate-200 bg-transparent px-2 py-0 md:max-w-xs"><Search className="h-4 w-4 text-slate-400"/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search this folder" className="min-w-0 flex-1 bg-transparent text-sm outline-none" /></label>
        <button type="button" onClick={() => load()} className="rounded-md border border-slate-200 p-2.5 text-slate-600 hover:bg-slate-50" aria-label="Refresh"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /></button>
        <button type="button" onClick={() => fileInput.current?.click()} className="inline-flex items-center gap-2 rounded-md bg-slate-950 px-4 py-1.5 text-sm font-semibold text-white hover:bg-slate-800"><Upload className="h-4 w-4"/>Upload</button>
        <input ref={fileInput} type="file" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) setModal({ type: "upload", file, key: `${prefix}${file.name}` }); event.target.value = ""; }} />
      </div>

      <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-100 px-4 py-2 text-sm">
        <button onClick={() => { setPrefix(""); setSelected(null); }} className="rounded-lg px-2 py-1 font-semibold text-slate-700 hover:bg-slate-100">Bucket</button>
        {segments.map((segment, index) => <span key={`${segment}-${index}`} className="flex items-center gap-1"><ChevronRight className="h-3.5 w-3.5 text-slate-400"/><button onClick={() => { setPrefix(`${segments.slice(0, index + 1).join("/")}/`); setSelected(null); }} className="rounded-lg px-2 py-1 text-slate-600 hover:bg-slate-100">{segment}</button></span>)}
      </div>

      {notice && <div className="mx-4 mt-4 flex items-center justify-between rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800"><span className="flex items-center gap-2"><Check className="h-4 w-4"/>{notice}</span><button onClick={() => setNotice("")}><X className="h-4 w-4"/></button></div>}
      {error && <div className="mx-4 mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      <div className="grid min-h-[480px] lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 border-slate-200 lg:border-r">
          {prefix && !query && <button onClick={() => { const parent = segments.slice(0, -1); setPrefix(parent.length ? `${parent.join("/")}/` : ""); setSelected(null); }} className="m-3 inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100"><ArrowLeft className="h-4 w-4"/>Up one level</button>}
          <div className="divide-y divide-slate-100">
            {data.folders.map((folder) => <button key={folder.key} onClick={() => { setPrefix(folder.key); setQuery(""); setSelected(null); }} className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-4 py-1.5 text-left hover:bg-slate-50"><span className="grid h-5 w-5 place-items-center rounded-lg bg-transparent text-neutral-400"><Folder className="h-4 w-4"/></span><span className="truncate text-sm font-semibold text-slate-800">{folder.name}</span><ChevronRight className="h-4 w-4 text-slate-400"/></button>)}
            {data.objects.map((object) => { const Icon = kindIcons[kindFor(object.name)]; return <button key={object.key} onClick={() => inspect(object)} className={`grid w-full grid-cols-[auto_minmax(0,1fr)_100px_150px_auto] items-center gap-3 px-4 py-1.5 text-left hover:bg-slate-50 max-md:grid-cols-[auto_minmax(0,1fr)_auto] ${selected?.key === object.key ? "bg-[#D1B064]/10" : ""}`}><span className="grid h-5 w-5 place-items-center rounded-lg bg-transparent text-neutral-500"><Icon className="h-4 w-4"/></span><span className="min-w-0"><span className="block truncate text-sm font-semibold text-slate-800">{object.name}</span><span className="hidden truncate text-xs text-slate-400 md:block">{object.key}</span></span><span className="text-xs text-slate-500 max-md:hidden">{formatBytes(object.size)}</span><span className="text-xs text-slate-500 max-md:hidden">{formatDate(object.lastModified)}</span><MoreHorizontal className="h-4 w-4 text-slate-400"/></button>; })}
          </div>
          {!loading && !data.folders.length && !data.objects.length && <div className="grid place-items-center px-6 py-20 text-center"><Folder className="mb-3 h-8 w-8 text-slate-300"/><p className="font-semibold text-slate-700">{query ? "No matching objects" : "This folder is empty"}</p><p className="mt-1 text-sm text-slate-500">{query ? "Try a different search." : "Upload a file to create the first object."}</p></div>}
          {loading && !data.objects.length && <div className="grid place-items-center py-20"><LoaderCircle className="h-6 w-6 animate-spin text-slate-400"/></div>}
          {data.nextCursor && <div className="p-4 text-center"><button onClick={() => load({ append: true, cursor: data.nextCursor })} disabled={loading} className="rounded-md border border-slate-200 px-4 py-2 text-sm font-semibold hover:bg-slate-50">Load more</button></div>}
        </div>

        <aside className="hidden p-4 lg:block">
          {!selected ? <div className="grid h-full place-items-center text-center"><div><FileImage className="mx-auto h-8 w-8 text-slate-300"/><p className="mt-3 text-sm font-semibold text-slate-700">Select an object</p><p className="mt-1 text-xs text-slate-500">Preview it and manage its R2 key.</p></div></div> : selected.loading ? <div className="grid h-full place-items-center"><LoaderCircle className="h-6 w-6 animate-spin text-slate-400"/></div> : <ObjectInspector object={selected} onCopy={() => setModal({ type: "copy", object: selected })} onMove={() => setModal({ type: "move", object: selected })} onDelete={() => setModal({ type: "delete", object: selected })}/>}
        </aside>
      </div>
      {selected && <div className="border-t border-slate-200 p-4 lg:hidden">{selected.loading ? <div className="grid place-items-center py-12"><LoaderCircle className="h-6 w-6 animate-spin text-slate-400"/></div> : <ObjectInspector object={selected} onCopy={() => setModal({ type: "copy", object: selected })} onMove={() => setModal({ type: "move", object: selected })} onDelete={() => setModal({ type: "delete", object: selected })}/>}</div>}
    </section>

    <AnimatePresence>{modal?.type === "upload" && <UploadModal key="upload" modal={modal} busy={busy} onClose={() => setModal(null)} onSubmit={uploadFile}/>}
    {(modal?.type === "copy" || modal?.type === "move") && <DestinationModal key={modal.type} modal={modal} busy={busy} onClose={() => setModal(null)} onSubmit={copyOrMove}/>}
    {modal?.type === "delete" && <DeleteModal key="delete" modal={modal} busy={busy} onClose={() => setModal(null)} onSubmit={removeObject}/>}</AnimatePresence>
  </div>;
}

function ObjectInspector({ object, onCopy, onMove, onDelete }) {
  const kind = kindFor(object.name, object.contentType);
  return <div className="space-y-4"><div className="grid min-h-48 place-items-center overflow-hidden rounded-md bg-slate-100">{kind === "image" ? <img src={object.previewUrl} alt="" className="max-h-64 w-full object-contain"/> : kind === "video" ? <video src={object.previewUrl} controls className="max-h-64 w-full"/> : kind === "audio" ? <audio src={object.previewUrl} controls className="w-[90%]"/> : kind === "pdf" ? <iframe src={object.previewUrl} title={object.name} className="h-64 w-full"/> : (() => { const Icon = kindIcons[kind]; return <Icon className="h-12 w-12 text-slate-300"/>; })()}</div><div><h2 className="break-words font-bold text-slate-950">{object.name}</h2><p className="mt-1 break-all text-xs leading-5 text-slate-500">{object.key}</p></div><dl className="grid grid-cols-2 gap-3 text-xs"><div><dt className="text-slate-400">Size</dt><dd className="mt-1 font-semibold text-slate-700">{formatBytes(object.size)}</dd></div><div><dt className="text-slate-400">Modified</dt><dd className="mt-1 font-semibold text-slate-700">{formatDate(object.lastModified)}</dd></div><div className="col-span-2"><dt className="text-slate-400">Content type</dt><dd className="mt-1 font-semibold text-slate-700">{object.contentType}</dd></div></dl><div className="grid grid-cols-2 gap-2"><a href={object.downloadUrl} className="inline-flex items-center justify-center gap-2 rounded-md bg-slate-950 px-3 py-2 text-sm font-semibold text-white"><Download className="h-4 w-4"/>Download</a><button onClick={onCopy} className="inline-flex items-center justify-center gap-2 rounded-md border border-slate-200 px-3 py-2 text-sm font-semibold"><Copy className="h-4 w-4"/>Copy</button><button onClick={onMove} className="inline-flex items-center justify-center gap-2 rounded-md border border-slate-200 px-3 py-2 text-sm font-semibold"><Move className="h-4 w-4"/>Move / rename</button><button onClick={onDelete} className="inline-flex items-center justify-center gap-2 rounded-md border border-red-200 px-3 py-2 text-sm font-semibold text-red-700"><Trash2 className="h-4 w-4"/>Delete</button></div></div>;
}

function UploadModal({ modal, busy, onClose, onSubmit }) { const [key, setKey] = useState(modal.key); const [overwrite, setOverwrite] = useState(false); return <Modal title="Upload to R2" onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); onSubmit(modal.file, key, overwrite); }} className="mt-5 space-y-4"><div className="rounded-md bg-slate-50 p-3 text-sm"><p className="font-semibold text-slate-800">{modal.file.name}</p><p className="mt-1 text-xs text-slate-500">{formatBytes(modal.file.size)} · {modal.file.type || "Unknown type"}</p></div><label className="block text-sm font-semibold text-slate-700">R2 object key<input value={key} onChange={(e) => setKey(e.target.value)} required className="mt-2 w-full rounded-md border border-slate-200 px-3 py-1.5 font-normal outline-none focus:border-[#D1B064]"/></label><label className="flex items-start gap-2 text-xs text-slate-600"><input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} className="mt-0.5"/><span>Replace an existing object at this exact key.</span></label><button disabled={busy} className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-slate-950 px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? <LoaderCircle className="h-4 w-4 animate-spin"/> : <Upload className="h-4 w-4"/>}Upload object</button></form></Modal>; }

function DestinationModal({ modal, busy, onClose, onSubmit }) { const [key, setKey] = useState(modal.object.key); const [overwrite, setOverwrite] = useState(false); const moving = modal.type === "move"; return <Modal title={moving ? "Move or rename object" : "Copy object"} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); onSubmit(key, moving, overwrite); }} className="mt-5 space-y-4"><div className="rounded-md bg-slate-50 p-3 text-xs text-slate-600"><span className="font-semibold">From:</span> <span className="break-all">{modal.object.key}</span></div><label className="block text-sm font-semibold text-slate-700">Destination key<input autoFocus value={key} onChange={(e) => setKey(e.target.value)} required className="mt-2 w-full rounded-md border border-slate-200 px-3 py-1.5 font-normal outline-none focus:border-[#D1B064]"/></label><label className="flex items-start gap-2 text-xs text-slate-600"><input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} className="mt-0.5"/><span>Replace an existing object at the destination.</span></label>{moving && <p className="text-xs leading-5 text-amber-700">Moving a linked object may break references elsewhere in the app.</p>}<button disabled={busy || key === modal.object.key} className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-slate-950 px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? <LoaderCircle className="h-4 w-4 animate-spin"/> : moving ? <Move className="h-4 w-4"/> : <Copy className="h-4 w-4"/>}{moving ? "Move object" : "Create copy"}</button></form></Modal>; }

function DeleteModal({ modal, busy, onClose, onSubmit }) { const [confirmation, setConfirmation] = useState(""); return <Modal title="Delete R2 object" onClose={onClose}><div className="mt-5 space-y-4"><p className="text-sm leading-6 text-slate-600">This permanently deletes the object and may break any records that reference it. Type the full key to confirm.</p><p className="break-all rounded-md bg-red-50 p-3 text-xs font-semibold text-red-800">{modal.object.key}</p><input autoFocus value={confirmation} onChange={(e) => setConfirmation(e.target.value)} placeholder="Type the full object key" className="w-full rounded-md border border-slate-200 px-3 py-1.5 text-sm outline-none focus:border-red-400"/><button onClick={onSubmit} disabled={busy || confirmation !== modal.object.key} className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-red-600 px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-40">{busy ? <LoaderCircle className="h-4 w-4 animate-spin"/> : <Trash2 className="h-4 w-4"/>}Permanently delete</button></div></Modal>; }
