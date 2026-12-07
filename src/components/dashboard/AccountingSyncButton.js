"use client";
import { useEffect, useState } from "react";
import { AnimatePresence } from "framer-motion";
import AnimatedMenu from "@/components/ui/AnimatedMenu";
import RefreshButton from "@/components/ui/RefreshButton";

export default function AccountingSyncButton({ connection = {}, latestRun, busy, onRefresh, onDetails }) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(timer); }, []);
  const completed = Date.parse(connection.lastSuccessfulSync || "");
  const age = now - completed;
  const connected = Boolean(connection.realmId) && !connection.disconnectedAt && (!connection.status || connection.status === "connected");
  const failed = ["failed", "blocked"].includes(latestRun?.status);
  const outdated = !connected || failed || !Number.isFinite(completed) || age > 24 * 3600000;
  const stale = age > 2 * 3600000;
  const status = !connected ? "Not connected" : outdated ? "Outdated" : stale ? "Stale" : "Current";
  const tone = outdated ? "!border-rose-200 !bg-rose-50 !text-rose-600" : stale ? "!border-amber-200 !bg-amber-50 !text-amber-600" : "!border-emerald-200 !bg-emerald-50 !text-emerald-600";
  return <div className="flex justify-end"><div className="relative" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }} onKeyDown={event => { if (event.key === "Escape") setOpen(false); }}>
    <RefreshButton label={`Refresh QuickBooks · ${status}`} busy={busy} onClick={connected ? onRefresh : onDetails} className={tone} />
    <AnimatePresence>{open && <div className="absolute right-0 top-full z-40 w-64 pt-2"><AnimatedMenu className="p-3"><p className="text-sm font-medium text-slate-800">QuickBooks · {busy ? "Refreshing…" : status}</p><p className="mt-1 text-xs text-slate-500">{Number.isFinite(completed) ? `Last completed ${new Date(completed).toLocaleString()}` : "No completed refresh yet"}</p><button type="button" onClick={onDetails} className="mt-3 text-sm font-medium text-slate-700 underline underline-offset-4">View refresh status</button></AnimatedMenu></div>}</AnimatePresence>
  </div></div>;
}
