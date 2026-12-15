"use client";

import {useEffect, useState} from "react";
import {Download, FileText, ImagePlus, Loader2, X} from "lucide-react";
import {isIncludedEstimateLine} from "@/lib/estimator-calculations";

function pictureUrl(line) {
  return line.catalogProductId ? `/api/dashboard/catalog/${line.catalogProductId}/image` : "";
}

export default function CustomerVisionBoard({customer,onUpdate}) {
  const entries = (customer.entries || []).filter(row=>row.status !== "Archived" && !row.metadata?.archived);
  const estimates = entries.filter(row=>row.metadata?.estimate);
  const boards = entries.filter(row=>row.kind === "vision_board");
  const [selected,setSelected] = useState("");
  const [workflow,setWorkflow] = useState(null);
  const [preview,setPreview] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const estimate = estimates.find(row=>row.id===selected) || estimates[0];
  const lines = (estimate?.metadata?.lineItems || []).filter(isIncludedEstimateLine);

  useEffect(()=>{
    if (!workflow) { setPreview(""); return; }
    const url = URL.createObjectURL(workflow);
    setPreview(url);
    return ()=>URL.revokeObjectURL(url);
  },[workflow]);

  async function generate() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const body = new FormData();
      if (estimate) body.set("estimateId",estimate.id);
      if (workflow) body.set("workflow",workflow);
      const response = await fetch(`/api/dashboard/customers/${customer.id}/vision-board`,{method:"POST",body});
      const result = await response.json().catch(()=>({}));
      if (!response.ok || !result.entry) throw new Error(result.error?.message || result.error || "Unable to generate the vision board.");
      await onUpdate({fileEntry:result.entry});
      setWorkflow(null);
    } catch (e) {setError(e.message);}
    finally {setBusy(false);}
  }

  return <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
    <h2 className="text-lg font-bold">Vision Board</h2>
    <p className="mt-1 text-sm text-slate-600">Generate a landscape PDF with product photos, captions, and signature and date lines.</p>
    <div className="mt-5 grid gap-5 lg:grid-cols-2">
      <div>
        <label className="block text-sm font-semibold">Estimate
          <select disabled={busy || !estimates.length} value={estimate?.id || ""} onChange={e=>setSelected(e.target.value)}
            className="mt-2 block w-full rounded-lg border border-slate-300 bg-white p-2">
            {!estimates.length && <option value="">No estimates yet</option>}
            {estimates.map(row=><option key={row.id} value={row.id}>{row.title} · #{row.id}</option>)}
          </select>
        </label>
        <ul className="mt-3 max-h-64 divide-y overflow-auto">
          {lines.map((line,index)=><li key={estimate.id + "-" + (line.id || index)} className="flex items-center gap-3 py-2 text-sm">
            {pictureUrl(line) && <img className="h-12 w-12 rounded object-contain" src={pictureUrl(line)} alt="" onError={e=>{e.currentTarget.hidden=true;}}/>}
            <span>{line.description || line.name || line.category || "Product"}</span>
          </li>)}
        </ul>
        {!lines.length && <p className="text-sm text-slate-500">Add products in Estimates or upload a workflow image to create a board.</p>}
      </div>
      <div>
        <h3 className="text-sm font-semibold">Half-sheet workflow <span className="font-normal text-slate-500">· Optional</span></h3>
        <div className="relative mt-2">
          <label className="flex min-h-44 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-violet-200 bg-violet-50/40 p-3 text-center text-sm focus-within:ring-2 focus-within:ring-violet-600">
            <input type="file" className="sr-only" disabled={busy} accept="image/jpeg,image/png,image/webp" onChange={e=>{
              const file=e.target.files?.[0];
              e.target.value="";
              if (!file) return;
              if (file.size > 4*1024*1024) {setError("Choose a workflow image up to 4 MB.");return;}
              setError(""); setWorkflow(file);
            }}/>
            {preview ? <img src={preview} alt="Workflow preview" className="max-h-48 w-full object-contain"/> : <ImagePlus className="mb-3 text-violet-700"/>}
            <span className="font-semibold text-violet-800">{workflow?"Replace image":"Choose workflow image"}</span>
            <span className="text-xs text-slate-500">PNG, JPG or WebP up to 4 MB · Fits the right half without cropping</span>
          </label>
          {workflow && <button disabled={busy} type="button" onClick={()=>setWorkflow(null)} aria-label="Remove workflow image" className="absolute right-2 top-2 rounded-full border bg-white p-1"><X size={16}/></button>}
        </div>
      </div>
    </div>
    {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
    <div className="mt-5 flex justify-end">
      <button type="button" disabled={busy || (!lines.length && !workflow)} onClick={generate} className="inline-flex items-center gap-2 rounded-lg bg-violet-800 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
        {busy?<Loader2 className="animate-spin" size={16}/>:<FileText size={16}/>}{busy?"Generating…":"Generate vision board"}
      </button>
    </div>
    <h3 className="mt-6 border-t pt-4 font-semibold">Saved vision boards</h3>
    {!boards.length && <p className="mt-2 text-sm text-slate-500">Your PDFs will appear here.</p>}
    {boards.map(board=>{
      const url=`/api/dashboard/customers/${customer.id}/files/${board.id}`;
      return <div key={board.id} className="flex items-center justify-between gap-4 border-b py-3 text-sm">
        <a href={url+"?raw=1"} target="_blank" rel="noopener noreferrer" className="font-semibold text-violet-800 hover:underline">{board.title}
          <span className="block text-xs font-normal text-slate-500">{new Date(board.createdAt).toLocaleString()} · {board.metadata.hasWorkflow?"Includes workflow":"Products"}</span>
        </a>
        <a href={url+"?download=1"} aria-label={`Download ${board.title}`}><Download size={18}/></a>
      </div>;
    })}
  </section>;
}
