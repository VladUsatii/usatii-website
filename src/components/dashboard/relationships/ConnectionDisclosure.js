"use client";
import { ChevronDown } from "lucide-react";
import { useId, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";

export function ConnectionDisclosure({ title, children, className = "", defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  const reduced = useReducedMotion();
  return <div className={className}>
    <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)} className="flex w-full items-center justify-between gap-3 py-2 text-left text-xs text-slate-700 hover:text-slate-950">
      <span>{title}</span><motion.span aria-hidden="true" className="text-slate-400" animate={{ rotate: open ? 180 : 0 }} transition={{ duration: reduced ? 0 : .18 }}><ChevronDown size={14}/></motion.span>
    </button>
    <AnimatePresence initial={false}>{open ? <motion.div id={id} key="content" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: reduced ? 0 : 0.2, ease: "easeInOut" }} className="overflow-hidden"><div className="pb-3 pt-1">{children}</div></motion.div> : null}</AnimatePresence>
  </div>;
}
