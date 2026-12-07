"use client";

import { BarChart3, Contact, MessageSquare, Search, Settings2 } from "lucide-react";

const ITEMS = [
  { id: "threads", label: "Search", icon: Search },
  { id: "activity", label: "Activity", icon: MessageSquare },
  { id: "contacts", label: "Contacts", icon: Contact },
  { id: "analytics", label: "Stats", icon: BarChart3 },
  { id: "settings", label: "Settings", icon: Settings2 },
];

export function CommunicationsMobileNav({ activeView = "threads", onSelect = null }) {
  return (
    <nav aria-label="Calls sections" className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5 shadow-[0_-10px_28px_rgba(15,23,42,0.12)] backdrop-blur xl:hidden">
      <div className="mx-auto grid max-w-xl grid-cols-5 gap-1">
        {ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect?.(item.id)}
              aria-current={active ? "page" : undefined}
              className={`flex min-w-0 flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] font-semibold transition ${active ? "bg-slate-900 text-white" : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"}`}
            >
              <Icon className="h-4 w-4" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
