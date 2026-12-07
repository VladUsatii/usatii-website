"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import FilePreviewNavigation, { fileArrowDirection } from "@/components/files/FilePreviewNavigation";
import DocumentViewport from "@/components/files/DocumentViewport";
import { PdfPages } from "./CustomerPdfEditor";
import FilePreviewContent from "@/components/files/FilePreviewContent";
import { filePreviewFormat, structuredPreviewLimit } from "@/lib/files/preview-format";
import { Download, ExternalLink, FileText, History, MoreHorizontal, X } from "lucide-react";

export default function WorkFlowFilePreview({ asset: initialAsset, thumbnailUrl, previewAssets, onDownload, fullWidth = false, hideVersion = false, anchoredClick = false, standalone = false, onClose, onSelect, onExpand }) {
  const trigger = useRef(null);
  const restoringFocus = useRef(false);
  const panel = useRef(null);
  const timers = useRef({});
  const id = useId();
  const reduced = useReducedMotion();
  const [selectedId, setSelectedId] = useState(null);
  const asset = previewAssets?.find((entry) => entry.id === selectedId) || initialAsset;
  const fileIndex = previewAssets?.findIndex((entry) => entry.id === asset.id) ?? -1;
  const [open, setOpen] = useState(standalone);
  const [expanded, setExpanded] = useState(standalone);
  const [pinned, setPinned] = useState(false);
  const [position, setPosition] = useState(null);
  const [url, setUrl] = useState("");
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState("");
  const [details, setDetails] = useState(false);
  const version = asset.version;
  const name = asset.logicalName || version?.originalFilename || "File";
  const { kind, mime, extension } = filePreviewFormat(name, version?.contentType);
  const image = kind === "image" || kind === "heic";
  const pdf = kind === "pdf";
  const media = kind === "audio" || kind === "video";
  const structured = ["sheet", "word", "archive", "text", "heic", "legacy-word"].includes(kind);
  const loadPreview = open && (!media || expanded || pinned);
  const clean = version?.scanStatus === "clean";
  const clear = useCallback(() => { clearTimeout(timers.current.show); clearTimeout(timers.current.hide); }, []);
  const close = useCallback(() => { clear(); setOpen(false); setExpanded(false); setPinned(false); setSelectedId(null); setDetails(false); setUrl(""); setPreview(null); setError(""); onClose?.(); }, [clear, onClose]);
  const closeAndRestoreFocus = useCallback(() => {
    close();
    restoringFocus.current = true;
    trigger.current?.focus();
    restoringFocus.current = false;
  }, [close]);
  const step = useCallback((direction) => {
    const next = fileIndex >= 0 && previewAssets?.[fileIndex + direction];
    if (!next) return;
    if (onSelect) { onSelect(next); return; }
    setUrl("");
    setPreview(null);
    setError("");
    setDetails(false);
    setSelectedId(next.id);
    panel.current?.focus();
  }, [fileIndex, previewAssets, onSelect]);
  const enter = (immediate = false) => {
    clear();
    timers.current.show = setTimeout(() => setOpen(true), immediate ? 0 : 600);
  };
  const leave = () => {
    if (expanded || pinned) return;
    clear();
    timers.current.hide = setTimeout(() => {
      if (!trigger.current?.contains(document.activeElement) && !panel.current?.contains(document.activeElement)) close();
    }, 800);
  };
  useEffect(() => () => { clearTimeout(timers.current.show); clearTimeout(timers.current.hide); }, []);
  useEffect(() => {
    if (!loadPreview || !kind || !clean || !version?.downloadUrl) return;
    const controller = new AbortController();
    let objectUrl, worker, timeout;
    const unavailable = "Preview unavailable. Try downloading the file.";
    async function load() {
      if (structured && version.sizeBytes > structuredPreviewLimit) {
        throw new Error("This file is too large to preview. Download to open it.");
      }
      const target = new URL(version.downloadUrl, window.location.href);
      if (kind === "legacy-word") target.searchParams.set("preview", "word");
      const response = await fetch(kind === "legacy-word" ? target : version.downloadUrl, { method: version.previewMethod || "POST", signal: controller.signal });
      if (!response.ok) throw new Error(unavailable);
      if (kind === "legacy-word") {
        const result = await response.json();
        if (!controller.signal.aborted) setPreview(result);
        return;
      }
      const data = await response.blob();
      if (controller.signal.aborted) return;
      if (!structured) {
        objectUrl = URL.createObjectURL(data.slice(0, data.size, mime));
        setUrl(objectUrl);
        return;
      }
      if (data.size > structuredPreviewLimit) throw new Error("This file is too large to preview. Download to open it.");
      if (kind === "text") {
        const text = await data.slice(0, 120_000).text();
        if (!controller.signal.aborted) setPreview({ text, limited: data.size > 120_000 });
        return;
      }
      const bytes = await data.arrayBuffer();
      if (controller.signal.aborted) return;
      worker = new Worker(new URL("../../lib/files/preview-worker.js", import.meta.url));
      const finish = () => { clearTimeout(timeout); worker.terminate(); };
      worker.onmessage = ({ data: result }) => {
        finish();
        if (result.error) setError(result.error);
        else if (result.image) {
          objectUrl = URL.createObjectURL(result.image);
          setUrl(objectUrl);
        } else setPreview(result.preview);
      };
      worker.onerror = () => { finish(); setError(unavailable); };
      timeout = setTimeout(() => { finish(); setError(unavailable); }, 10_000);
      worker.postMessage({ bytes, kind, extension }, [bytes]);
    }
    load().catch((cause) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => {
      controller.abort();
      clearTimeout(timeout);
      worker?.terminate();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [loadPreview, kind, mime, extension, structured, clean, version?.sizeBytes, version?.downloadUrl, version?.previewMethod]);
  useEffect(() => {
    if (!open) return;
    const place = () => {
      if (expanded) { setPosition({ left: 24, top: 24, width: window.innerWidth - 48, height: window.innerHeight - 48 }); return; }
      const rect = trigger.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(320, window.innerWidth - 24);
      const height = Math.min(310, window.innerHeight - 24);
      const right = rect.right + 8;
      setPosition({ width, maxHeight: height, left: Math.max(12, Math.min(right + width <= window.innerWidth - 12 ? right : rect.left - width - 8, window.innerWidth - width - 12)), top: Math.max(12, Math.min(rect.top - 24, window.innerHeight - height - 12)) });
    };
    const key = (event) => {
      const direction = expanded && panel.current?.contains(event.target) ? fileArrowDirection(event) : 0;
      if (direction && fileIndex >= 0) { event.preventDefault(); step(direction); return; }
      if (event.key === "Escape") {
        event.preventDefault(); closeAndRestoreFocus();
      }
      if (expanded && event.key === "Tab") {
        const controls = [...(panel.current?.querySelectorAll('button:not([disabled]), a[href], iframe, select, [tabindex="0"]') || [])];
        const first = controls[0]; const last = controls.at(-1);
        if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    const outside = (event) => { if (!trigger.current?.contains(event.target) && !panel.current?.contains(event.target)) close(); };
    place();
    const focusFrame = expanded ? requestAnimationFrame(() => panel.current?.focus()) : null;
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", outside);
    return () => { if (focusFrame) cancelAnimationFrame(focusFrame); window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); document.removeEventListener("keydown", key); document.removeEventListener("pointerdown", outside); };
  }, [open, expanded, close, closeAndRestoreFocus, fileIndex, step]);
  const control = "grid size-8 shrink-0 place-items-center rounded-md bg-white text-[#676879] hover:bg-[#e6e9ef] focus-visible:outline-2 focus-visible:outline-[#0073ea]";
  return <>
    {!standalone && <button ref={trigger} id={`${id}-root`} type="button" aria-label={`Preview ${initialAsset.logicalName || name}`} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} onPointerEnter={(event) => { if (event.pointerType !== "touch") enter(); }} onPointerLeave={leave} onFocus={() => { if (!restoringFocus.current) enter(true); }} onBlur={leave} onClick={(event) => { event.stopPropagation(); if (onExpand) { close(); onExpand(); return; } if (anchoredClick) { if (pinned) { close(); return; } setPinned(true); } else setExpanded(true); enter(true); }} className={`inline-flex items-center gap-1 overflow-hidden rounded px-1 text-xs hover:bg-[#e6e9ef] focus-visible:outline-2 focus-visible:outline-[#0073ea] ${fullWidth ? "h-10 w-full text-left" : "h-7 max-w-28"}`}>
      {image && (url || thumbnailUrl) ? <img loading="lazy" src={url || thumbnailUrl} alt={name} className="h-6 w-6 object-cover" /> : <><FileText className="size-4 shrink-0" /><span className="truncate">{name}</span></>}
    </button>}
    {typeof document !== "undefined" && createPortal(<AnimatePresence>{open && position && <motion.div ref={panel} id={id} tabIndex={-1} data-selector-trigger={id} role="dialog" aria-label={`${name} preview`} aria-modal={expanded || undefined} data-work-flow-popover initial={{ opacity: 0, scale: reduced ? 1 : .94, y: reduced ? 0 : 5 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: reduced ? 1 : .96, y: reduced ? 0 : 3 }} transition={{ duration: reduced ? 0 : .16, ease: "easeOut" }} onPointerEnter={() => clear()} onPointerLeave={leave} onFocus={() => clear()} onBlur={leave} onClick={(event) => event.stopPropagation()} className="fixed z-[240] overflow-auto rounded-lg border border-[#d0d4e4] bg-white p-2 text-[#323338] shadow-[0_8px_30px_rgba(0,0,0,.2)]" style={position}>
      {expanded && previewAssets?.length > 1 && <div className="mb-2 flex items-center justify-between gap-3 px-1">
        <p aria-live="polite" className="min-w-0 truncate text-sm font-semibold">{name}</p>
        <FilePreviewNavigation index={fileIndex} count={previewAssets.length} onStep={step}/>
      </div>}
      <div className={`relative flex items-center justify-center rounded bg-[#f5f6f8] pl-10 pr-9 ${expanded ? `min-h-44 ${previewAssets?.length > 1 ? "h-[calc(100%-6rem)]" : "h-[calc(100%-3rem)]"}` : "h-44"}`}>
        {preview ? <FilePreviewContent preview={preview} name={name} />
          : pdf && url && expanded ? <DocumentViewport key={url} pages><PdfPages url={url} annotations={[]} fillWidth /></DocumentViewport>
          : pdf && url ? <iframe src={url} title={name} className="h-full w-full border-0" />
          : image && url && !error && expanded ? <DocumentViewport key={url}><img src={url} alt={name} onError={() => setError("Image preview unavailable. Try downloading the file." )} className="block h-auto w-full" /></DocumentViewport>
          : image && url && !error ? <img src={url} alt={name} onError={() => setError("Image preview unavailable. Try downloading the file.")} className="max-h-full max-w-full object-contain" />
          : media && url && !error ? (kind === "audio"
            ? <audio controls src={url} aria-label={name} className="w-full" onError={() => setError("Audio playback unavailable. Try downloading the file.")} />
            : <video controls playsInline src={url} aria-label={name} className="max-h-full max-w-full" onError={() => setError("Video playback unavailable. Try downloading the file.")} />)
          : <div className="text-center text-xs text-[#676879]"><FileText className="mx-auto mb-2 size-10" />
            {error || (!clean ? "Preview awaiting security scan" : !kind ? "Preview unavailable for this file type. Use Download file to save a copy." : media && !expanded ? "Open preview to play this file." : "Loading preview…")}
          </div>}
        <div className="absolute left-1 top-2 flex flex-col gap-1">{!hideVersion && <button type="button" className={control} aria-label="File version details" onClick={() => setDetails(!details)}>V{version?.versionNumber || 1}</button>}<button type="button" className={control} aria-label="Download file" disabled={!clean} onClick={() => onDownload(asset)}><Download className="size-4" /></button>{url && !error && mime !== "image/svg+xml" && <a className={control} href={url} target="_blank" rel="noreferrer" aria-label="Open full size preview"><ExternalLink className="size-4" /></a>}</div>
        <button type="button" className={`${control} absolute right-1 top-1`} aria-label="More file details" aria-expanded={details} onClick={() => setDetails(!details)}><MoreHorizontal className="size-4" /></button>
      </div>
      <div className="flex items-center gap-1 pt-2"><span className="min-w-0 flex-1"><span className="block truncate text-sm" title={name}>{name}</span>{asset.author && <span className="block truncate text-xs text-slate-500">{asset.author}{asset.createdAt ? ` · ${new Date(asset.createdAt).toLocaleDateString()}` : ""}</span>}</span><button type="button" className={control} aria-label="File information" onClick={() => setDetails(!details)}><History className="size-4" /></button><button type="button" className={control} aria-label="Close file preview" onClick={closeAndRestoreFocus}><X className="size-4" /></button></div>
      {details && <div className="border-t border-[#e6e9ef] pt-2 text-xs text-[#676879]">Version {version?.versionNumber || 1} · {version?.contentType || "Unknown type"}{version?.sizeBytes ? ` · ${Math.ceil(version.sizeBytes / 1024)} KB` : ""}{version?.createdAt && <p className="mt-1">Uploaded {new Date(version.createdAt).toLocaleString()}</p>}</div>}
    </motion.div>}</AnimatePresence>, document.body)}
  </>;
}
