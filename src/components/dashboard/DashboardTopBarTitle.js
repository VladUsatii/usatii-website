"use client";

import Image from "next/image";
import { DashboardNotificationsButton } from "@/components/dashboard/DashboardNotificationsButton";
import { DashboardCollaborationPresence } from "@/components/dashboard/DashboardCollaborationPresence";
import { useDashboardTabs } from "@/components/dashboard/DashboardTabs";

export function DashboardTopBarTitle({ isReadOnly = false, currentUserId = "" }) {
  const { activeTab, activeTabLabel, playground } = useDashboardTabs();

  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        {!playground && <Image src="/brand/usatii-media-orb-icon.png" width={38} height={38} alt="USATII logo" className="h-9 w-9 shrink-0" />}
        <h1 className="truncate font-brand text-xl font-semibold uppercase tracking-tight text-slate-900 sm:text-2xl">
          {activeTabLabel || "Overview"}
        </h1>
      </div>
      {activeTab === "accounting" && <div id="accounting-header-search" className="min-w-0 max-w-[600px] flex-1" />}
      <div className="flex shrink-0 items-center gap-2">
        <DashboardCollaborationPresence currentUserId={currentUserId} />
        <DashboardNotificationsButton isReadOnly={isReadOnly} />
      </div>
    </div>
  );
}
