"use client";
import { Fragment, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "framer-motion";
import { Copy, Download, ExternalLink, FolderInput, Info, Link2, List, Paperclip, Pencil, Trash2 } from "lucide-react";
import BugReportMenuItem from "@/components/common/BugReportMenuItem";
import WorkFlowFilePreview from "@/components/dashboard/WorkFlowFilePreview";
import { fileEndpoint, fileReferenceMarkdown, parseFileReferences } from "@/lib/files/references";
import { filesRequest, UsedInDialog, AttachElsewhereDialog, FileDialog } from "./FilePicker";
export function sharedFilePreviewAsset(file) {
  const endpoint = fileEndpoint(file.ref);
  return {
    id: file.ref, logicalName: file.name, createdAt: file.createdAt, author: file.author,
    version: { originalFilename: file.name, contentType: file.mimeType, sizeBytes: file.sizeBytes,
      scanStatus: "clean", downloadUrl: `${endpoint}?action=content`, previewMethod: "GET" },
  };
}
export default function SharedFile({
  file, compact = false, onRename, onRemove, previewAssets, onMove,
  anchoredPreview = false, onPreview, onExpandPreview, details, className, nameStyle, leading, children, ...containerProps
}) {
  const [menu, setMenu] = useState(null);
  const [dialog, setDialog] = useState("");
  const [error, setError] = useState("");
  const anchor = useRef(null);
  const root = useRef(null);
  const menuTrigger = useRef(null);
  const reduced = useReducedMotion();
  const endpoint = fileEndpoint(file.ref);
  const asset = sharedFilePreviewAsset(file);

  useEffect(() => {
    if (!menu) return;
    root.current?.querySelector("button")?.focus();
    const close = () => setMenu(null);
    const onScroll = (event) => {
      if (!(event.target instanceof Node) || !root.current?.contains(event.target)) close();
    };
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        close();
        menuTrigger.current?.focus();
      }
      if (!["ArrowDown", "ArrowUp"].includes(event.key) || !root.current) return;
      event.preventDefault();
      const buttons = [...root.current.querySelectorAll("button")];
      const index = buttons.indexOf(document.activeElement);
      buttons[(index + (event.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length]?.focus();
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [menu]);

  const download = (selected = asset) => {
    const link = document.createElement("a");
    link.href = `${fileEndpoint(selected.id)}?action=download`;
    link.download = selected.logicalName;
    link.click();
  };
  const actions = [
    { label: "Open file", icon: ExternalLink, run: () => window.open(`${endpoint}?action=content`, "_blank", "noopener,noreferrer") },
    { label: "Download", icon: Download, run: download },
    { label: "Attach elsewhere…", icon: Paperclip, run: () => setDialog("attach") },
    { label: "Used in…", icon: List, run: () => setDialog("usage") },
    { label: "Copy file link", icon: Link2, run: () => navigator.clipboard.writeText(`${window.location.origin}/dashboard/?tab=library&fileRef=${encodeURIComponent(file.ref)}`) },
    { label: "Copy chat reference", icon: Copy, run: () => navigator.clipboard.writeText(fileReferenceMarkdown(file)) },
    ...(details ? [{ label: "Show details…", icon: Info, run: () => setDialog("details") }] : []),
    ...(onMove ? [{ label: "Move to folder…", icon: FolderInput, run: () => onMove(file) }] : []),
    ...(onRename ? [{ label: "Rename…", icon: Pencil, run: () => onRename(file) }] : []),
    ...(onRemove ? [{ label: "Remove…", icon: Trash2, run: () => onRemove(file) }] : []),
  ];
  function openMenu(event) {
    if (!anchor.current?.contains(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    setMenu({
      left: Math.max(8, Math.min(event.clientX || rect.left, window.innerWidth - 232)),
      top: Math.max(8, Math.min(event.clientY || rect.bottom, window.innerHeight - (actions.length + 1) * 36 - 24)),
    });
  }

  const Container = className ? "div" : "span";
  const Name = className ? "div" : Fragment;
  const layout = className || (compact ? "inline-flex min-w-0 max-w-full items-center gap-1" : "flex min-w-0 items-center gap-2");
  return <Container {...containerProps} ref={anchor} className={layout} onContextMenu={openMenu}
    onKeyDown={(event) => { if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) openMenu(event); }}>
    <Name {...(className && { className: "flex min-w-0 items-center gap-2", style: nameStyle, role: containerProps.role === "row" ? "cell" : undefined })}>
      {leading}
      {onPreview
        ? <button type="button" className="min-w-0 flex-1 truncate text-left hover:underline" title={file.name} onClick={onPreview}>{file.name}</button>
        : <WorkFlowFilePreview anchoredClick={anchoredPreview} asset={asset} previewAssets={previewAssets} onDownload={download} onExpand={onExpandPreview} fullWidth={!compact} hideVersion/>}
      <button ref={menuTrigger} type="button" aria-label={`Actions for ${file.name}`} aria-haspopup="menu" aria-expanded={Boolean(menu)}
        onClick={openMenu} className="shrink-0 rounded px-1.5 py-1 text-xs text-slate-400 hover:bg-slate-100 hover:text-slate-700">•••</button>
    </Name>
    {children}
    {menu && createPortal(<motion.div ref={root} role="menu" aria-label={`Actions for ${file.name}`}
      initial={{ opacity: 0, scale: reduced ? 1 : .97 }} animate={{ opacity: 1, scale: 1 }}
      className="fixed z-[260] max-h-[calc(100dvh-16px)] w-56 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl"
      style={menu} onPointerDown={(event) => event.stopPropagation()}>
      {actions.map((action) => <button role="menuitem" key={action.label} onClick={async () => {
        setMenu(null);
        try { await action.run(); } catch (cause) { setError(cause.message); setDialog("error"); }
      }} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 focus:bg-slate-100 focus:outline-none">
        <action.icon aria-hidden="true" className="size-4 shrink-0 text-slate-500"/>{action.label}
      </button>)}
      <BugReportMenuItem onClose={() => setMenu(null)}/>
    </motion.div>, document.body)}
    {dialog === "usage" && <UsedInDialog file={file} onClose={() => setDialog("")}/>}
    {dialog === "attach" && <AttachElsewhereDialog file={file} onClose={() => setDialog("")}/>}
    {dialog === "details" && <FileDialog title={`Details for ${file.name}`} onClose={() => setDialog("")}>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 overflow-auto p-6 text-sm">
        {Object.entries(details).map(([label, value]) => <div key={label} className="contents">
          <dt className="font-semibold text-slate-700">{label}</dt>
          <dd className="break-words text-slate-600">{value ?? "—"}</dd>
        </div>)}
      </dl>
    </FileDialog>}
    {dialog === "error" && <FileDialog title="File action" onClose={() => setDialog("")}>
      <p role="alert" className="p-6 text-sm text-rose-700">{error}</p>
    </FileDialog>}
  </Container>;
}
export function FileReference({ reference }) {
  const [file,setFile]=useState(null), [unavailable,setUnavailable]=useState(false);
  useEffect(()=>{const controller=new AbortController();filesRequest(fileEndpoint(reference.ref),{signal:controller.signal}).then(data=>setFile(data.file)).catch(()=>{if(!controller.signal.aborted)setUnavailable(true);});return()=>controller.abort();},[reference.ref]);
  return file?<SharedFile file={file} compact/>:<span className="text-sm text-slate-500">{unavailable?"File unavailable":reference.name}</span>;
}
export function FileReferenceText({ text = "", children }) {
  const references=parseFileReferences(text);if(!references.length)return children?children(text):text;
  const parts=[];let cursor=0;
  for(const reference of references){if(reference.index>cursor)parts.push(<span key={`text:${cursor}`}>{children?children(text.slice(cursor,reference.index)):text.slice(cursor,reference.index)}</span>);parts.push(<FileReference key={`${reference.ref}:${reference.index}`} reference={reference}/>);cursor=reference.index+reference.text.length;}
  if(cursor<text.length)parts.push(<span key={`text:${cursor}`}>{children?children(text.slice(cursor)):text.slice(cursor)}</span>);
  return <>{parts}</>;
}
