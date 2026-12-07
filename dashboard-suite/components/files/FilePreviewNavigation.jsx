"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";

export function fileArrowDirection(event) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return 0;
  if (event.target?.closest?.("input, textarea, select, [contenteditable], [role=combobox], [role=listbox], [data-file-arrow-controls], audio, video")) return 0;
  return event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
}

export default function FilePreviewNavigation({ index, count, onStep }) {
  if (index < 0 || count < 2) return null;
  const control = "grid size-9 place-items-center rounded-lg border border-slate-300 bg-white hover:bg-slate-100 focus-visible:outline-2 disabled:opacity-40";
  return <div className="flex shrink-0 items-center gap-2" aria-label="File navigation">
    <button type="button" className={control} aria-label="Previous file" aria-keyshortcuts="ArrowLeft" disabled={index === 0} onClick={() => onStep(-1)}><ChevronLeft size={18}/></button>
    <span role="status" className="text-xs tabular-nums text-slate-600">{index + 1} of {count}</span>
    <button type="button" className={control} aria-label="Next file" aria-keyshortcuts="ArrowRight" disabled={index === count - 1} onClick={() => onStep(1)}><ChevronRight size={18}/></button>
  </div>;
}
