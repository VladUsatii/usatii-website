"use client";
import { pageForDocumentPath } from "@/lib/dashboard-acl-routes";

import { AdminIcon } from "./AdminIcon";
import Link from "next/link";
import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "framer-motion";
import { ChevronLeft, Menu, X, ArrowUpRight } from "lucide-react";
import { LogoutButton } from "@/components/auth/LogoutButton";

const navItems = [
  { href: "/admin", label: "Employees", icon: "employees" },
  { href: "/admin/content", label: "Site management", icon: "content" },
  { href: "/admin/media", label: "Media", icon: "media" },
  { href: "/admin/learning", label: "Academy", icon: "academy" },
  { href: "/admin/access", label: "Employee access", icon: "access" },
  { href: "/admin/settings", label: "Settings", icon: "settings" },
  { href: "/admin/recruiting", label: "Recruiting", icon: "recruiting" },
];

function isActivePath(pathname, href) {
  const normalizedPath = String(pathname || "").trim();
  const normalizedHref = String(href || "").trim();
  if (!normalizedPath || !normalizedHref) return false;
  if (normalizedPath === normalizedHref) return true;
  if (normalizedHref === "/admin") return false;
  return normalizedPath.startsWith(`${normalizedHref}/`);
}

function NavigationItems({
  collapsed = false,
  pathname = "",
  selectedLearningView = "builder",
  canAuthorCourses = false,
  canManageAssignments = false,
  canViewReports = false,
  canAccessRecruitment = false,
  pages = null,
  onNavigate = null,
}) {
  const reduce = useReducedMotion();
  const [learningOpen, setLearningOpen] = useState(true);
  const inLearningRoute = isActivePath(pathname, "/admin/learning") || pathname === "/admin/learning";
  const learningSubmenuItems = [
    { href: "/admin/learning?view=builder", label: "Course Builder", view: "builder" },
    ...(canManageAssignments ? [{ href: "/admin/learning?view=assignments", label: "Assignments", view: "assignments" }] : []),
    ...(canViewReports ? [{ href: "/admin/learning?view=progress", label: "Progress", view: "progress" }] : []),
  ];

  return (
    <nav className="space-y-1">
      {navItems.filter(item => !pages || pages[pageForDocumentPath(item.href)]?.view).map((item) => {
        if (item.href === "/admin/learning" && !canAuthorCourses) {
          return null;
        }
        if (item.href === "/admin/recruiting" && !canAccessRecruitment) {
          return null;
        }

        const active = isActivePath(pathname, item.href);
        const isLearningItem = item.href === "/admin/learning";
        const showLearningSubmenu = isLearningItem && inLearningRoute && learningOpen && !collapsed;

        return (
          <div key={item.href} className="space-y-1">
          <div className="flex items-center gap-1">
            <Link
              href={item.href}
              aria-current={active ? "page" : undefined}
              aria-label={item.label}
              title={collapsed ? item.label : undefined}
              onClick={onNavigate || undefined}
              className={`group flex min-w-0 flex-1 items-center rounded-md py-1.5 text-[13px] font-medium transition ${collapsed ? "justify-center gap-0 px-0" : "gap-2 px-2"} ${
                active
                  ? "bg-neutral-200/60 text-neutral-900"
                  : "text-neutral-600 hover:bg-neutral-200/40 hover:text-neutral-900"
              }`}
            >
              <AdminIcon name={item.icon} size={16} className="shrink-0 text-neutral-500" />
              {!collapsed && <motion.span initial={{opacity:0}} animate={{opacity:1}} transition={{duration:reduce?0:.12}} className="flex-1 whitespace-nowrap">{item.label}</motion.span>}
            </Link>

            {!collapsed && isLearningItem && inLearningRoute && <button type="button" aria-label="Toggle Academy sections" aria-expanded={learningOpen} onClick={()=>setLearningOpen(value=>!value)} className="rounded-md p-1 text-neutral-400 hover:bg-neutral-200/50"><motion.span className="flex" animate={{rotate:learningOpen?0:-90}} transition={{duration:reduce?0:.14}}><AdminIcon name="chevron" size={14}/></motion.span></button>}
            </div>
            <AnimatePresence initial={false}>{showLearningSubmenu ? (
              <motion.div initial={{height:0,opacity:0}} animate={{height:"auto",opacity:1}} exit={{height:0,opacity:0}} transition={{duration:reduce?0:.16}} className="ml-4 overflow-hidden space-y-1 border-l border-neutral-200 pl-3">
                {learningSubmenuItems.map((subItem) => {
                  const subActive = selectedLearningView === subItem.view;
                  return (
                    <Link
                      key={subItem.view}
                      href={subItem.href}
                      onClick={onNavigate || undefined}
                      className={`block rounded-md px-2 py-1 text-xs font-semibold transition ${
                        subActive
                          ? "bg-neutral-200/60 text-neutral-800"
                          : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                      }`}
                    >
                      {subItem.label}
                    </Link>
                  );
                })}
              </motion.div>
            ) : null}</AnimatePresence>
          </div>
        );
      })}
    </nav>
  );
}

