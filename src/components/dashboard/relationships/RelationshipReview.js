"use client";
import SiteSelect from "@/components/ui/Selector";
import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ConnectionDisclosure } from "./ConnectionDisclosure";
import { RELATIONSHIP_LABELS } from "@/lib/relationships/shared";

export async function relationshipRequest(payload, signal) {
  const response = await fetch("/api/dashboard/relationships", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), cache: "no-store", signal });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Unable to update connections.");
  window.dispatchEvent(new Event("relationships-changed"));
  return data;
}
function SuggestionRow({ item, anchor, checked, relation, disabled, onSelect, onRelation }) {
  const [open, setOpen] = useState(false);
  const reduced = useReducedMotion();
  return <motion.li layout={!reduced} className="py-2.5">
    <div className="flex items-start gap-2.5">
      <input type="checkbox" aria-label={`Select ${item.target.label}`} checked={checked} disabled={disabled} onChange={onSelect} className="mt-1 h-3.5 w-3.5 shrink-0 accent-slate-900" />
      <div className="min-w-0 flex-1"><a href={item.target.href} className="block truncate text-sm font-medium text-slate-900">{item.target.label}</a><p className="mt-0.5 text-xs text-slate-500">{item.target.sourceLabel}{item.conflicts.length ? <span className="ml-1.5 text-amber-700">Check details</span> : null}</p></div>
      <button type="button" aria-label={`${open ? "Hide" : "Show"} details for ${item.target.label}`} aria-expanded={open} onClick={()=>setOpen(value=>!value)} className="min-h-8 shrink-0 rounded px-1.5 text-xs text-slate-500 hover:bg-slate-50"><motion.svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-4 w-4" initial={false} animate={{rotate:open?180:0}} transition={{duration:reduced?0:0.18}}><path d="m4 6 4 4 4-4" /></motion.svg></button>
    </div>
    <AnimatePresence initial={false}>{open ? <motion.div initial={{height:0,opacity:0}} animate={{height:"auto",opacity:1}} exit={{height:0,opacity:0}} transition={{duration:reduced?0:0.18}} className="overflow-hidden"><div className="ml-6 space-y-3 pb-1 pt-3 text-xs">
      <p className="text-slate-600">{item.evidence.map(e=>e.label).join(" · ")}</p>
      {item.conflicts.length ? <p className="text-amber-700">{item.conflicts.join(" · ")}. Double-check before connecting.</p> : null}
      <div className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3"><div className="min-w-0 break-words"><p className="mb-1 font-medium">This customer</p>{[anchor.email,anchor.phone,anchor.address].filter(Boolean).map((value,i)=><p key={i} className="text-slate-500">{value}</p>)}</div><div className="min-w-0 break-words"><p className="mb-1 font-medium">This record</p>{[item.target.email,item.target.phone,item.target.address].filter(Boolean).map((value,i)=><p key={i} className="text-slate-500">{value}</p>)}</div></div>
      <label className="flex items-center justify-between gap-2 text-slate-500">Connect as<SiteSelect aria-label={`Relationship for ${item.target.label}`} value={relation} onChange={onRelation} disabled={disabled} className="min-w-0 max-w-[65%] rounded-md border border-slate-200 bg-white p-1.5 text-slate-800">{Object.entries(RELATIONSHIP_LABELS).filter(([key])=>!["responsible_for","participates_in"].includes(key)&&(key!=="same_person"||["customer","communication_contact","app_lead","quote_request","live_chat"].includes(item.target.type))).map(([key,label])=><option key={key} value={key}>{label}</option>)}</SiteSelect></label>
      {relation==="same_person"?<p className="text-slate-500">Both records stay saved.</p>:null}
    </div></motion.div> : null}</AnimatePresence>
  </motion.li>;
}
export function RelationshipReview({ bundle, onUpdated, compact = false }) {
  const [selected, setSelected] = useState({}), [types,setTypes] = useState({}), [busy,setBusy] = useState(false), [error,setError] = useState(""), [message,setMessage] = useState("");
  const signature = bundle.suggestions.map(item=>`${item.id}:${item.revision}`).join("|");
  useEffect(()=>{setSelected(Object.fromEntries(bundle.suggestions.map(item=>[item.id,item.preselected])));setTypes(Object.fromEntries(bundle.suggestions.map(item=>[item.id,item.relationshipType])));},[signature]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = bundle.suggestions.filter(item=>selected[item.id]);
  async function review(action) {
    setBusy(true);setError("");setMessage("");
    try { const data=await relationshipRequest({operation:"review",anchorRef:{type:bundle.anchor.type,id:bundle.anchor.id},action,requestId:crypto.randomUUID(),selections:chosen.map(item=>({id:item.id,revision:item.revision,relationshipType:types[item.id]}))});onUpdated(data);setMessage(action==="confirm"?`${chosen.length} connected.`:"Skipped."); }
    catch(e){setError(e.message);}finally{setBusy(false);}
  }
  async function undo(link) {
    setBusy(true);setError("");
    try { await relationshipRequest({operation:"undo",linkId:link.id,requestId:crypto.randomUUID()}); const response=await fetch(`/api/dashboard/relationships?type=${encodeURIComponent(bundle.anchor.type)}&id=${encodeURIComponent(bundle.anchor.id)}`,{cache:"no-store"});const data=await response.json();if(!response.ok)throw new Error(data.error);onUpdated(data);setMessage("Connection removed. Both records are still saved."); }
    catch(e){setError(e.message);}finally{setBusy(false);}
  }
  const more = Object.entries(bundle.discoveryPages||{}).filter(([,page])=>page.hasMore);
  async function moreSuggestions(){setBusy(true);setError("");try{const data=await relationshipRequest({operation:"discover",anchorRef:{type:bundle.anchor.type,id:bundle.anchor.id},cursors:Object.fromEntries(more.map(([type,page])=>[type,page.nextCursor]))});onUpdated(data);}catch(e){setError(e.message);}finally{setBusy(false);}}
  return <div className="space-y-3">
    <div><p className="text-sm font-medium text-slate-900">For {bundle.anchor.name || bundle.anchor.label}</p><p className="mt-1 text-xs text-slate-500">Pick what belongs together.</p></div>
    {error?<p role="alert" className="text-sm text-rose-700">{error}</p>:null}{message?<p role="status" className="text-sm text-emerald-700">{message}</p>:null}
    <ul className="max-h-[260px] overflow-y-auto divide-y divide-slate-100 pr-1">
      {bundle.suggestions.map(item=><SuggestionRow key={item.id} item={item} anchor={bundle.anchor} checked={Boolean(selected[item.id])} relation={types[item.id]||item.relationshipType} disabled={busy||!bundle.canReview} onSelect={e=>setSelected(current=>({...current,[item.id]:e.target.checked}))} onRelation={e=>setTypes(current=>({...current,[item.id]:e.target.value}))} />)}
    </ul>
    {!bundle.suggestions.length?<p className="py-2 text-sm text-slate-500">No new matches.</p>:null}
    {bundle.canReview&&bundle.suggestions.length?<div className={`flex flex-wrap gap-2 ${compact?"":"border-t border-slate-200 pt-3"}`}><button disabled={busy||!chosen.length||chosen.length>200} onClick={()=>review("confirm")} className="inline-flex items-center gap-2 rounded border border-slate-900 bg-slate-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-40">{busy ? "Saving…" : `Connect ${chosen.length}`}</button><button disabled={busy||!chosen.length||chosen.length>200} onClick={()=>review("reject")} className="rounded border border-slate-300 px-3 py-2 text-xs disabled:opacity-40">Skip</button>{chosen.length>200?<p className="text-xs text-amber-800">Review up to 200 connections per batch.</p>:null}</div>:null}
    {!bundle.canReview?<p className="text-xs text-slate-500">You can look at these matches, but you cannot change them.</p>:null}
    {more.length?<button disabled={busy} onClick={moreSuggestions} className="flex items-center gap-1 text-xs font-semibold text-slate-600">More matches</button>:null}
    {bundle.connections.length?<ConnectionDisclosure className="border-t border-slate-100" title={`Connected (${bundle.connections.length})`}><ul className="mt-2 divide-y divide-slate-100">{bundle.connections.map(link=><li key={link.id} className="flex items-center gap-3 py-2"><div className="min-w-0 flex-1"><a className="text-sm font-medium underline decoration-slate-300" href={link.target.href}>{link.target.label}</a><p className="text-xs text-slate-500">{RELATIONSHIP_LABELS[link.relationshipType]} · {link.target.sourceLabel} · {link.target.status||"Status unavailable"}</p></div>{link.canUndo?<button aria-label={`Undo connection to ${link.target.label}`} disabled={busy} onClick={()=>undo(link)} className="rounded p-2 text-slate-500 hover:bg-slate-100">Undo</button>:null}</li>)}</ul></ConnectionDisclosure>:null}
    {bundle.people?.length?<ConnectionDisclosure className="border-t border-slate-100" title="People on this job">{bundle.people.map(person=><p key={`${person.type}:${person.id}`} className="mt-1 text-sm">{person.name} <span className="text-xs text-slate-500">· {person.basis}</span></p>)}</ConnectionDisclosure>:null}
  </div>;
}
