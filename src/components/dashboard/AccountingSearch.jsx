"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X } from "lucide-react";
import { useDismissibleLayer } from "./useDismissibleLayer";

export default function AccountingSearch({ tabs, navigate, inspect, openEntity, recent = [], advanced, reports = [], revision = 0 }) {
  const host = typeof document === "undefined" ? null : document.getElementById("accounting-header-search");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState(null);
  const root = useDismissibleLayer(open, () => setOpen(false));
  const term = query.trim();
  useEffect(() => {
    if (!open || term.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const sources = ["Transactions", "Customer", "Vendor", "Account"];
      const results = await Promise.allSettled(sources.map(async (source) => {
        const params = new URLSearchParams({ search: term, limit: "6" });
        if (source !== "Transactions") params.set("entityType", source);
        const endpoint = source === "Transactions" ? "transactions" : "entities";
        const response = await fetch("/api/dashboard/accounting/" + endpoint + "?" + params, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw Error(source);
        return (await response.json()).items;
      }));
      if (!controller.signal.aborted) setResult({ term, sources, results });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, term, revision]);
  function select(action) { setOpen(false); setQuery(""); setResult(null); action(); }
  const tools = tabs.filter(t => !term || t.label.toLowerCase().includes(term.toLowerCase())).slice(0,term ? 8 : 9);
  const matches = result?.term === term ? result : null;
  const reportMatches = term.length >= 2 ? reports.filter(r => (r.summary?.title || r.reportName || "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().includes(term.toLowerCase())).slice(0,6) : [];
  const search = <div ref={root} onKeyDown={e => {
    if (!["ArrowDown","ArrowUp"].includes(e.key)) return;
    const options = Array.from(root.current.querySelectorAll("[data-search-menu] button"));
    if (!options.length) return;
    e.preventDefault();
    const current = options.indexOf(document.activeElement);
    options[e.key === "ArrowDown" ? (current + 1) % options.length : (current <= 0 ? options.length - 1 : current - 1)].focus();
  }} className="accounting-nav-search relative w-full">
    <div className="flex h-8 items-center gap-2 rounded-md border border-transparent bg-[#f1f3f5] px-2.5 focus-within:border-blue-600 focus-within:ring-1 focus-within:ring-blue-600">
      <Search size={17} aria-hidden="true"/>
      <input type="search" aria-label="Search Accounting" className="min-w-0 flex-1 bg-transparent text-sm outline-none" placeholder="Navigate. Find transactions, contacts, reports, and more." value={query}
        onFocus={() => setOpen(true)} onChange={e => { setQuery(e.target.value); setOpen(true); }}/>
      {query && <button aria-label="Clear search" onClick={() => {setQuery(""); root.current.querySelector("input").focus();}}><X size={16}/></button>}
    </div>
    {open && <div data-search-menu className="absolute inset-x-0 top-full z-50 mt-1 max-h-[55vh] overflow-auto rounded-lg border border-slate-200 bg-white p-3 text-sm shadow-xl">
      {!term && recent.length > 0 && <section><h3 className="font-semibold">Recent transactions</h3>{recent.slice(0,5).map(row => <button key={row.id} className="block w-full rounded px-2 py-2 text-left hover:bg-slate-100" onClick={() => select(() => inspect(row.id))}>{[row.entityType, row.docNumber || row.qboId, row.txnDate, row.vendorName || row.customerName].filter(Boolean).join(" · ")}</button>)}</section>}
      {tools.length > 0 && <h3 className="mb-1 font-semibold">Navigate</h3>}
      {tools.map(t => <button className="block w-full rounded px-2 py-2 text-left hover:bg-slate-100" key={t.id} onClick={() => select(() => navigate(t.id))}>{t.label}</button>)}
      {term.length >= 2 && !matches && <p role="status">Searching accounting records…</p>}
      {reportMatches.length > 0 && <section><h3 className="mt-3 font-semibold">Reports</h3>{reportMatches.map(r => <button key={r.id} className="block w-full px-2 py-2 text-left hover:bg-slate-100" onClick={() => select(() => openEntity({...r, entityType:"@report", qboId:r.id, displayName:r.summary?.title || r.reportName}))}>{r.summary?.title || r.reportName}</button>)}</section>}
      {matches?.results.map((r,i) => <section key={matches.sources[i]}>
        {r.status === "rejected" ? <p role="status">{matches.sources[i]} search unavailable.</p> : r.value.length > 0 && <>
          <h3 className="mt-3 font-semibold">{matches.sources[i]}</h3>
          {r.value.map(row => <button key={row.id} className="block w-full rounded px-2 py-2 text-left hover:bg-slate-100" onClick={() => select(() => i === 0 ? inspect(row.id) : openEntity(row))}>
            {i === 0 ? [row.entityType, row.docNumber || row.qboId, row.txnDate, row.vendorName || row.customerName].filter(Boolean).join(" · ") : row.displayName || row.name}
          </button>)}</>}
      </section>)}
      {matches && !tools.length && !reportMatches.length && matches.results.every(r => r.status === "fulfilled" && !r.value.length) && <p>No matching accounting records.</p>}
      <button className="mt-2 border-t px-2 py-2 text-blue-700" onClick={() => select(() => advanced(term))}>{term ? "Show more transactions" : "Advanced transaction search"}</button>
    </div>}
  </div>;
  return host ? createPortal(search, host) : search;
}
