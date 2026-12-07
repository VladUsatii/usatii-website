"use client";
import { DashboardHomeHero } from "./DashboardHomeHero";
import UploadToasts from "@/components/files/UploadToasts";

import { PlaygroundModeSync } from "@/components/dashboard/playground/PlaygroundSwitch";

import { AnimatePresence, motion } from "framer-motion";
import {
  BookOpen,
  Boxes,
  Calculator,
  CalendarClock,
  Users,
  ChevronLeft,
  ChevronRight,
  GraduationCap,
  KanbanSquare,
  LayoutDashboard,
  Library,
  Menu,
  MessagesSquare,
  Mail,
  Route,
  Workflow,
  Ruler,
  Sparkles,
  Clock3,
  X,
} from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { DashboardSoftphoneProvider } from "@/components/dashboard/DashboardSoftphoneProvider";
import { LiveOperationalGuide } from "@/components/dashboard/docs/LiveOperationalGuide";
import { PlatformUpdateModal } from "@/components/dashboard/PlatformUpdateModal";

function TabLoadingState() {
  return <div className="min-h-48 animate-pulse rounded-2xl bg-white" aria-label="Loading workspace" />;
}

const dynamicTab = (loader, exportName) => dynamic(
  () => loader().then((module) => module[exportName]),
  { loading: TabLoadingState },
);

const AutomationsTab = dynamicTab(() => import("@/components/dashboard/AutomationsTab"), "AutomationsTab");
const WorkflowBoardTab = dynamicTab(() => import("@/components/dashboard/WorkflowBoardTab"), "WorkflowBoardTab");
const InventoryTab = dynamicTab(() => import("@/components/dashboard/InventoryTab"), "InventoryTab");
const SchedulingSubmissionsTab = dynamicTab(() => import("@/components/dashboard/SchedulingSubmissionsTab"), "SchedulingSubmissionsTab");
const LiveChatTab = dynamicTab(() => import("@/components/dashboard/LiveChatTab"), "LiveChatTab");
const LearningAssignmentsTab = dynamicTab(() => import("@/components/dashboard/LearningAssignmentsTab"), "LearningAssignmentsTab");
const CommunicationsTab = dynamicTab(() => import("@/components/dashboard/CommunicationsTab"), "CommunicationsTab");
const AccountingTab = dynamicTab(() => import("@/components/dashboard/AccountingTab"), "AccountingTab");
const AIChatShell = dynamicTab(() => import("@/components/dashboard/AIChatShell"), "AIChatShell");
const PermitsTab = dynamicTab(() => import("@/components/dashboard/PermitsTab"), "PermitsTab");
const BidOpsWorkspace = dynamicTab(() => import("@/components/dashboard/BidOpsAgentWorkspace"), "BidOpsAgentWorkspace");
const MeasureTab = dynamicTab(() => import("@/components/dashboard/MeasureTab"), "MeasureTab");
const CustomersTab = dynamicTab(() => import("@/components/dashboard/CustomersTab"), "CustomersTab");
const AppointmentsCalendarTab = dynamicTab(() => import("@/components/dashboard/AppointmentsCalendarTab"), "AppointmentsCalendarTab");
const LibraryTab = dynamicTab(() => import("@/components/dashboard/LibraryTab"), "LibraryTab");
const CatalogTab = dynamicTab(() => import("@/components/dashboard/CatalogTab"), "CatalogTab");
const DocsTab = dynamicTab(() => import("@/components/dashboard/docs/DocsTab"), "DocsTab");
const PrivateJobHeatmap = dynamicTab(() => import("@/components/dashboard/PrivateJobHeatmap"), "default");
const SalesTab = dynamicTab(() => import("@/components/dashboard/SalesTab"), "SalesTab");
const EmployeeProfilesTab = dynamicTab(() => import("@/components/dashboard/EmployeeProfilesTab"), "EmployeeProfilesTab");
const InstallersTab = dynamicTab(() => import("@/components/dashboard/InstallersTab"), "InstallersTab");
const EmployeeTimeTab = dynamicTab(() => import("@/components/dashboard/EmployeeTimeTab"), "EmployeeTimeTab");

