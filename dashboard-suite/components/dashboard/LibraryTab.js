"use client";
import { orderFolders } from "@/lib/library-folder-tree";
import { requestedView } from "@/lib/dashboard-feature-search";
import LibrarySignatureRequest from "./LibrarySignatureRequest";
import WorkFlowFilePreview from "./WorkFlowFilePreview";
import FilePicker, { filesRequest, FileDialog } from "@/components/files/FilePicker";
import SharedFile, { sharedFilePreviewAsset } from "@/components/files/SharedFile";

import { ChevronDown, ChevronRight, Download, Folder, FolderInput, FolderPlus, GripVertical, LayoutGrid, Library, LockKeyhole, List, Loader2, Pencil, PenLine, Search, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { captureLibraryDrop, importLibraryDrop } from "@/lib/library-drop";
import { libraryR2Upload } from "@/lib/library-r2-upload";
import { fileEndpoint } from "@/lib/files/references";

const LibrarySigning = dynamic(() => import("./LibrarySigning"));

import { isLibraryAgreementPdf } from "@/lib/library-agreement";

function agreementFolderNames(file, folders) {
  const names = [];
  const seen = new Set();
  let id = file?.folderId;
  while (id && !seen.has(id)) {
    seen.add(id);
    const folder = folders.find((entry) => entry.id === id);
    if (!folder) break;
    names.push(folder.name);
    id = folder.parentId;
  }
  return names;
}

function signable(file) {
  return !(file.sizeBytes > 25 * 1024 * 1024) && (/\.(pdf|docx)$/i.test(file.name) || ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"].includes(file.mimeType));
}

function SignatureStatus({ file }) {
  if (!file.isSigned) return null;
  const names = file.signedFor?.join(", ");
  return <p className="break-words text-xs font-semibold text-emerald-800">
    {names ? `Signed by ${names}` : "Signed in Library"}
  </p>;
}

async function requestLibrary(body) {
  const response = await fetch("/api/dashboard/library", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Unable to update Library.");
  return data;
}

function downloadLink(href, name) {
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  link.click();
}

async function downloadFiles(files) {
  const endpoint = (file) => `${fileEndpoint(`library:${file.id}`)}?action=download`;
  if (files.length === 1) {
    downloadLink(endpoint(files[0]), files[0].name);
    return;
  }
  const { default: JSZip } = await import("jszip");
  const archive = new JSZip();
  const names = new Set();
  for (const file of files) {
    const response = await fetch(endpoint(file));
    if (!response.ok) throw new Error(`Could not download ${file.name}. Try again or deselect that file.`);
    const original = file.name.replace(/[/\\:*?"<>|]/g, "_").replace(/^[. ]+|[. ]+$/g, "") || "File";
    const dot = original.lastIndexOf(".");
    const stem = dot > 0 ? original.slice(0, dot) : original;
    const extension = dot > 0 ? original.slice(dot) : "";
    let name = original;
    for (let copy = 2; names.has(name.toLowerCase()); copy++) name = `${stem} (${copy})${extension}`;
    names.add(name.toLowerCase());
    archive.file(name, await response.arrayBuffer());
  }
  const url = URL.createObjectURL(await archive.generateAsync({ type: "blob" }));
  downloadLink(url, "Library files.zip");
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function EditDialog({ title, label, initialValue = "", destructive = false, warning, options, confirmLabel = "Save", onClose, onConfirm }) {
  const [value, setValue] = useState(initialValue);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const close = useCallback(() => { if (!submitting.current) onClose(); }, [onClose]);
  async function submit(event) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true); setError("");
    try { await onConfirm(value.trim()); onClose(); } catch (nextError) { setError(nextError.message); } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  const field = "mt-4 h-11 w-full rounded-xl border border-slate-300 px-3 text-sm";
  return <FileDialog title={title} onClose={close} closeLabel="Close dialog">
    <form onSubmit={submit} className="overflow-auto p-5">
      <p className="text-sm text-slate-600">{label}</p>
      {destructive ? <p className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
        {warning || "This cannot be undone."}
      </p> : options ? <select value={value} onChange={(event) => setValue(event.target.value)} className={field} aria-label={label}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select> : <input required value={value} onChange={(event) => setValue(event.target.value)} className={field} aria-label={label}/>}
      {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={close} disabled={busy} className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold disabled:opacity-50">Cancel</button>
        <button disabled={busy || (!destructive && !options && !value.trim())}
          className={`rounded-xl border px-4 py-2.5 text-sm font-bold disabled:opacity-50 ${destructive ? "border-rose-300 bg-rose-50 text-rose-700" : "border-[#D1B064] bg-[#FFF8E5] text-slate-950"}`}>
          {busy ? "Working…" : confirmLabel}
        </button>
      </div>
    </form>
  </FileDialog>;
}

const defaultSort = { key: "name", descending: false };

function readFolderPreferences(storageKey) {
  try {
    const value = JSON.parse(window.localStorage.getItem(storageKey));
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {
    // The Library still works if browser storage is unavailable.
  }
  return {};
}

export function LibraryTab({ preferenceScope = "local", canWrite = true }) {
  const storageKey = `rebuildit:library:folder-preferences:v1:${preferenceScope}`;
  const locationKey = `rebuildit:library:location:v1:${preferenceScope}`;
  const [restoredKey, setRestoredKey] = useState(null);
  const [openFileId, setOpenFileId] = useState(null);
  const [preferences, setPreferences] = useState({});
  const [expanded, setExpanded] = useState({});
  const [pickingFile,setPickingFile]=useState(false),[focusedFile,setFocusedFile]=useState(null);
  const [folders,setFolders]=useState([]), [files,setFiles]=useState([]), [folderId,setFolderId]=useState(""), [query,setQuery]=useState("");
  const preferenceKey = folderId ? `folder:${folderId}` : "all";
  const preference = preferences[preferenceKey];
  const view = preference?.view === "grid" ? "grid" : "list";
  const savedSort = preference?.sort;
  const sort = sortColumns.some(([key]) => key === savedSort?.key) && typeof savedSort.descending === "boolean"
    ? savedSort : defaultSort;

  useEffect(() => {
    setPreferences(readFolderPreferences(storageKey));
  }, [storageKey]);

  function updatePreferences(change) {
    setPreferences((current) => ({
      ...current, [preferenceKey]: { ...current[preferenceKey], ...change },
    }));
    const stored = readFolderPreferences(storageKey);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify({
        ...stored, [preferenceKey]: { ...stored[preferenceKey], ...change },
      }));
    } catch {
      // Keep this session's selection if the browser cannot persist it.
    }
  }

  const [loading,setLoading]=useState(true), [uploading,setUploading]=useState(false), [error,setError]=useState(""), [dialog,setDialog]=useState(null);
  const [dropTarget,setDropTarget]=useState(null), [managingSignatures,setManagingSignatures] = useState(() => requestedView("library","libraryView") === "signatures");
  const signatureClipboard = useRef(null);
  const textBoxClipboard = useRef(null);
  const dragDepth = useRef(0);
  const importBusy = useRef(false);
  const pointerSelection = useRef(null);
  const [marquee, setMarquee] = useState(null);
  const [selection, setSelection] = useState({ files: null, ids: new Set() });
  const [downloading, setDownloading] = useState(false);
  const orderedFolders = useMemo(() => orderFolders(folders), [folders]);
  const activeFolder = orderedFolders.find((folder) => folder.id === folderId);
  const closeEdit = useCallback(() => setDialog(null), []);
  const closePreview = useCallback(() => {
    setManagingSignatures(false);
    setOpenFileId(null);
  }, []);
  function closeFocusedFile() {
    setFocusedFile(null);
    const url = new URL(window.location.href);
    url.searchParams.delete("fileRef");
    window.history.replaceState(window.history.state, "", url);
  }
  const load=useCallback(async()=>{setLoading(true);setError("");try{const response=await fetch("/api/dashboard/library",{cache:"no-store"});const data=await response.json();if(!response.ok)throw new Error(data.error||"Unable to load Library.");setFolders(data.folders||[]);setFiles(data.files||[]);}catch(loadError){setError(loadError.message);}finally{setLoading(false);}},[]);
  useEffect(()=>{load();},[load]);
  useEffect(() => {
    if (loading || error || restoredKey === locationKey) return;
    let saved;
    try { saved = JSON.parse(window.sessionStorage.getItem(locationKey)); } catch {}
    const url = new URL(window.location.href);
    const signingLink = url.searchParams.get("signLibraryFile");
    const folderLink = url.searchParams.get("libraryFolder");
    const requested = signingLink || (!folderLink && !url.searchParams.has("fileRef") && saved?.fileId);
    const file = files.find((item) => String(item.id) === requested);
    const folder = signingLink ? file?.folderId : folderLink || saved?.folderId;
    setFolderId(folders.some((item) => item.id === folder) ? folder : "");
    setQuery(typeof saved?.query === "string" && !signingLink && !folderLink ? saved.query : "");
    setExpanded(saved?.expanded && typeof saved.expanded === "object" ? saved.expanded : {});
    setOpenFileId(file && (!signingLink || signable(file)) ? String(file.id) : null);
    if (signingLink || folderLink) {
      url.searchParams.delete("libraryFolder");
      url.searchParams.delete("signLibraryFile");
      window.history.replaceState(window.history.state, "", url);
    }
    if (signingLink && (!file || !signable(file))) setError("This Library document is unavailable for signing.");
    setRestoredKey(locationKey);
  }, [loading, error, files, folders, locationKey, restoredKey]);

  useEffect(() => {
    if (restoredKey !== locationKey) return;
    try {
      window.sessionStorage.setItem(locationKey, JSON.stringify({ folderId, fileId: openFileId, query, expanded }));
    } catch {}
  }, [locationKey, restoredKey, folderId, openFileId, query, expanded]);

  useEffect(()=>{const refresh=()=>{if(!importBusy.current)load();};window.addEventListener("files:uploaded",refresh);window.addEventListener("files:attached",refresh);return()=>{window.removeEventListener("files:uploaded",refresh);window.removeEventListener("files:attached",refresh);};},[load]);
  useEffect(()=>{const ref=new URLSearchParams(window.location.search).get("fileRef");if(ref)filesRequest(`/api/dashboard/files/${encodeURIComponent(ref)}`).then(data=>setFocusedFile(data.file)).catch(cause=>setError(cause.message));},[]);
  const sortedFiles = useMemo(() => [...files].sort((a, b) => {
    const left = fileSortValue(a, sort.key);
    const right = fileSortValue(b, sort.key);
    const compare = typeof left === "number" ? left - right : collator.compare(left, right);
    return (sort.descending ? -compare : compare) || collator.compare(a.name, b.name);
  }), [files, sort]);
  const search = query.trim().toLowerCase();
  const scopedFolders = useMemo(() => {
    const ids = new Set([folderId]);
    for (const folder of orderedFolders) {
      if (ids.has(folder.parentId || "")) ids.add(folder.id);
    }
    return ids;
  }, [folderId, orderedFolders]);
  const visible = useMemo(() => sortedFiles.filter((file) =>
    (search ? scopedFolders.has(file.folderId || "") : !folderId || file.folderId === folderId)
    && (!search || `${file.name} ${file.mimeType || ""}`.toLowerCase().includes(search))
  ), [sortedFiles, scopedFolders, folderId, search]);
  const folderPaths = useMemo(() => new Map(orderedFolders.map((folder) => [folder.id, folder.path])), [orderedFolders]);
  const rows = useMemo(() => {
    if (search) return visible.map((file) => ({ file, depth: 0 }));
    const children = new Map();
    function add(parent, item) {
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(item);
    }
    const sortedFolders = [...orderedFolders].sort((a, b) =>
      (sort.descending && sort.key === "name" ? -1 : 1) * a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const folder of sortedFolders) add(folder.parentId || "", { folder });
    for (const file of sortedFiles) add(file.folderId || "", { file });
    function reveal(parent, depth) {
      return (children.get(parent) || []).flatMap((item) => [
        { ...item, depth },
        ...(item.folder && expanded[item.folder.id] ? reveal(item.folder.id, depth + 1) : []),
      ]);
    }
    return reveal(folderId, 0);
  }, [search, visible, orderedFolders, sortedFiles, sort, expanded, folderId]);
  const displayedFiles = useMemo(() => view === "grid" ? visible : rows.flatMap(({ file }) => file ? [file] : []), [view, visible, rows]);
  const selectedFiles = displayedFiles.filter((file) => selection.ids.has(file.id));
  if (selection.files !== displayedFiles) {
    setSelection({ files: displayedFiles, ids: new Set(selectedFiles.map((file) => file.id)) });
  }
  function selectFiles(ids) {
    setSelection({ files: displayedFiles, ids });
  }
  function navigateFolder(id) {
    if (id !== folderId) selectFiles(new Set());
    setFolderId(id);
  }
  function toggleFile(id) {
    const ids = new Set(selection.ids);
    if (ids.has(id)) ids.delete(id);
    else ids.add(id);
    selectFiles(ids);
  }
  function startSelection(event) {
    if (event.pointerType === "touch" || event.button !== 0 || !event.currentTarget.contains(event.target)
      || event.target.closest("input, a, [draggable='true'], [data-library-selection-ignore]")) return;
    const surface = event.currentTarget;
    const rect = surface.getBoundingClientRect();
    pointerSelection.current = {
      id: event.pointerId, x: event.clientX - rect.left + surface.scrollLeft,
      y: event.clientY - rect.top + surface.scrollTop, active: false,
      base: event.shiftKey || event.metaKey || event.ctrlKey ? selection.ids : [],
    };
  }
  function updateSelection(event) {
    const drag = pointerSelection.current;
    if (!drag || drag.id !== event.pointerId) return null;
    const surface = event.currentTarget;
    const rect = surface.getBoundingClientRect();
    const x = Math.max(0, Math.min(surface.scrollWidth, event.clientX - rect.left + surface.scrollLeft));
    const y = Math.max(0, Math.min(surface.scrollHeight, event.clientY - rect.top + surface.scrollTop));
    if (!drag.active) {
      if (Math.hypot(x - drag.x, y - drag.y) < 5) return null;
      drag.active = true;
      surface.setPointerCapture?.(event.pointerId);
      surface.focus({ preventScroll: true });
    }
    const left = Math.min(x, drag.x), top = Math.min(y, drag.y);
    const right = Math.max(x, drag.x), bottom = Math.max(y, drag.y);
    const ids = new Set(drag.base);
    for (const row of surface.querySelectorAll("[data-library-file-id]")) {
      const item = row.getBoundingClientRect();
      const itemLeft = item.left - rect.left + surface.scrollLeft;
      const itemTop = item.top - rect.top + surface.scrollTop;
      if (itemLeft <= right && itemLeft + item.width >= left && itemTop <= bottom && itemTop + item.height >= top) {
        ids.add(row.dataset.libraryFileId);
      }
    }
    return { left, top, width: right - left, height: bottom - top, ids };
  }
  function endSelection(event) {
    const drag = pointerSelection.current;
    if (!drag || drag.id !== event.pointerId) return;
    if (event.type === "pointerup" && drag.active) selectFiles(updateSelection(event).ids);
    pointerSelection.current = null;
    setMarquee(null);
  }
  const openFile = files.find((file) => String(file.id) === openFileId);
  const previewFiles = openFile && !displayedFiles.some((file) => file.id === openFile.id) ? [openFile] : displayedFiles;
  const signingFiles = previewFiles.filter(signable);
  const signingIndex = signingFiles.findIndex((file) => file.id === openFile?.id);
  const previewAsset = (file) => sharedFilePreviewAsset({ ...file, ref: `library:${file.id}` });
  async function moveFileTo(fileId, nextFolderId) {
    const { file } = await requestLibrary({ action: "moveFile", fileId, folderId: nextFolderId || null });
    setFiles((current) => current.map((item) => item.id === fileId ? { ...item, ...file } : item));
  }
  async function move(fileId, nextFolderId) {
    try { await moveFileTo(fileId, nextFolderId); } catch (cause) { setError(cause.message); }
  }
  async function removeFile(fileId) {
    const response = await fetch(`/api/dashboard/library/files/${fileId}`, { method: "DELETE" });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "Unable to delete file.");
    }
    setFiles((current) => current.filter((item) => item.id !== fileId));
  }
  async function importEntries(entries, destination) {
    if (!entries.length || importBusy.current) return;
    importBusy.current = true;
    setUploading(true);
    setError("");
    try {
      const failures = await importLibraryDrop(entries, destination || null, {
        createFolder: async (name, parentId) => (await requestLibrary({ action: "createFolder", name, parentId })).folder,
        uploadFile: (file, nextFolderId) => libraryR2Upload(file, { folderId: nextFolderId }),
      });
      await load();
      if (failures.length) setError(`Could not import ${failures.length} item(s). ${failures.slice(0, 5).join(" · ")}`);
    } catch (cause) {
      setError(cause.message);
    } finally {
      importBusy.current = false;
      setUploading(false);
    }
  }
  function upload(event) {
    const entries = Array.from(event.target.files);
    event.target.value = "";
    void importEntries(entries, folderId);
  }
  function fileDrag(event) {
    return Array.from(event.dataTransfer.types || []).includes("Files");
  }
  function drop(event, destination) {
    if (!fileDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepth.current = 0;
    setDropTarget(null);
    void importEntries(captureLibraryDrop(event.dataTransfer), destination);
  }
  function shellDrag(target) {
    return {
      onDragEnter(event) {
        if (!fileDrag(event)) return;
        event.preventDefault();
        dragDepth.current += 1;
        if (!uploading) setDropTarget(target);
      },
      onDragOver(event) {
        if (!fileDrag(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = uploading ? "none" : "copy";
        if (!uploading) setDropTarget(target);
      },
      onDragLeave(event) {
        if (!fileDrag(event)) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (!dragDepth.current) setDropTarget(null);
      },
      onDrop: (event) => drop(event, target),
    };
  }
  function createFolder(){setDialog({kind:"createFolder",title:"New folder",label:"Folder name",value:"",confirmLabel:"Create folder"});}
  function renameFolder(folder){setDialog({kind:"renameFolder",title:"Rename folder",label:"Folder name",value:folder.name,folder});}
  function deleteFolder(folder){setDialog({kind:"deleteFolder",title:`Delete ${folder.name}?`,label:"Delete folder",folder,destructive:true,warning:"This cannot be undone. Files move out of this folder when it is deleted.",confirmLabel:"Delete folder"});}
  function moveFiles(entries) {
    const first = entries[0];
    setDialog({ kind: "moveFile", title: entries.length === 1 ? `Move ${first.name}` : `Move ${entries.length} files`, label: "Destination folder",
      value: entries.every((file) => file.folderId === first.folderId) ? first.folderId || "" : "",
      entries, confirmLabel: entries.length === 1 ? "Move file" : "Move files",
      options: [{ value: "", label: "All files (no folder)" }, ...orderedFolders.map((folder) => ({ value: folder.id, label: folder.path }))] });
  }
  function renameFile(file){setDialog({kind:"renameFile",title:"Rename file",label:"File name",value:file.name,file});}
  function deleteFiles(entries) {
    const title = entries.length === 1 ? `Delete ${entries[0].name}?` : `Delete ${entries.length} files?`;
    setDialog({ kind: "deleteFile", title, label: "Delete files", entries, destructive: true,
      confirmLabel: entries.length === 1 ? "Delete file" : "Delete files" });
  }
  async function downloadSelection() {
    setDownloading(true);
    setError("");
    try { await downloadFiles(selectedFiles); }
    catch (cause) { setError(cause.message || "Unable to download the selected files."); }
    finally { setDownloading(false); }
  }
  async function confirmDialog(value) {
    if (dialog.entries) {
      const moving = dialog.kind === "moveFile";
      const failed = [];
      const succeeded = new Set();
      for (const file of dialog.entries) {
        try {
          if (moving) await moveFileTo(file.id, value);
          else await removeFile(file.id);
          succeeded.add(file.id);
        } catch (cause) {
          failed.push({ file, message: cause.message });
        }
      }
      setSelection((current) => ({
        ...current, ids: new Set([...current.ids].filter((id) => !succeeded.has(id))),
      }));
      if (failed.length) {
        const action = moving ? "move" : "delete";
        setDialog({
          ...dialog, title: moving ? `Retry move for ${failed.length} file(s)` : `Retry deletion for ${failed.length} file(s)`,
          entries: failed.map(({ file }) => file),
        });
        throw new Error(`Could not ${action} ${failed.length} of ${dialog.entries.length} files. ${failed[0].file.name}: ${failed[0].message}`);
      }
      return;
    }
    if(dialog.kind==="createFolder"){const data=await requestLibrary({action:"createFolder",name:value,parentId:folderId||null});setFolders((current)=>[...current.filter((item)=>item.id!==data.folder.id),data.folder].sort((a,b)=>a.name.localeCompare(b.name)));}
    if(dialog.kind==="renameFolder"){const data=await requestLibrary({action:"renameFolder",folderId:dialog.folder.id,name:value});setFolders((current)=>current.map((item)=>item.id===data.folder.id?data.folder:item));}
    if(dialog.kind==="deleteFolder"){await requestLibrary({action:"deleteFolder",folderId:dialog.folder.id});setFolders((current)=>current.filter((item)=>item.id!==dialog.folder.id));setFiles((current)=>current.map((file)=>file.folderId===dialog.folder.id?{...file,folderId:dialog.folder.private ? dialog.folder.parentId : null}:file));if(folderId===dialog.folder.id)setFolderId("");}
    if(dialog.kind==="renameFile"){const data=await requestLibrary({action:"renameFile",fileId:dialog.file.id,name:value});setFiles((current)=>current.map((item)=>item.id===data.file.id?{...item,...data.file}:item));}
  }
  return <div className="bg-white" {...shellDrag(folderId)}>
    {(managingSignatures || (openFile && signable(openFile))) && <LibrarySigning key={openFile?.id || "saved"}
      file={openFile} agreementResearch={isLibraryAgreementPdf(openFile, agreementFolderNames(openFile, folders))} onClose={closePreview} onSaved={load} previewLocationKey={locationKey}
      signatureClipboard={signatureClipboard} textBoxClipboard={textBoxClipboard} fileIndex={signingIndex} fileCount={signingFiles.length}
      onStep={(direction) => {
        const file = signingFiles[signingIndex + direction];
        if (signingIndex >= 0 && file) setOpenFileId(String(file.id));
      }}/>}
    {openFile && !signable(openFile) && <WorkFlowFilePreview key={openFile.id} standalone asset={previewAsset(openFile)}
      previewAssets={previewFiles.map(previewAsset)} hideVersion onClose={closePreview}
      onSelect={(asset) => setOpenFileId(asset.id.slice("library:".length))}
      onDownload={(asset) => downloadLink(asset.version.downloadUrl.replace("action=content", "action=download"), asset.logicalName)}/>}
    {dropTarget !== null && <div aria-hidden="true" className="pointer-events-none fixed inset-3 z-[200] grid place-items-center rounded-2xl border-2 border-dashed border-[#D1B064] bg-slate-950/45">
      <div className="max-w-[90vw] rounded-2xl bg-white px-10 py-8 text-center shadow-2xl motion-safe:animate-[pulse_1.6s_ease-in-out_infinite]">
        <Upload className="mx-auto mb-3 h-9 w-9 text-[#A77A21]"/><p className="text-lg font-bold">Release to import</p>
        <p className="mt-1 break-words text-sm text-slate-600">{orderedFolders.find((folder)=>folder.id===dropTarget)?.path || "All files"}</p>
      </div>
    </div>}
    <span className="sr-only" role="status">{uploading ? "Importing files into the Library" : ""}</span>
    {pickingFile && <FilePicker target={{ target: "library", folderId: folderId || null }} onClose={() => setPickingFile(false)} onChoose={load}/>}
    {focusedFile && <FileDialog title={focusedFile.name} onClose={closeFocusedFile}>
      <div className="p-6"><SharedFile file={focusedFile}/></div>
    </FileDialog>}
    {error && <p role="alert" className="border-b border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    <div className="grid min-h-[calc(100vh-6rem)] lg:grid-cols-[248px_minmax(0,1fr)]">
      <aside aria-label="Library folders" className="border-b border-slate-200 bg-slate-50/50 p-2 lg:border-b-0 lg:border-r">
        <FolderButton active={!folderId} label="All files" count={files.length} onClick={() => navigateFolder("")} onDrop={(id) => move(id, "")} externalDrop={shellDrag("")}/>
        {orderedFolders.map((folder) => <div key={folder.id} className="group flex items-center gap-1" style={{ paddingInlineStart: Math.min(folder.depth, 6) * 12 }}>
          <div className="min-w-0 flex-1"><FolderButton active={folderId === folder.id} locked={folder.private} label={folder.name}
            count={files.filter((file) => file.folderId === folder.id).length} title={folder.path}
            onClick={() => navigateFolder(folder.id)} onDrop={(id) => move(id, folder.id)} externalDrop={shellDrag(folder.id)}/></div>
          {!folder.system && <>
            <button onClick={() => renameFolder(folder)} className={folderAction} aria-label={`Rename ${folder.name}`}><Pencil className="size-3.5"/></button>
            <button onClick={() => deleteFolder(folder)} className={`${folderAction} text-rose-600`} aria-label={`Delete ${folder.name}`}><Trash2 className="size-3.5"/></button>
          </>}
        </div>)}
      </aside>
      <main className="flex min-h-[32rem] min-w-0 flex-col" onKeyDown={(event) => {
        if (event.key === "Escape" && event.currentTarget.contains(event.target)) {
          pointerSelection.current = null;
          setMarquee(null);
          selectFiles(new Set());
        }
      }}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-3 py-2">
          <h2 className="flex items-center gap-2 font-bold"><Library className="size-5 text-[#A77A21]"/>{activeFolder?.path || "All files"}</h2>
          <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
            <label className="relative min-w-40 flex-1 sm:max-w-md">
              <Search className="absolute left-2 top-2 size-4 text-slate-400"/>
              <input value={query} onChange={(event) => { selectFiles(new Set()); setQuery(event.target.value); }} aria-label="Search Library" placeholder="Search Library" className="h-8 w-full border border-slate-300 pl-8 pr-2 text-sm"/>
            </label>
            <div role="group" aria-label="File view" className="flex border border-slate-300">
              <button type="button" title="List view" aria-label="List view" aria-pressed={view === "list"} className={viewButton} onClick={() => updatePreferences({ view: "list" })}><List className="size-4"/></button>
              <button type="button" title="Grid view" aria-label="Grid view" aria-pressed={view === "grid"} className={viewButton} onClick={() => updatePreferences({ view: "grid" })}><LayoutGrid className="size-4"/></button>
            </div>
            <select aria-label="Sort files by" className={toolbarButton} value={sort.key} onChange={(event) => updatePreferences({ sort: { key: event.target.value, descending: false } })}>
              {sortColumns.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            <button type="button" className={toolbarButton} aria-label={sort.descending ? "Switch to ascending sort" : "Switch to descending sort"} onClick={() => updatePreferences({ sort: { ...sort, descending: !sort.descending } })}>
              {sort.descending ? "↓" : "↑"}
            </button>
            <button type="button" onClick={() => setPickingFile(true)} className={toolbarButton}>Attach existing</button>
            <button type="button" onClick={() => setManagingSignatures(true)} className={toolbarButton}><PenLine className="size-4"/>Saved signatures</button>
            <button type="button" onClick={createFolder} className={toolbarButton}><FolderPlus className="size-4"/>New folder</button>
            <label title={uploading ? "Uploading…" : "Upload files"} className={`${toolbarButton} cursor-pointer border-[#D1B064] bg-[#FFF8E5] focus-within:ring-2`}>
              {uploading ? <Loader2 className="size-4 animate-spin"/> : <Upload className="size-4"/>}
              <input type="file" multiple aria-label="Upload files" className="sr-only" disabled={uploading} onChange={upload}/>
            </label>
          </div>
        </div>
        {displayedFiles.length > 0 && !loading && <div role="group" aria-label="File selection" className="flex min-h-11 flex-wrap items-center gap-2 border-b border-slate-200 px-3 py-1.5">
          <button type="button" className={toolbarButton} onClick={() => selectFiles(new Set(displayedFiles.map((file) => file.id)))}
            disabled={selectedFiles.length === displayedFiles.length}>Select all</button>
          <span role="status" className="text-sm text-slate-600">{selectedFiles.length ? `${selectedFiles.length} selected` : "Drag across files to select them."}</span>
          {selectedFiles.length > 0 && <>
            <button type="button" className={toolbarButton} onClick={downloadSelection} disabled={downloading}>
              <Download className="size-4"/>{downloading ? "Preparing download…" : "Download selected"}
            </button>
            {canWrite && <>
              <button type="button" className={toolbarButton} disabled={selectedFiles.some(file=>file.profilePhoto)} onClick={() => moveFiles(selectedFiles)}><FolderInput className="size-4"/>Move selected</button>
              <button type="button" className={`${toolbarButton} text-rose-700`} disabled={selectedFiles.some(file=>file.profilePhoto)} onClick={() => deleteFiles(selectedFiles)}><Trash2 className="size-4"/>Delete selected</button>
            </>}
            <button type="button" className={toolbarButton} onClick={() => selectFiles(new Set())}>Clear selection</button>
          </>}
        </div>}
        {loading ? <p className="p-4 text-sm text-slate-500">Loading Library…</p> :
          (view === "list" ? rows.length : visible.length) ? <div tabIndex={-1} className={`relative flex-1 select-none focus:outline-none ${view === "list" ? "overflow-x-auto" : ""}`}
            onPointerDown={startSelection} onPointerMove={(event) => {
              const next = updateSelection(event);
              if (next) setMarquee(next);
            }}
            onPointerUp={endSelection} onPointerCancel={endSelection} onLostPointerCapture={endSelection}
            onPointerLeave={() => { if (!pointerSelection.current?.active) pointerSelection.current = null; }}>
            <div role={view === "list" ? "table" : undefined} aria-label="Library files" className={view === "list" ? "min-w-[700px]" : "grid content-start sm:grid-cols-2 xl:grid-cols-3"}>
              {view === "list" && <div role="row" data-library-selection-ignore className={`${listColumns} border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600`}>
                {sortColumns.map(([key, label]) => <div key={key} role="columnheader" aria-sort={key === sort.key ? sort.descending ? "descending" : "ascending" : undefined}>
                  <button type="button" onClick={() => updatePreferences({ sort: { key, descending: key === sort.key && !sort.descending } })}>{label}{key === sort.key ? sort.descending ? " ↓" : " ↑" : ""}</button>
                </div>)}
                <div role="columnheader">Signatures</div>
              </div>}
              {(view === "list" ? rows : visible.map((file) => ({ file, depth: 0 }))).map(({ file, folder, depth }) => {
                const indent = { paddingInlineStart: Math.min(depth, 10) * 16 };
                if (folder) return <div role="row" key={`folder:${folder.id}`} className={`${listColumns} border-b border-slate-200 bg-slate-50/60 text-sm`}>
                  <div role="cell" style={indent} data-library-selection-ignore><FolderButton inline expanded={Boolean(expanded[folder.id])} locked={folder.private} label={folder.name} title={folder.path}
                    onClick={() => setExpanded((current) => ({ ...current, [folder.id]: !current[folder.id] }))}
                    onDrop={(id) => move(id, folder.id)} externalDrop={shellDrag(folder.id)}/></div>
                  <div role="cell">{formatDate(folder.createdAt)}</div><div role="cell">—</div>
                  <div role="cell">Folder</div><div role="cell">—</div>
                </div>;
                const list = view === "list";
                const selected = (marquee?.ids || selection.ids).has(file.id);
                const details = {
                  Name: file.name, Folder: folderPaths.get(file.folderId) || "All files",
                  Type: file.mimeType || "Unknown", Size: file.sizeBytes == null ? null : `${file.sizeBytes.toLocaleString()} bytes`,
                  Author: file.author, Created: formatDate(file.createdAt), Updated: formatDate(file.updatedAt),
                  Visibility: file.visibility, Private: file.private == null ? null : file.private ? "Yes" : "No",
                  "Signature status": file.isSigned ? "Signed in Library" : "No Library signature recorded",
                  "Signed by": file.signedFor?.join(", ") || null,
                  "File ID": file.id, "Folder ID": file.folderId, "Creator ID": file.createdByUserId,
                };
                return <SharedFile key={file.id} file={{ ...file, ref: `library:${file.id}` }}
                  className={`${list ? listColumns : "min-w-0 border-r px-3 py-1"} border-b border-slate-200 text-sm ${selected ? "bg-amber-100" : "hover:bg-slate-50"}`}
                  nameStyle={list ? indent : undefined}
                  role={list ? "row" : undefined} data-library-file-id={file.id}
                  leading={<>
                    {canWrite && (file.mimeType === "application/pdf" || /\.pdf$/i.test(file.name)) &&
                      file.sizeBytes <= 25 * 1024 * 1024 && <LibrarySignatureRequest file={file}/>}
                    <input type="checkbox" aria-label={`Select ${file.name}`} checked={selected}
                      onChange={() => toggleFile(file.id)} className="size-4 shrink-0 cursor-pointer accent-[#A77A21]"/>
                    {canWrite && !file.profilePhoto && <span draggable title={`Drag ${file.name} to a folder`}
                      className="shrink-0 cursor-grab text-slate-400 active:cursor-grabbing"
                      onDragStart={(event) => {
                        event.dataTransfer.setData("text/library-file-id", file.id);
                        event.dataTransfer.effectAllowed = "move";
                      }}><GripVertical aria-hidden="true" className="size-4"/></span>}
                  </>}
                  details={details}
                  onPreview={signable(file) ? () => setOpenFileId(String(file.id)) : undefined}
                  onExpandPreview={() => setOpenFileId(String(file.id))}
                  onMove={canWrite && !file.profilePhoto ? () => moveFiles([file]) : undefined}
                  onRename={canWrite && !file.profilePhoto ? () => renameFile(file) : undefined}
                  onRemove={canWrite && !file.profilePhoto ? () => deleteFiles([file]) : undefined}>
                  {list && <>
                    <div role="cell">{formatDate(file.updatedAt || file.createdAt)}</div>
                    <div role="cell">{file.sizeBytes == null ? "—" : `${file.sizeBytes.toLocaleString()} B`}</div>
                    <div role="cell" className="truncate" title={file.mimeType}>{fileKind(file)}</div>
                  </>}
                  {(list || file.isSigned) && <div role={list ? "cell" : undefined}><SignatureStatus file={file}/></div>}
                </SharedFile>;
              })}
            </div>
            {marquee && <div aria-hidden="true" className="pointer-events-none absolute z-10 border border-amber-600 bg-amber-300/25"
              style={{ left: marquee.left, top: marquee.top, width: marquee.width, height: marquee.height }}/>}
          </div> : <p className="p-4 text-sm text-slate-500">{search ? "No matching files." : "This folder is empty. Drop files or folders here to import them."}</p>}
      </main>
    </div>
    {dialog && <EditDialog title={dialog.title} label={dialog.label} initialValue={dialog.value} destructive={dialog.destructive} warning={dialog.warning}
      options={dialog.options} confirmLabel={dialog.confirmLabel} onClose={closeEdit} onConfirm={confirmDialog}/>}
  </div>;
}

const sortColumns = [["name", "Name"], ["updatedAt", "Modified"], ["sizeBytes", "Size"], ["mimeType", "Type"]];
const listColumns = "grid grid-cols-[minmax(0,1fr)_9rem_6rem_7rem_10rem] items-center gap-3 px-3 py-1";
const toolbarButton = "inline-flex h-8 items-center gap-1 border border-slate-300 px-2 text-sm hover:bg-slate-50 disabled:opacity-50";
const viewButton = "grid size-8 place-items-center hover:bg-slate-100 aria-pressed:bg-amber-100";
const folderAction = "p-1.5 text-slate-500 hover:bg-slate-100";
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
function formatDate(value) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? dateFormat.format(time) : "—";
}
const fileKind = (file) => file.name.match(/\.([^.]+)$/)?.[1].toUpperCase() || file.mimeType || "File";
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
function fileSortValue(file, key) {
  if (key === "updatedAt") return Date.parse(file.updatedAt || file.createdAt) || 0;
  if (key === "mimeType") return fileKind(file);
  if (key === "sizeBytes") return Number(file.sizeBytes) || 0;
  return file.name;
}

function FolderButton({active,label,count,onClick,onDrop,externalDrop,title,inline,expanded,locked}){return <button type="button" title={title} onClick={onClick} aria-expanded={expanded} aria-current={!inline && active ? true : undefined}
  onDragOver={(event)=>{event.preventDefault();externalDrop?.onDragOver(event);if (Array.from(event.dataTransfer.types || []).includes("Files")) event.stopPropagation();}}
  onDrop={(event)=>{event.preventDefault();const id=event.dataTransfer.getData("text/library-file-id");if(id)onDrop(id);else externalDrop?.onDrop(event);}} className={`flex w-full items-center gap-2 px-2 py-1.5 text-left text-sm font-semibold ${active ? "bg-amber-100 text-[#765513]" : "text-slate-700 hover:bg-slate-100"}`}>{inline && (expanded ? <ChevronDown className="size-4 shrink-0"/> : <ChevronRight className="size-4 shrink-0"/>)}{locked ? <LockKeyhole aria-label="Private folder" className="size-4 shrink-0"/> : <Folder className="size-4 shrink-0"/>}<span className="min-w-0 flex-1 truncate">{label}</span><span className="text-xs text-slate-400">{count}</span></button>}
