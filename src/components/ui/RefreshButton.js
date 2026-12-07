"use client";

import { RefreshCw } from "lucide-react";

export default function RefreshButton({ label = "Refresh", busy = false, disabled = false, className = "", ...props }) {
  return <button {...props} type="button" aria-label={label} title={label} aria-busy={busy} disabled={disabled || busy} className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D1B064] disabled:opacity-50 ${className}`}><RefreshCw aria-hidden="true" className={`h-4 w-4 ${busy ? "motion-safe:animate-spin" : ""}`} /></button>;
}
