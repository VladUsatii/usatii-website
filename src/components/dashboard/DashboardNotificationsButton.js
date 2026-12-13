"use client";

import AnimatedMenu from "@/components/ui/AnimatedMenu";
import { AnimatePresence } from "framer-motion";

import styles from "./NotificationInbox.module.css";
import { Bell, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useDismissibleLayer } from "@/components/dashboard/useDismissibleLayer";
import { AccountChangeLogPanel } from "@/components/dashboard/AccountChangeLogPanel";

export function DashboardNotificationsButton({ isReadOnly = false }) {
  const [open, setOpen] = useState(false);
  const [workFlowCount, setWorkFlowCount] = useState(0);
  const [accountCount, setAccountCount] = useState(0);
  const unreadCount = workFlowCount + accountCount;
  const [refreshVersion, setRefreshVersion] = useState(0);
  const refreshCount = useCallback(() => setRefreshVersion((version) => version + 1), []);
  useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      if (document.visibilityState === "hidden") return;
      const options = { cache: "no-store", signal: controller.signal };
      await Promise.allSettled([
        fetch("/api/work-flow/v1/notifications?unread=1&limit=1", options).then(async response => {
          if (!response.ok) return;
          const payload = await response.json();
          if (!controller.signal.aborted) setWorkFlowCount(Number(payload.data?.unreadCount) || 0);
        }),
        fetch("/api/account/change-log?count=1", options).then(async response => {
          if (!response.ok) return;
          const payload = await response.json();
          if (!controller.signal.aborted) setAccountCount(Number(payload.unreadCount) || 0);
        }),
      ]);
    };
    const resync = () => refresh();
    void resync();
    const timer = window.setInterval(() => refresh(), 15000);
    window.addEventListener("focus", resync);
    return () => {
      controller.abort();

      window.clearInterval(timer);
      window.removeEventListener("focus", resync);
    };
  }, [refreshVersion]);
  const panelRef = useDismissibleLayer(open,()=>setOpen(false));

  return (
    <div className="relative flex justify-end" ref={panelRef}>
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 shadow-sm transition hover:border-[#D1B064] hover:bg-[#FFF7DD] hover:text-[#9A6A14] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D1B064]"
        aria-expanded={open}
        aria-label={open ? "Close notifications panel" : "Open notifications panel"}
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && <span data-notification-count role="status" aria-label={`${unreadCount} unread notifications`} className="absolute -right-1 -top-1 min-w-5 rounded-full bg-red-600 px-1 text-[10px] font-semibold leading-5 text-white">{unreadCount > 99 ? "99+" : unreadCount}</span>}
      </button>

      {<AnimatePresence>{open ? (
        <AnimatedMenu className="absolute right-0 top-full z-40 mt-2 w-[min(92vw,28rem)] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
            <div>
              <h2 className="text-base font-semibold text-slate-950">Notifications</h2>
            </div>
            <button
              type="button"
              onClick={() => { setOpen(false); panelRef.current?.querySelector("button")?.focus(); }}
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-slate-600 focus-visible:outline-offset-2"
              aria-label="Close notifications"
            >
              <X aria-hidden="true" size={18} strokeWidth={1.75} />
            </button>
          </div>

          {isReadOnly ? (
            <p className="m-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Viewing only. Actions are unavailable.
            </p>
          ) : null}

          <div className={styles.feed}>
            <AccountChangeLogPanel refreshKey={unreadCount} onNotificationsSeen={refreshCount} />
          </div>
        </AnimatedMenu>
      ) : null}</AnimatePresence>}
    </div>
  );
}
