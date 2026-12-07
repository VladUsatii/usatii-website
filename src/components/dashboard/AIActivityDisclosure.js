"use client";

import { useId, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import AITransitText from "./AITransitText";
import { ChevronDown } from "lucide-react";

export default function AIActivityDisclosure({ label, children, className = "", inTransit = false, icon: Icon }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const reducedMotion = useReducedMotion();
  const transition = { duration: reducedMotion ? 0 : 0.2, ease: "easeInOut" };
  return <div className={`ai-activity-disclosure ${className}`}>
    <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)} className="flex max-w-full items-center gap-1.5 py-1 text-left text-[13px] leading-5 text-neutral-500 hover:text-neutral-800">
      {Icon ? <Icon size={15} aria-hidden="true" className="shrink-0 text-neutral-400"/> : null}
      <span className="min-w-0 break-words">{inTransit ? <AITransitText>{label}</AITransitText> : label}</span>
      <motion.span aria-hidden="true" className="inline-flex shrink-0" animate={{ rotate: open ? 180 : 0 }} transition={transition}><ChevronDown className="h-3.5 w-3.5" /></motion.span>
    </button>
    <AnimatePresence initial={false}>{open ? <motion.div id={id} key="activity" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={transition} className="overflow-hidden"><div className="space-y-2 pb-2 pt-2">{children}</div></motion.div> : null}</AnimatePresence>
  </div>;
}
