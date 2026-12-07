"use client";

import { Bug } from "lucide-react";

export default function BugReportMenuItem({ onClose }) {
  return <button type="button" role="menuitem" onClick={() => {
    onClose?.();
    window.dispatchEvent(new Event("rebuildit:report-bug"));
  }} className="flex w-full items-center gap-2 border-t border-slate-200 px-3 py-2 text-left text-sm text-orange-600 hover:bg-orange-50 focus:bg-orange-50">
    <Bug className="size-4" />Report bug
  </button>;
}
