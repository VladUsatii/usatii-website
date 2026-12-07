"use client";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";

import { orderFolders } from "@/lib/library-folder-tree";
import { nestedFeatures, searchFeatures } from "@/lib/dashboard-feature-search";
import { availableGuides } from "@/lib/operational-guides";
import ClockModal from "./ClockModal";
import AbsenceWindows from "./AbsenceWindows";
import CodexInstallGuide from "./CodexInstallGuide";
import { Command, Search, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useDashboardTabs } from "@/components/dashboard/DashboardTabs";

function buildDisplayName(value) {
  const raw = String(value || "").trim();
  if (!raw) return "there";
  if (raw.includes("@")) {
    return raw.split("@")[0];
  }
  return raw.split(/\s+/)[0];
}

function getTimeGreeting(dateValue = new Date()) {
  const hour = Number(dateValue?.getHours?.() || 0);
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

const TAB_SEARCH_KEYWORDS = {
  overview: ["dashboard", "home", "analytics", "stats"],
  workflow: ["work flow", "projects", "tasks", "board", "jobs"],
  customers: ["customer", "homeowner", "appointments", "measurements", "estimates", "photos", "documents", "notes", "history", "proposals", "agreements"],
  catalog: ["estimator", "products", "labor", "materials", "pricing", "presets", "catalog item"],
  "appointments-calendar": ["appointment", "calendar", "schedule", "meeting", "occupied", "availability"],
  library: ["documents", "files", "folders", "templates", "proposal", "agreement", "inspection", "signatures"],
  measure: ["measurement", "takeoff", "2d plan", "3d model", "geometry", "roof"],
  bidops: ["bid", "government", "opportunity", "solicitation", "proposal"],
  scheduling: ["lead", "appointment request", "quote request", "submissions"],
  learning: ["academy", "lms", "courses", "training", "quiz"],
  communications: ["calls", "messages", "contacts", "phone", "inbox"],
  "live-chat": ["chat", "website messages", "customer conversation", "support"],
  changelog: ["docs", "guides", "help", "how to", "what's new", "updates", "release notes", "new features", "improvements"],
  inventory: ["inventory", "projects", "labels", "scan", "materials"],
  accounting: ["books", "quickbooks", "receipts", "approvals", "transactions", "vendors", "reports"],
  ai: ["rebuildit ai", "assistant", "sales expert", "photo analysis", "estimator assistant"],
  "course-builder": ["author", "academy", "lms", "create course", "training"],
};

export function DashboardHomeHero({ userName = "", isAdmin = false, compact = false }) {
  const reduce=useReducedMotion();
  const { setActiveTab, tabOptions = [], playground, capabilities, startGuide, leadDestinations = [] } = useDashboardTabs();
  const canInstallCodex = !playground && ["ai", "workflow"].every(id => tabOptions.some(tab => tab.id === id));
  const [workWindow,setWorkWindow] = useState(null);
  const [now, setNow] = useState(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const displayName = useMemo(() => buildDisplayName(userName), [userName]);
  const greeting = useMemo(() => {
    if (!now) return `Welcome, ${displayName}.`;
    return `${getTimeGreeting(now)}, ${displayName}.`;
  }, [displayName, now]);

  const canSearchLibrary = tabOptions.some(tab => tab.id === "library");
  const [folderFeatures, setFolderFeatures] = useState([]);
  useEffect(() => {
    if (!paletteOpen || !canSearchLibrary) return;
    const controller = new AbortController();
    async function loadFolders() {
      try {
        const response = await fetch("/api/dashboard/library?view=folders", { signal: controller.signal, cache: "no-store" });
        if (!response.ok) return;
        const { folders } = await response.json();
        const items = orderFolders(folders).map(folder => ({
          id: "library-folder-" + folder.id,
          label: folder.name,
          description: "Library folder → " + folder.path,
          type: "internal-link",
          href: "/dashboard/?" + new URLSearchParams({ tab: "library", libraryFolder: folder.id }),
        }));
        if (!controller.signal.aborted) setFolderFeatures(items);
      } catch {
        // Other dashboard results remain available if Library cannot load.
      }
    }
    loadFolders();
    return () => controller.abort();
  }, [paletteOpen, canSearchLibrary]);

  const features = useMemo(() => {
    const tabFeatures = tabOptions.map((tab) => ({
      id: tab.id,
      label: tab.id === "appointments-calendar" ? "Appointments Calendar" : tab.label,
      description: tab.note || `Open ${tab.label}.`,
      keywords: TAB_SEARCH_KEYWORDS[tab.id] || [],
      type: tab.href ? "internal-link" : "tab",
      tabId: tab.id,
      href: tab.href,
    }));
    const deepFeatures = nestedFeatures(tabOptions, capabilities);
    const guides = availableGuides(tabOptions, capabilities).map(guide => ({
      id: `guide-${guide.id}`, label: guide.title, type: "guide", guide,
      description: `${tabOptions.find(tab => tab.id === guide.tab)?.label} → Guides → ${guide.title}`,
      keywords: [guide.summary, ...guide.steps.map(step => step.label || "")],
    }));
    const base = [
      {
        id: "check-in",
        label: "Check In",
        description: "Review your location and confirm the start of your shift.",
        keywords: ["time", "clock in", "attendance", "shift"],
        type: "tab",
        tabId: "scheduling",
      },
      {
        id: "check-out",
        label: "Check Out",
        description: "Review your location and confirm the end of your shift.",
        keywords: ["time", "clock out", "workflow", "shift"],
        type: "tab",
        tabId: "workflow",
      },
      {id:"org",label:"My Org Chart",description:"View your supervisors and team.",keywords:["team","supervisor"],type:"window"},
      {id:"request",label:"Request Absence",description:"Request time away.",keywords:["leave","absence"],type:"window"},
      {id:"manage",label:"Manage Absence",description:"Review absence requests and balances.",keywords:["leave","absence"],type:"window"},
      ...tabFeatures,
      ...deepFeatures,
      ...leadDestinations,
      ...guides,
      {
        id: "page-stats",
        label: "Page Stats",
        description: "Jump to the compact website stats panel.",
        keywords: ["stats", "analytics", "visits", "signups", "activated"],
        type: "anchor",
        targetId: "dashboard-page-stats",
      },
    ];

    if (isAdmin) {
      base.push({
        id: "admin-tools",
        label: "Admin Tools",
        description: "Jump into the admin panel for management tasks.",
        keywords: ["admin", "users", "permissions", "management"],
        type: "internal-link",
        href: "/admin",
      });
    }

    return compact ? base.filter(feature => feature.type !== "anchor") : base;
  }, [compact, isAdmin, tabOptions, capabilities, leadDestinations]);

  const [records,setRecords]=useState(null);
  const term=query.trim();
  useEffect(()=>{
    if(!paletteOpen || term.length<2)return;
    const controller=new AbortController(), enabled=new Set(tabOptions.map(tab=>tab.id));
    const timer=setTimeout(()=>{
      const sources=[
        ["customers","/api/dashboard/customers?q=",row=>[row.name,row.jobName||"Customer",{customerId:row.id}]],
        ["employee-profiles","/api/dashboard/employee-profiles?q=",row=>[row.name,row.email,{employeeId:row.id}]],
        ["workflow","/api/work-flow/v1/boards?q=",row=>[row.label,row.detail,null,row.href]],
        ["measure","/api/dashboard/measurements?q=",row=>[row.propertyLabel,row.captureType,{measurement:row.id}]],
        ["learning","/api/dashboard/learning/assignments?q=",row=>[row.title,"Assigned course",null,"/dashboard/learning/"+encodeURIComponent(row.id)]],
        ["installers","/api/dashboard/installers?q=",row=>[row.name,row.email,{installerId:row.id}]],
        ["inventory","/api/dashboard/inventory/items?q=",row=>[row.itemName,row.projectName||"Inventory item",{inventoryProject:row.projectId,inventoryItem:row.id}]],
        ["scheduling","/api/dashboard/appointments?q=",row=>[[row.firstName,row.lastName].filter(Boolean).join(" ")||"Appointment",row.serviceCategory||"Appointment",{appointmentId:row.id}]],
        ["sales","/api/dashboard/sales?view=library&q=",row=>[row.title,"Sales recording",{recordingId:row.id}]],
        ["ai","/api/ai/conversations?q=",row=>[row.title||"New chat","Rebuildit AI",{aiConversationId:row.id}]],
        ["catalog","/api/dashboard/catalog?q=",row=>[row.name,row.sku||row.category||"Catalog product",{catalogQuery:row.sku||row.name}]],
        ["communications","/api/dashboard/communications/contacts?search=",row=>[row.name,row.company||row.email||"Contact",{communicationsView:"contacts",contactSearch:row.email||row.name}]],
        ["library","/api/dashboard/files?q=",row=>[row.name,row.location||"File",{fileRef:row.ref}]],
        ["accounting","/api/dashboard/accounting/transactions?search=",row=>[[row.entityType,row.docNumber||row.qboId].join(" "),row.vendorName||row.customerName||"Transaction",{accountingRecord:row.qboId,accountingRealm:row.realmId,accountingType:row.entityType}]],
      ];
      setRecords({term,items:[]});
      sources.filter(([tab])=>enabled.has(tab)).forEach(async ([tab,path,describe])=>{
        try {
          const response=await fetch(path+encodeURIComponent(term)+"&limit=8",{signal:controller.signal,cache:"no-store"});
          if(!response.ok)return;
          const data=await response.json();
          const items=(data.items||data.records||data.conversations||data.data?.items||data.data?.files||[]).slice(0,8).map(row=>{
            const [label,description,params,href]=describe(row);
            return {id:tab+"-"+(row.id||row.ref),label,description,type:"internal-link",href:href||"/dashboard/?"+new URLSearchParams({tab,...params})};
          });
          if(!controller.signal.aborted)setRecords(current=>({term,items:[...(current?.term===term?current.items:[]),...items]}));
        }catch{}
      });
    },250);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[term,paletteOpen,tabOptions]);
  const visibleFeatures=useMemo(()=>[...(term && canSearchLibrary ? searchFeatures(folderFeatures, query).slice(0, 8) : []),...(term.length>=2 && records?.term===term?records.items:[]),...searchFeatures(features,query)],[term,records,features,query,canSearchLibrary,folderFeatures]);
  const activeResultIndex = Math.min(selectedIndex, Math.max(0, visibleFeatures.length - 1));

  useEffect(() => {
    if (paletteOpen) document.querySelector('[role="option"][aria-selected="true"]')?.scrollIntoView?.({block:"nearest"});
  }, [paletteOpen, activeResultIndex, query]);

  function openPalette() {
    setQuery("");
    setSelectedIndex(0);
    setPaletteOpen(true);
  }

  function closePalette() {
    setFolderFeatures([]);
    setQuery("");
    setPaletteOpen(false);
  }

  function handleSearchKeyDown(event) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelectedIndex((current) => visibleFeatures.length ? (current + 1) % visibleFeatures.length : 0);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedIndex((current) => visibleFeatures.length ? (current - 1 + visibleFeatures.length) % visibleFeatures.length : 0);
    } else if (event.key === "Enter" && visibleFeatures[activeResultIndex]) {
      event.preventDefault();
      runFeature(visibleFeatures[activeResultIndex]);
    }
  }

  useEffect(() => {
    const updateGreetingTime = () => setNow(new Date());
    const initialTimer = window.setTimeout(updateGreetingTime, 0);
    const timer = window.setInterval(updateGreetingTime, 60_000);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(event) {
      const isCommandPalette = (event.metaKey || event.ctrlKey) && String(event.key || "").toLowerCase() === "k";
      if (isCommandPalette) {
        event.preventDefault();
        openPalette();
      }
      if (event.key === "Escape") {
        closePalette();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  useEffect(() => {
    if (!paletteOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [paletteOpen]);

  function runFeature(feature) {
    if (!feature) return;
    if (feature.guide) { closePalette(); startGuide?.(feature.guide); return; }
    if (["check-in","check-out","org","request","manage"].includes(feature.id)) { closePalette(); setWorkWindow(feature.id); return; }
    if (feature.type === "tab" && feature.tabId) {
      setActiveTab(feature.tabId);
      closePalette();
      return;
    }
    if (feature.type === "anchor" && feature.targetId) {
      window.dispatchEvent(new CustomEvent("dashboard-analytics-open", { detail: feature.targetId }));
      document.getElementById("dashboard-analytics")?.scrollIntoView({ behavior: "smooth", block: "start" });
      closePalette();
      return;
    }
    if (feature.type === "external" && feature.href) {
      window.open(feature.href, "_blank", "noopener,noreferrer");
      closePalette();
      return;
    }
    if (feature.type === "internal-link" && feature.href) {
      window.open(feature.href, "_self");
      return;
    }
  }

  const quickActionIds = ["check-in", "check-out", "org", "request", "manage"];
  const quickActions = quickActionIds
    .map((id) => features.find((feature) => feature.id === id))
    .filter(Boolean);

  return (
    <section className={compact ? "" : "rounded-2xl border border-slate-200 bg-white px-4 py-6 sm:px-6 md:px-8"}>
      {!compact && (
      <div className="mx-auto max-w-4xl">
        <h2 className="text-center text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">{greeting}</h2>

        <button
          type="button"
          onClick={openPalette}
          className="mt-5 flex w-full items-center gap-3 rounded-full border border-slate-300 bg-slate-50 px-4 py-3 text-left text-sm text-slate-700 shadow-[0_10px_25px_rgba(15,23,42,0.08)] transition hover:bg-slate-100"
        >
          <Search className="h-4 w-4 text-slate-500" />
          <span className="flex-1">Search the workspace…</span>
          <span className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600">
            <Command className="h-3 w-3" />
            K
          </span>
        </button>

        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {quickActions.map((feature) => (
            <button
              key={feature.id}
              type="button"
              onClick={() => runFeature(feature)}
              className="inline-flex min-h-10 items-center rounded-full border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 transition hover:bg-slate-100"
            >
              {feature.label}
            </button>
          ))}
          {canInstallCodex && <CodexInstallGuide />}

          <button
            type="button"
            onClick={openPalette}
            className="inline-flex min-h-10 items-center rounded-full border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
          >
            More
          </button>
        </div>
      </div>)}

      {["check-in","check-out"].includes(workWindow)&&<ClockModal skipLocation={isAdmin} action={workWindow==="check-in"?"clock_in":"clock_out"} workerName={userName} onClose={()=>setWorkWindow(null)}/>}
      {["org","request","manage"].includes(workWindow)&&<AbsenceWindows key={workWindow} mode={workWindow} onClose={()=>setWorkWindow(null)} onSwitch={setWorkWindow}/>}
      <AnimatePresence>{paletteOpen ? (
        <motion.div initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:reduce?0:.14}}
          className="fixed inset-0 z-50 bg-black/45 px-3 py-8 sm:px-6"
          onMouseDown={closePalette}
        >
          <motion.div initial={{y:reduce?0:-8,scale:reduce?1:.98}} animate={{y:0,scale:1}} exit={{y:reduce?0:-5,scale:reduce?1:.98}} transition={{duration:reduce?0:.16}}
            className="mx-auto w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-2xl"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-2">
              <Search className="h-4 w-4 text-slate-500" />
              <input
                autoFocus
                value={query}
                onChange={(event) => { setQuery(event.target.value); setSelectedIndex(0); }}
                onKeyDown={handleSearchKeyDown}
                placeholder="Search people, tasks, customers, and more…"
                role="combobox"
                aria-controls="dashboard-feature-results"
                aria-expanded="true"
                aria-activedescendant={visibleFeatures[activeResultIndex] ? `dashboard-feature-${visibleFeatures[activeResultIndex].id}` : undefined}
                className="h-10 flex-1 border-0 bg-transparent text-sm text-slate-900 outline-none"
              />
              <button
                type="button"
                onClick={closePalette}
                className="inline-flex min-h-8 items-center justify-center rounded-md border border-slate-200 px-2 text-slate-600 transition hover:bg-slate-100"
                aria-label="Close command palette"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-[60vh] overflow-auto">
              {visibleFeatures.length === 0 ? (
                <p className="px-4 py-6 text-sm text-slate-500">No matches in your workspace.</p>
              ) : (
                <ul id="dashboard-feature-results" role="listbox" className="divide-y divide-slate-100">
                  {visibleFeatures.map((feature, index) => (
                    <li key={feature.id}>
                      <button
                        id={`dashboard-feature-${feature.id}`}
                        role="option"
                        aria-selected={index === activeResultIndex}
                        type="button"
                        onClick={() => runFeature(feature)}
                        onMouseEnter={() => setSelectedIndex(index)}
                        className={`flex w-full items-start justify-between gap-3 px-4 py-3 text-left transition ${index === activeResultIndex ? "bg-[#FFF8E5]" : "hover:bg-slate-50"}`}
                      >
                        <span>
                          <span className="block text-sm font-semibold text-slate-900">{feature.label}</span>
                          <span className="mt-0.5 block text-xs text-slate-500">{feature.description}</span>
                        </span>
                        <span className="rounded-md border border-slate-200 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500">
                          {feature.type === "tab" ? "Tab" : "Open"}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </motion.div>
        </motion.div>
      ) : null}</AnimatePresence>
    </section>
  );
}
