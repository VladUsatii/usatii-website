"use client";
import AnimatedMenu from "@/components/ui/AnimatedMenu";
import { AnimatePresence } from "framer-motion";

import { useState } from "react";
import { Clock3, ExternalLink, Filter } from "lucide-react";
import { formatDateTime } from "@/components/dashboard/communications/ui";
import { useDismissibleLayer } from "@/components/dashboard/useDismissibleLayer";

const RANGE_OPTIONS = [
  { id: "today", label: "Today" },
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
];

const FILTER_OPTIONS = [
  { id: "all", label: "All team activity" },
  { id: "calls", label: "Calls" },
  { id: "messages", label: "Messages" },
  { id: "missed", label: "Missed" },
];

const SCOPE_OPTIONS = [
  { id: "all", label: "All" },
  { id: "my", label: "My activity" },
];

function activityVerb(item) {
  const type = String(item?.type || "");
  if (type === "inbound_call") return "received a call from";
  if (type === "outbound_call") return "called";
  if (type === "missed_call") return "missed a call from";
  if (type === "inbound_message") return "received a message from";
  if (type === "outbound_message") return "messaged";
  if (type === "contact_created") return "created contact";
  if (type === "contact_updated") return "updated contact";
  if (type === "note_created") return "added a note for";
  if (type === "thread_closed") return "closed conversation with";
  if (type === "thread_reopened") return "reopened conversation with";
  if (type === "summary_generated") return "generated summary for";
  return type.replaceAll("_", " ");
}

export function ActivityView({
  items = [],
  loading = false,
  range = "7d",
  filter = "all",
  scope = "all",
  onChangeRange = null,
  onChangeFilter = null,
  onChangeScope = null,
  onOpenThread = null,
}) {
  const [filterOpen, setFilterOpen] = useState(false);
  const filterRef = useDismissibleLayer(filterOpen, () => setFilterOpen(false));
  const current = [RANGE_OPTIONS.find((o) => o.id === range)?.label, FILTER_OPTIONS.find((o) => o.id === filter)?.label, SCOPE_OPTIONS.find((o) => o.id === scope)?.label].filter(Boolean).join(" · ");
  return (
    <section className="min-h-0 space-y-3 overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-4 xl:h-full">
      <header className="flex items-center justify-between border-b border-slate-100 pb-3">
        <div><h3 className="font-semibold text-slate-900">Activity</h3><p className="text-xs text-slate-500">{current}</p></div>
        <div ref={filterRef} className="relative"><button type="button" onClick={() => setFilterOpen((open) => !open)} aria-expanded={filterOpen} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"><Filter className="h-3.5 w-3.5" />Filter</button>
        {<AnimatePresence>{filterOpen ? <AnimatedMenu className="absolute right-0 z-20 mt-2 w-56 rounded-xl border border-slate-200 bg-white p-3 shadow-lg">{[["Range", RANGE_OPTIONS, range, onChangeRange], ["Type", FILTER_OPTIONS, filter, onChangeFilter], ["Scope", SCOPE_OPTIONS, scope, onChangeScope]].map(([label, options, value, change]) => <fieldset key={label} className="mb-3 last:mb-0"><legend className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">{label}</legend>{options.map((option) => <button key={option.id} type="button" onClick={() => { change?.(option.id); setFilterOpen(false); }} className={`block w-full rounded-md px-2 py-1.5 text-left text-xs ${value === option.id ? "bg-slate-100 font-semibold" : "text-slate-600 hover:bg-slate-50"}`}>{option.label}</button>)}</fieldset>)}</AnimatedMenu> : null}</AnimatePresence>}</div>
      </header>

      <div className="space-y-2">
        {loading ? <p className="text-sm text-slate-500">Loading activity…</p> : null}
        {!loading && items.length === 0 ? <p className="text-sm text-slate-500">No activity in this range.</p> : null}

        {items.map((item) => (
          <article key={item.id} className="border-b border-slate-100 px-1 py-3 last:border-b-0">
            <p className="text-sm text-slate-900">
              <span className="font-semibold">{item.actorName || "System"}</span> {activityVerb(item)}{" "}
              <span className="font-semibold">{item.contactName || "a contact"}</span>
            </p>
            <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
              <p className="inline-flex items-center gap-1 text-xs text-slate-500">
                <Clock3 className="h-3.5 w-3.5" />
                {formatDateTime(item.createdAt)}
              </p>
              {item.threadId ? (
                <button
                  type="button"
                  onClick={() => onOpenThread?.(item.threadId)}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700 hover:border-slate-300"
                >
                  <ExternalLink className="h-3 w-3" />
                  Open thread
                </button>
              ) : null}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