const BASE_TAB_OPTIONS = [
  { id: "overview", label: "Overview", note: "Website analytics", icon: LayoutDashboard },
  { id: "workflow", label: "Work", note: "Project management", icon: KanbanSquare },
  { id: "automations", label: "Automations", note: "Workflows and connections", icon: Workflow },
  { id: "customers", label: "Customers", note: "Homeowners and jobs", icon: Users },
  { id: "installers", label: "Installers", note: "Assignments, time and location", icon: Users },
  { id: "catalog", label: "Catalog", note: "Estimator products and pricing", icon: Boxes },
  { id: "appointments-calendar", label: "Calendar", note: "All occupied appointments", icon: CalendarClock },
  { id: "library", label: "Library", note: "Shared company documents", icon: Library },
  { id: "measure", label: "Measure", note: "All staff measurements", icon: Ruler },
  { id: "permits", label: "Permits", note: "Permits inbox", icon: Mail },
  { id: "bidops", label: "BidOps", note: "Bid intelligence", icon: Route },
  { id: "scheduling", label: "Leads", note: "Live chat, appointments and leads", icon: CalendarClock },
  { id: "learning", label: "Academy", note: "Assigned courses", icon: GraduationCap },
  { id: "employee-profiles", label: "People", note: "Authorized employee profiles", icon: Users },
  { id: "time", label: "Timecard", note: "Clock, shifts and corrections", icon: Clock3 },
  { id: "communications", label: "Calls", note: "Calls, messages, contacts", icon: MessagesSquare },
  { id: "changelog", label: "Docs", note: "Task guides and changelog", icon: BookOpen },
];

function buildTabOptions(capabilities = {}) {
  const tabs = BASE_TAB_OPTIONS.filter((tab) => (tab.id !== "permits" || capabilities.pages?.permits?.view) && (tab.id !== "bidops" || capabilities?.canViewGovernmentProjects) && (tab.id !== "scheduling" || capabilities?.canReadMarketing || !capabilities.pages || capabilities.pages["live-chat"]?.view));
  if (capabilities.pages?.sales?.view) tabs.splice(2, 0, { id: 'sales', label: 'Sales', note: 'Recordings, coaching and scorecards', icon: Sparkles });
  if (capabilities?.canReadInventory) {
    tabs.splice(2, 0, {
      id: "inventory",
      label: "Inventory",
      note: "Projects, labels, scanning",
      icon: Boxes,
    });
  }
  if (capabilities?.canUseAccounting) {
    tabs.splice(2, 0, {
      id: "accounting",
      label: "Accounting",
      note: "Books, receipts, approvals",
      icon: Calculator,
    });
  }
  if (capabilities?.canUseAi) {
    tabs.splice(1, 0, {
      id: "ai",
      label: "Rebuildit AI",
      note: "Company assistant",
      icon: Sparkles,
    });
  }
  if (capabilities?.pages?.["course-builder"]?.view || capabilities?.canWriteLmsCourses) {
    tabs.push({
      id: "course-builder",
      label: "Course Builder",
      note: "Create and edit courses",
      href: "/admin/learning?view=builder",
      icon: BookOpen,
    });
  }
  if (capabilities.canViewPrivateJobHeatmap && capabilities.pages?.workflow?.view) tabs.push({ id: "private-job-heatmap", label: "Job heat map", note: "Sacramento jobs", icon: Route });
  return tabs.map(tab => tab.id === "scheduling" && capabilities.pages && !capabilities.pages.scheduling?.view ? { ...tab, label: "Live Chat", note: "Website conversations" } : tab).filter(tab => (tab.id === "private-job-heatmap" && capabilities.canViewPrivateJobHeatmap) || !capabilities.pages || capabilities.pages[tab.id]?.view || (tab.id === "scheduling" && capabilities.pages["live-chat"]?.view));
}

