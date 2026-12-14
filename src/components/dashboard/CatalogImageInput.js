"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { ImagePlus, X } from "lucide-react";
export const CATALOG_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
export const CATALOG_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export default function CatalogImageInput({ imageUrl, file, onFileChange, onUrlChange, disabled }) {
  const input = useRef(null);
  const [dragging, setDragging] = useState(false), [error, setError] = useState("");
  const preview = useMemo(() => file ? URL.createObjectURL(file) : "", [file]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  function choose(files) {
    if (disabled) return;
    setDragging(false); setError("");
    if (files.length !== 1) { setError("Choose one picture per product."); return; }
    const selected = files[0];
    if (!CATALOG_IMAGE_TYPES.includes(selected.type)) { setError("Choose a JPG, PNG, WebP, or GIF picture."); return; }
    if (selected.size > CATALOG_IMAGE_MAX_BYTES) { setError("Choose a picture smaller than 10 MB."); return; }
    onFileChange(selected);
  }
  return <section className="sm:col-span-2 lg:col-span-3" aria-label="Product picture">
    <p className="mb-2 text-xs font-bold text-slate-500">Product picture</p>
    <div onDragOver={event => { event.preventDefault(); if (!disabled) setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={event => { event.preventDefault(); choose(event.dataTransfer.files); }} className={`flex items-center gap-4 rounded-xl border-2 border-dashed p-4 ${dragging ? "border-[#9b7a2f] bg-amber-50" : "border-slate-300 bg-slate-50"}`}>
      {(preview || imageUrl) ? <Image unoptimized width={96} height={96} src={preview || imageUrl} alt="Product picture preview" className="h-24 w-24 rounded-lg bg-white object-contain" /> : <ImagePlus className="h-10 w-10 shrink-0 text-slate-400" />}
      <div className="min-w-0 flex-1"><button type="button" disabled={disabled} onClick={() => input.current?.click()} className="text-left text-sm font-bold text-slate-800 hover:underline disabled:opacity-50">Drop a picture here or choose a file</button><p className="mt-1 text-xs text-slate-500">JPG, PNG, WebP, GIF · up to 10 MB</p>{file && <p className="mt-2 truncate text-xs text-slate-600">{file.name} · uploads when you save</p>}</div>
      {(file || imageUrl) && <button type="button" disabled={disabled} aria-label="Remove product picture" onClick={() => { onFileChange(null); onUrlChange(""); setError(""); }} className="rounded-lg p-2 hover:bg-slate-200"><X className="h-4 w-4" /></button>}
      <input ref={input} type="file" accept={CATALOG_IMAGE_TYPES.join(",")} disabled={disabled} aria-label="Choose product picture" className="sr-only" onChange={event => { if (event.target.files?.length) choose(event.target.files); event.target.value = ""; }} />
    </div>
    {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    <details className="mt-2 text-xs text-slate-500"><summary className="cursor-pointer">Use an image link instead</summary><input aria-label="Image URL" type="url" value={imageUrl?.startsWith("/api/dashboard/catalog/") ? "" : imageUrl || ""} disabled={disabled} onChange={event => { onFileChange(null); onUrlChange(event.target.value); }} className="mt-2 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm" /></details>
  </section>;
}
