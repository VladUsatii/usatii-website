"use client";

import { Children, useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChevronRight } from "lucide-react";

export function OverviewSectionDeck({ sections = [], children }) {
  const panels = Children.toArray(children);
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(() => new Set());
  const reduce = useReducedMotion();
  const transition = { duration: reduce ? 0 : .18, ease: "easeOut" };
  useEffect(() => {
    const reveal = event => { setOpen(true); setExpanded(current => new Set([...current, event.detail])); };
    window.addEventListener("dashboard-analytics-open", reveal);
    return () => window.removeEventListener("dashboard-analytics-open", reveal);
  }, []);
  function toggle(id) {
    setExpanded(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }
  return <div id="dashboard-analytics">
    <button type="button" aria-expanded={open} aria-controls="analytics-details" onClick={() => setOpen(!open)} style={{ fontFamily: "var(--font-sans), sans-serif" }} className="flex min-h-10 items-center gap-2 rounded-lg px-2 text-sm font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D1B064]">
      <motion.span animate={{ rotate: open ? 90 : 0 }} transition={transition}><ChevronRight className="h-4 w-4" /></motion.span>View analytics details
    </button>
    <AnimatePresence initial={false}>{open && <motion.div id="analytics-details" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={transition} className="overflow-hidden">
      <div className="ml-4 border-l border-slate-200 pl-3 sm:ml-5 sm:pl-4">
        {sections.map((section, index) => <section key={section.id} id={section.id} className="border-b border-slate-200/70 last:border-0">
          <h2 className="!m-0 !text-sm !font-medium !tracking-normal"><button type="button" id={`${section.id}-toggle`} aria-expanded={expanded.has(section.id)} aria-controls={`${section.id}-content`} onClick={() => toggle(section.id)} style={{ fontFamily: "var(--font-sans), sans-serif" }} className="flex min-h-11 w-full items-center gap-2 py-3 text-left text-sm font-medium tracking-normal text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D1B064]">
            <motion.span animate={{ rotate: expanded.has(section.id) ? 90 : 0 }} transition={transition}><ChevronRight className="h-3.5 w-3.5 text-slate-400" /></motion.span>{section.label}
          </button></h2>
          <AnimatePresence initial={false}>{expanded.has(section.id) && <motion.div id={`${section.id}-content`} role="region" aria-labelledby={`${section.id}-toggle`} initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={transition} className="overflow-hidden"><div className="pb-5 pt-1 sm:pl-5">{panels[index]}</div></motion.div>}</AnimatePresence>
        </section>)}
      </div>
    </motion.div>}</AnimatePresence>
  </div>;
}