function resolveTabId(tabOptions = [], value = "") {
  const requestedTabId = String(value === "live-chat" ? "scheduling" : value || "")
    .trim()
    .toLowerCase();
  if (requestedTabId && tabOptions.some((tab) => tab.id === requestedTabId)) {
    return requestedTabId;
  }
  return tabOptions[0]?.id || "no-access";
}

function resolveRequestedTab(tabOptions = [], searchParams = null) {
  return resolveTabId(tabOptions, searchParams?.get("tab") || "");
}

const DashboardTabsContext = createContext({
  activeTab: "overview",
  activeTabLabel: "Overview",
  setActiveTab: () => {},
  tabOptions: BASE_TAB_OPTIONS,
});

const DashboardToastContext = createContext({
  notify: () => {},
});

export function useDashboardToast() {
  return useContext(DashboardToastContext);
}

function DashboardToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const notify = useCallback((message, tone = "success") => {
    if (!message) return;
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((current) => [...current.slice(-3), { id, message, tone }]);
    window.setTimeout(
      () => setToasts((current) => current.filter((toast) => toast.id !== id)),
      tone === "error" ? 7000 : 4500,
    );
  }, []);
  const value = useMemo(() => ({ notify }), [notify]);
  return (
    <DashboardToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed right-4 top-20 z-[120] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} role={toast.tone === "error" ? "alert" : "status"} className={`pointer-events-auto flex items-start justify-between gap-3 rounded-xl border bg-white px-4 py-3 text-sm font-semibold shadow-xl ${toast.tone === "error" ? "border-rose-200 text-rose-800" : "border-emerald-200 text-emerald-800"}`}>
            <span>{toast.message}</span>
            <button type="button" aria-label="Dismiss message" onClick={() => setToasts((current) => current.filter((item) => item.id !== toast.id))} className="text-slate-400 hover:text-slate-700"><X className="h-4 w-4" /></button>
          </div>
        ))}
      </div>
    </DashboardToastContext.Provider>
  );
}

export function useDashboardTabs() {
  return useContext(DashboardTabsContext);
}