export function AdminShell({ children, user }) {
  const reduceMotion = useReducedMotion();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState(false);
  const role = String(user?.role || "").trim().toLowerCase();
  const status = String(user?.status || "").trim().toLowerCase();
  const isActiveAdmin = role === "admin" && status === "active";
  const canAuthorCourses = user?.capabilities?.pages ? user.capabilities.pages["course-builder"]?.view : isActiveAdmin || Boolean(user?.capabilities?.canWriteLmsCourses || user?.canWriteLmsCourses);
  const canManageAssignments = isActiveAdmin;
  const canViewReports = isActiveAdmin;
  const canAccessRecruitment = isActiveAdmin || Boolean(user?.capabilities?.canAccessRecruitment);
  const selectedLearningView = useMemo(() => {
    const rawValue = String(searchParams?.get("view") || "builder")
      .trim()
      .toLowerCase();
    if (rawValue === "assignments") {
      return canManageAssignments ? "assignments" : "builder";
    }
    if (rawValue === "progress") {
      return canViewReports ? "progress" : "builder";
    }
    return "builder";
  }, [canManageAssignments, canViewReports, searchParams]);
  const pageTitle = useMemo(() => {
    const normalizedPath = String(pathname || "/admin").replace(/\/+$/, "") || "/admin";
    if (normalizedPath === "/admin/learning") {
      return selectedLearningView === "assignments"
        ? "Course Assignments"
        : selectedLearningView === "progress"
          ? "Course Progress"
          : "Course Builder";
    }
    if (normalizedPath.startsWith("/admin/recruiting/")) return "Application Review";
    if (normalizedPath === "/admin/recruiting") return "Recruiting";
    if (normalizedPath === "/admin/content") return "Site management";
    if (normalizedPath === "/admin/media") return "Media";
    if (normalizedPath === "/admin/access") return "Employee access";
    if (normalizedPath === "/admin/settings") return "Settings";
    return "Employees";
  }, [pathname, selectedLearningView]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [mobileMenuOpen]);

  return (
    <MotionConfig reducedMotion="user"><div className="admin-surface min-h-screen text-neutral-900">
      <div className="lg:flex">
        <motion.aside
          initial={false}
          animate={{width:desktopSidebarCollapsed?56:208}}
          transition={{duration:reduceMotion?0:.18,ease:"easeInOut"}}
          className="sticky top-0 hidden h-screen shrink-0 overflow-hidden border-r border-neutral-200/70 bg-[#f7f7f7] lg:flex"
          aria-label="Admin navigation"
        >
          <div className="flex w-full flex-col px-2 py-3">
            <Link href="/admin" aria-label="USATII admin" className="mb-6 flex h-9 items-center justify-center overflow-hidden">
              <AnimatePresence mode="wait" initial={false}><motion.span key={desktopSidebarCollapsed?"icon":"logo"} initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:reduceMotion?0:.08}}>
                <Image src={desktopSidebarCollapsed?"/brand/usatii-media-orb-icon.png":"/brand/usatii-media-logo.png"} width={desktopSidebarCollapsed?28:144} height={32} alt="USATII" className="h-8 w-auto object-contain" priority />
              </motion.span></AnimatePresence>
            </Link>
            <NavigationItems
              collapsed={desktopSidebarCollapsed}
              pages={user?.capabilities?.pages}
              pathname={pathname}
              selectedLearningView={selectedLearningView}
              canAuthorCourses={canAuthorCourses}
              canManageAssignments={canManageAssignments}
              canViewReports={canViewReports}
              canAccessRecruitment={canAccessRecruitment}
            />
            <div className="mt-auto space-y-3 pt-6">
              {!desktopSidebarCollapsed && <><p className="truncate px-2 text-xs font-medium text-slate-500">{user?.name || user?.email || "Admin"}</p></>}
              <button type="button" onClick={()=>setDesktopSidebarCollapsed(value=>!value)} aria-label={desktopSidebarCollapsed?"Expand admin menu":"Collapse admin menu"} aria-expanded={!desktopSidebarCollapsed} className="flex h-7 w-full items-center justify-center gap-2 rounded-md text-xs text-neutral-500 hover:bg-neutral-200/60">
                <motion.span animate={{rotate:desktopSidebarCollapsed?180:0}} transition={{duration:reduceMotion?0:.18}} className="flex"><ChevronLeft className="h-4 w-4"/></motion.span>{!desktopSidebarCollapsed && "Collapse"}
              </button>
            </div>
          </div>
        </motion.aside>

        <div className="min-w-0 flex-1">
          <div className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 px-4 py-3  backdrop-blur-xl lg:hidden">
            <div className="flex items-center justify-between gap-3">
              <p className="truncate text-base font-bold text-slate-950">{pageTitle}</p>
              <button
                type="button"
                onClick={() => setMobileMenuOpen((current) => !current)}
                className="inline-flex min-h-8 items-center justify-center rounded-xl border border-slate-200 bg-white px-3 text-slate-700 "
                aria-label={mobileMenuOpen ? "Close admin menu" : "Open admin menu"}
                aria-expanded={mobileMenuOpen}
              >
                {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <motion.section
            initial={{ opacity: 0, y: reduceMotion ? 0 : 3 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.15, ease: "easeOut" }}
            className="min-h-screen px-4 py-5 sm:px-6 lg:px-6 lg:py-4"
          >
            <header className="mb-4 hidden min-h-8 items-center justify-between gap-4 border-b border-slate-200/80 px-0 pb-3 lg:flex">
              <h1 className="text-base font-semibold tracking-tight text-neutral-800">{pageTitle}</h1>
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href="/dashboard"
                  className="inline-flex min-h-8 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700  transition hover:border-neutral-300 hover:text-slate-950"
                >
                  Staff Dashboard <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
                <LogoutButton className="inline-flex min-h-8 items-center rounded-lg px-3 text-xs font-medium text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-800" />
              </div>
            </header>
            <motion.div key={`${pathname}:${searchParams?.toString()}`} initial={{opacity:0,y:reduceMotion?0:3}} animate={{opacity:1,y:0}} transition={{duration:reduceMotion?0:.16}} className="admin-content-flat">
              {children}
            </motion.div>
          </motion.section>
        </div>
      </div>

      <AnimatePresence>{mobileMenuOpen && <motion.div initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:reduceMotion?0:.16}} className="fixed inset-0 z-40 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className={`absolute inset-0 bg-black/25 transition-opacity ${mobileMenuOpen ? "opacity-100" : "opacity-0"}`}
          aria-label="Close admin menu overlay"
        />
        <motion.aside initial={{x:reduceMotion?0:-208}} animate={{x:0}} exit={{x:reduceMotion?0:-208}} transition={{duration:reduceMotion?0:.18}} className="absolute inset-y-0 left-0 w-60 border-r border-neutral-200 bg-[#f7f7f7] px-3 py-4">
          <div className="mb-4 flex items-center justify-between gap-2">
            <Image src="/brand/usatii-media-logo.png" width={140} height={32} alt="USATII" className="h-8 w-auto object-contain"/>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="inline-flex min-h-8 items-center justify-center rounded-xl border border-slate-200 bg-white px-2 text-slate-700"
              aria-label="Close admin menu"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <NavigationItems
              pages={user?.capabilities?.pages}
            pathname={pathname}
            selectedLearningView={selectedLearningView}
            canAuthorCourses={canAuthorCourses}
            canManageAssignments={canManageAssignments}
            canViewReports={canViewReports}
            canAccessRecruitment={canAccessRecruitment}
            onNavigate={() => setMobileMenuOpen(false)}
          />
          <div className="mt-6 space-y-2 border-t border-slate-200 pt-4">
            <Link
              href="/dashboard"
              onClick={() => setMobileMenuOpen(false)}
              className="inline-flex min-h-8 w-full items-center justify-between rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-semibold text-slate-700"
            >
              Staff Dashboard <ArrowUpRight className="h-4 w-4" />
            </Link>
            <div className="flex gap-2">
              
              <LogoutButton className="inline-flex min-h-8 items-center rounded-lg px-3 text-xs font-medium text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-800" />
            </div>
          </div>
        </motion.aside>
      </motion.div>}</AnimatePresence>
    </div></MotionConfig>
  );
}