function TabList({ tabs = [], activeTab = "overview", onSelect = null, rail = false }) {
  return (
    <div className={rail ? "mx-auto flex w-full max-w-[86px] flex-col gap-1.5 pb-2" : "flex w-full flex-col gap-2"}>
      {tabs.map((tab) => {
        const active = activeTab === tab.id;
        const Icon = tab.icon || LayoutDashboard;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onSelect?.(tab.id)}
            className={`relative flex w-full items-center border text-center transition ${
              rail
                ? "min-h-[64px] flex-col justify-center gap-1.5 rounded-2xl px-1.5 py-2"
                : "min-h-[54px] justify-start gap-3 rounded-xl px-3 py-2"
            } ${
              active
                ? "border-[#D1B064] bg-[#D1B064]/18 text-slate-950 shadow-sm"
                : "border-slate-200 bg-white text-slate-800 hover:border-[#D1B064]/60 hover:bg-[#D1B064]/10"
            }`}
          >
            <span
              className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                active ? "bg-[#D1B064] text-black" : "bg-slate-100 text-slate-700"
              }`}
            >
              <Icon className="h-[18px] w-[18px]" />
            </span>
            <span className={rail ? "max-w-full text-[10.5px] font-bold leading-tight" : "text-sm font-bold leading-tight"}>{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function DashboardTabs({ searchAdmin = false, showPmPlaybook = false, boardOnly = false, playground = false, playgroundUserId = "", playgroundUserName = "You", children, capabilities = {}, leadForms = [], topBar = null, initialTab = "overview", overviewLoaded = true, schedulingFormsLoaded = true }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [docsView, setDocsView] = useState(() => ["guides","progress","leaderboard","changelog"].includes(searchParams?.get("docsView")) ? searchParams.get("docsView") : "guides");
  const [activeGuide, setActiveGuide] = useState(null);
  const closeGuide = useCallback(() => setActiveGuide(null), []);
  const [selectedLeadType, setSelectedLeadType] = useState(() => ["leads", "appointments", "live-chat"].includes(searchParams?.get("leadType")) ? searchParams.get("leadType") : "live-chat");
  const canViewChat = !capabilities.pages || capabilities.pages["live-chat"]?.view;
  const canViewSubmissions = capabilities.canReadMarketing && (!capabilities.pages || capabilities.pages.scheduling?.view);
  const leadTypes = useMemo(() => [
    ...(canViewChat ? [{ id: "live-chat", label: "Live Chat", description: "Website conversations", icon: MessagesSquare }] : []),
    ...(canViewSubmissions ? [
      { id: "leads", label: "Leads", description: "Website requests and app project plans", icon: Users },
      { id: "appointments", label: "Scheduled Website Appointments", description: "Bookings from the website", icon: CalendarClock },
    ] : []),
  ], [canViewChat, canViewSubmissions]);
  const activeLeadType = leadTypes.some((type) => type.id === selectedLeadType) ? selectedLeadType : leadTypes[0]?.id;
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState(false);
  const internalTabNavigationRef = useRef("");
  const tabOptions = useMemo(() => buildTabOptions(capabilities).filter(tab => !playground || tab.id !== "permits").map(tab => playground && tab.id === "ai" ? { ...tab, label: "USATII AI" } : tab), [capabilities, playground]);
  const [activeTab, setActiveTabState] = useState(() => resolveTabId(tabOptions, initialTab));

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const nextTab = resolveRequestedTab(tabOptions, searchParams);
      const requestedLeadType = searchParams?.get("leadType");
      if (nextTab === "scheduling" && ["leads", "appointments", "live-chat"].includes(requestedLeadType)) setSelectedLeadType(requestedLeadType);
      if (internalTabNavigationRef.current) {
        if (internalTabNavigationRef.current === nextTab) internalTabNavigationRef.current = "";
        return;
      }
      setActiveTabState((current) => (current === nextTab ? current : nextTab));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [searchParams, tabOptions]);

  const activeTabLabel = useMemo(
    () => tabOptions.find((tab) => tab.id === activeTab)?.label || "Overview",
    [activeTab, tabOptions],
  );

  const updateUrlTab = useCallback((tabId) => {
    const params = new URLSearchParams(searchParams?.toString() || "");
    if (tabId === "overview") {
      params.delete("tab");
    } else {
      params.set("tab", tabId);
    }
    const query = params.toString();
    const requiresServerData = (tabId === "overview" && !overviewLoaded)
      || (tabId === "scheduling" && !schedulingFormsLoaded);
    if (requiresServerData) {
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
      return;
    }
    const nextUrl = query ? `${pathname}?${query}` : pathname;
    // Tabs are already client-rendered. A Next router navigation here causes a
    // fresh /dashboard server render solely to update the address bar.
    window.history.replaceState(window.history.state, "", nextUrl);
  }, [overviewLoaded, pathname, router, schedulingFormsLoaded, searchParams]);

  const applyTabSelection = useCallback((tabId) => {
    internalTabNavigationRef.current = resolveTabId(tabOptions, tabId);
    setMobileMenuOpen(false);
    setActiveTabState(resolveTabId(tabOptions, tabId));
    updateUrlTab(tabId);
  }, [tabOptions, updateUrlTab]);

  const contextValue = useMemo(
    () => ({
      activeTab,
      playground,
      activeTabLabel,
      capabilities,
      startGuide: guide => { setActiveGuide(guide); applyTabSelection(guide.tab); },
      leadDestinations: tabOptions.some(tab=>tab.id==="scheduling") ? leadTypes.map(type=>({
        id:`lead-${type.id}`,label:type.label,description:`Leads → ${type.label}`,keywords:[type.description],
        type:"internal-link",href:`/dashboard?tab=scheduling&leadType=${type.id}`
      })) : [],
      setActiveTab: (tabId) => applyTabSelection(tabId),
      tabOptions,
    }),
    [activeTab, activeTabLabel, applyTabSelection, tabOptions, playground, capabilities, leadTypes],
  );

  function handleSelectTab(tabId) {
    const selectedTab = tabOptions.find((item) => item.id === tabId);
    if (selectedTab?.href) {
      setMobileMenuOpen(false);
      router.push(selectedTab.href);
      return;
    }
    applyTabSelection(tabId);
  }

  return (
    <DashboardTabsContext.Provider value={contextValue}>
      <DashboardToastProvider>
      <UploadToasts authorName={playgroundUserName} />
      <DashboardSoftphoneProvider
        browserSoftphoneEnabled={false}
        showBrowserSoftphone={false}
        onOpenCommunications={() => applyTabSelection("communications")}
      >
        <PlaygroundModeSync enabled={playground} userId={playgroundUserId} userName={playgroundUserName} />
        <PlatformUpdateModal />
        {activeTab !== "overview" && !boardOnly && <DashboardHomeHero compact userName={playgroundUserName} isAdmin={searchAdmin}/>}
        {activeGuide && activeTab !== "automations" && <LiveOperationalGuide key={activeGuide.id} guide={activeGuide} activeTab={activeTab} onNavigate={applyTabSelection} onViewProgress={() => { setDocsView("progress"); closeGuide(); applyTabSelection("changelog"); }} onClose={closeGuide} />}
        <div
          data-employee-workflow={boardOnly && activeTab === "workflow" || undefined}
          className={`min-h-screen lg:grid ${
            desktopSidebarCollapsed || boardOnly ? "lg:grid-cols-[minmax(0,1fr)]" : "lg:grid-cols-[104px_minmax(0,1fr)]"
          }`}
        >
        <aside
          className={`sticky top-0 hidden h-screen overflow-y-auto overscroll-contain border-r border-slate-200 bg-white p-1.5 ${
            desktopSidebarCollapsed || boardOnly ? "lg:hidden" : "lg:flex"
          }`}
        >
          <TabList tabs={tabOptions} activeTab={activeTab} onSelect={handleSelectTab} rail />
        </aside>

        <div className={activeTab === "ai" || activeTab === "time" ? "min-w-0 bg-white" : "min-w-0 bg-slate-100"}>
          <header hidden={boardOnly && activeTab === "workflow"} className={activeTab === "private-job-heatmap" ? "absolute right-16 top-3 z-30" : "sticky top-0 z-30 border-b border-slate-200 bg-white"}>
            <div className={activeTab === "private-job-heatmap" ? "flex items-center gap-2" : "flex items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8"}>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setDesktopSidebarCollapsed((current) => !current)}
                  className="hidden min-h-9 items-center justify-center rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 lg:inline-flex"
                  aria-label={desktopSidebarCollapsed ? "Expand dashboard menu" : "Collapse dashboard menu"}
                  aria-expanded={!desktopSidebarCollapsed}
                >
                  {desktopSidebarCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen((current) => !current)}
                  className="inline-flex min-h-9 items-center justify-center rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 lg:hidden"
                  aria-label={mobileMenuOpen ? "Close dashboard menu" : "Open dashboard menu"}
                  aria-expanded={mobileMenuOpen}
                >
                  {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
                </button>
                {!topBar && activeTab !== "private-job-heatmap" ? (
                  <p data-testid="mobile-section-label" className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500 lg:hidden">{activeTabLabel}</p>
                ) : null}
              </div>
              {topBar && activeTab !== "private-job-heatmap" ? (
                <div className="min-w-0 flex-1">
                  {topBar}
                </div>
              ) : null}
            </div>
          </header>

          <section data-guide-workspace={activeTab} className={activeTab === "accounting" || activeTab === "permits" || activeTab === "changelog" || activeTab === "ai" || activeTab === "bidops" || activeTab === "library" || activeTab === "sales" || activeTab === "time" || activeTab === "workflow" || activeTab === "automations" || activeTab === "private-job-heatmap" ? "" : "px-4 py-5 sm:px-6 lg:px-8 lg:py-6"}>
            {activeTab !== "time" && activeTab !== "private-job-heatmap" && capabilities.pages && !capabilities.pages[activeTab === "private-job-heatmap" ? "workflow" : activeTab === "scheduling" && activeLeadType === "live-chat" ? "live-chat" : activeTab]?.write && <p className="mb-3 rounded border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">Read-only access. Changes to this page are disabled.</p>}
            {activeTab === "no-access" && <p role="alert" className="p-6">No dashboard pages are assigned to your account. Contact an owner to request access.</p>}
            <AnimatePresence mode="wait" initial={false}>
              {activeTab === "overview" ? (
                <motion.div
                  key="overview"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                >
                  {children}
                </motion.div>
              ) : activeTab === "workflow" ? (
                <motion.div
                  key="workflow"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                >
                  <WorkflowBoardTab canViewInvoices={Boolean(capabilities.pages?.invoices?.view ?? capabilities.pages?.accounting?.view)} />
                </motion.div>
              ) : activeTab === "automations" ? (
                <AutomationsTab canReviewCommissions={Boolean(capabilities.pages?.payroll?.view && capabilities.pages?.accounting?.view)} canWrite={Boolean(capabilities.pages?.automations?.write)} onAskAi={()=>applyTabSelection("ai")} />
              ) : activeTab === "customers" ? (
                <motion.div key="customers" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2, ease: "easeOut" }}>
                  <CustomersTab
                    canViewInvoices={Boolean(capabilities.pages?.invoices?.view ?? capabilities.pages?.accounting?.view)}
                    canViewGovernmentProjects={Boolean(capabilities?.canViewGovernmentProjects)}
                    canManageGovernmentProjects={Boolean(capabilities?.canManageGovernmentProjects)}
                  />
                </motion.div>
              ) : activeTab === "appointments-calendar" ? (
                <motion.div key="appointments-calendar" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2, ease: "easeOut" }}>
                  <AppointmentsCalendarTab />
                </motion.div>
              ) : activeTab === "installers" ? (
                <motion.div key="installers" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2, ease: "easeOut" }}>
                  <InstallersTab />
                </motion.div>
              ) : activeTab === "time" ? (
                <motion.div key="time" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2, ease: "easeOut" }}>
                  <EmployeeTimeTab canReviewCommissions={Boolean(capabilities.pages?.payroll?.view && capabilities.pages?.accounting?.view)} />
                </motion.div>
              ) : activeTab === "catalog" ? (
                <motion.div key="catalog" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2, ease: "easeOut" }}>
                  <CatalogTab />
                </motion.div>
              ) : activeTab === "library" ? (
                <motion.div key="library" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2, ease: "easeOut" }}>
                  <LibraryTab preferenceScope={`${playground ? "playground" : "company"}:${playgroundUserId}`} canWrite={capabilities.pages?.library?.write ?? !capabilities.pages} />
                </motion.div>
              ) : activeTab === "permits" ? (
                <motion.div key="permits" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2, ease: "easeOut" }}>
                  <PermitsTab canWrite={capabilities.pages?.permits?.write === true} />
                </motion.div>
              ) : activeTab === "bidops" ? (
                <motion.div
                  key="bidops"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                >
                  <BidOpsWorkspace />
                </motion.div>
              ) : activeTab === "measure" ? (
                <motion.div key="measure" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2, ease: "easeOut" }}>
                  <div className="measure-suite">
                    <MeasureTab />
                  </div>
                </motion.div>
              ) : activeTab === "ai" ? (
                <motion.div
                  key="ai"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                >
                  <AIChatShell contextPages={capabilities.pages} />
                </motion.div>
              ) : activeTab === "inventory" ? (
                <motion.div
                  key="inventory"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                >
                  <InventoryTab />
                </motion.div>
              ) : activeTab === "accounting" ? (
                <motion.div
                  key="accounting"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                >
                  <AccountingTab userName={playgroundUserName} />
                </motion.div>
              ) : activeTab === "scheduling" ? (
                <motion.div
                  key="scheduling"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                >
                  <div className="space-y-6">
                    <nav aria-label="Lead types" className="grid gap-3 sm:grid-cols-3">
                      {leadTypes.map(({ id, label, description, icon: Icon }) => (
                        <button
                          key={id}
                          type="button"
                          aria-pressed={activeLeadType === id}
                          aria-controls={id === "live-chat" ? "lead-chat-panel" : "lead-submissions-panel"}
                          onClick={() => setSelectedLeadType(id)}
                          className={`flex items-start gap-3 rounded-xl border p-4 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D1B064] ${activeLeadType === id ? "border-[#D1B064] bg-[#D1B064]/18 text-slate-950 shadow-sm" : "border-slate-200 bg-white text-slate-700 hover:border-[#D1B064] hover:bg-slate-50"}`}
                        >
                          <Icon aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
                          <span>
                            <span className="block text-sm font-bold">{label}</span>
                            <span className="mt-1 block text-xs text-slate-600">{description}</span>
                          </span>
                        </button>
                      ))}
                    </nav>
                    {canViewChat && (
                      <div id="lead-chat-panel" hidden={activeLeadType !== "live-chat"}>
                        <section aria-label="Live Chat" className="space-y-4">
                          <h2 className="sr-only">Live Chat</h2>
                          <LiveChatTab canConvertCustomer={Boolean(capabilities.pages?.["live-chat"]?.write && capabilities.pages?.customers?.write)} canViewCustomers={Boolean(capabilities.pages?.customers?.view)} />
                        </section>
                      </div>
                    )}
                    {canViewSubmissions && (
                      <div id="lead-submissions-panel" hidden={activeLeadType === "live-chat"}>
                        <SchedulingSubmissionsTab capabilities={capabilities} leadForms={leadForms} view={activeLeadType} />
                      </div>
                    )}
                  </div>
                </motion.div>
              ) : activeTab === "learning" ? (
                <motion.div
                  key="learning"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                >
                  <LearningAssignmentsTab showPmPlaybook={showPmPlaybook} />
                </motion.div>
              ) : activeTab === "communications" ? (
                <motion.div
                  key="communications"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                >
                  <CommunicationsTab />
                </motion.div>
              ) : activeTab === "private-job-heatmap" && capabilities.canViewPrivateJobHeatmap && capabilities.pages?.workflow?.view ? (
                <PrivateJobHeatmap />
              ) : activeTab === "sales" ? (
                <SalesTab canWrite={capabilities.pages?.sales?.write === true} />
              ) : activeTab === "employee-profiles" ? (
                <motion.div key="employee-profiles" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}><EmployeeProfilesTab /></motion.div>
              ) : activeTab === "changelog" ? (
                <motion.div
                  key="changelog"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                >
                  <DocsTab initialView={docsView} onViewChange={setDocsView} tabOptions={tabOptions} capabilities={capabilities} onStart={guide => { setActiveGuide(guide); applyTabSelection(guide.tab); }} />
                </motion.div>
              ) : (
                <motion.div
                  key="overview-fallback"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                >
                  {children}
                </motion.div>
              )}
            </AnimatePresence>
          </section>
        </div>

        <div className={`fixed inset-0 z-40 lg:hidden ${mobileMenuOpen ? "" : "pointer-events-none"}`}>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className={`absolute inset-0 bg-black/55 transition-opacity ${mobileMenuOpen ? "opacity-100" : "opacity-0"}`}
            aria-label="Close dashboard menu overlay"
          />
          <aside
            className={`absolute inset-y-0 left-0 w-72 overflow-y-auto overscroll-contain border-r border-slate-200 bg-white px-4 py-6 transition-transform ${
              mobileMenuOpen ? "translate-x-0" : "-translate-x-full"
            }`}
          >
            <div className="mb-4 flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#D1B064]">Menu</p>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="inline-flex min-h-8 items-center justify-center rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-700"
                aria-label="Close dashboard menu"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <TabList tabs={tabOptions} activeTab={activeTab} onSelect={handleSelectTab} />
          </aside>
        </div>
        </div>
      </DashboardSoftphoneProvider>
      </DashboardToastProvider>
    </DashboardTabsContext.Provider>
  );
}
