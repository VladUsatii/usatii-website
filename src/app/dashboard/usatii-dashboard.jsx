'use client';

import './dashboard-suite.css';
import dynamic from 'next/dynamic';
const AutomationsTab = dynamic(() => import('@/components/dashboard/AutomationsTab').then(module => module.AutomationsTab));
const AIChatShell = dynamic(() => import('@/components/dashboard/AIChatShell').then(module => module.AIChatShell));
import { DashboardTabsContext } from '@/components/dashboard/DashboardTabs';
import { DashboardHomeHero } from '@/components/dashboard/DashboardHomeHero';
import { OverviewSectionDeck } from '@/components/dashboard/OverviewSectionDeck';

import { AnimatePresence, motion } from 'framer-motion';
import {
  Workflow, Sparkles, BookOpen,
  Boxes,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  GraduationCap,
  LayoutDashboard,
  Library,
  Menu,
  MessageCircle,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { LiveChatTab } from '@/components/dashboard/LiveChatTab';
import AdminTelemetryPane from '@/app/admin/_components/admin-telemetry-pane';
import ApplicationsTab from '@/app/dashboard/applications-tab';
import { CatalogTab } from '@/components/dashboard/CatalogTab';
import { AppointmentsCalendarTab as CalendarTab } from '@/components/dashboard/AppointmentsCalendarTab';
import { LibraryTab } from '@/components/dashboard/LibraryTab';
import { CustomersTab } from '@/components/dashboard/CustomersTab';
import { LearningAssignmentsTab } from '@/components/dashboard/LearningAssignmentsTab';
import { LearningManagementPanel } from '@/components/admin/LearningManagementPanel';

import { WorkflowBoardTab } from '@/components/dashboard/WorkflowBoardTab';

import { SchedulingSubmissionsTab } from '@/components/dashboard/SchedulingSubmissionsTab';

import { InventoryTab } from '@/components/dashboard/InventoryTab';
import { CommunicationsTab } from '@/components/dashboard/CommunicationsTab';
import { DashboardSoftphoneProvider } from '@/components/dashboard/DashboardSoftphoneProvider';
import { AccountingTab } from '@/components/dashboard/AccountingTab';

import { SalesTab } from '@/components/dashboard/SalesTab';
import { SalesScripts } from '../../../dashboard-suite/components/dashboard/SalesScripts';

import { EmployeeTimeTab as Timecard } from '@/components/dashboard/EmployeeTimeTab';

import { DocsTab } from '../../../dashboard-suite/components/dashboard/docs/DocsTab';
import { LiveOperationalGuide } from '../../../dashboard-suite/components/dashboard/docs/LiveOperationalGuide';

import { EmployeeProfilesTab } from '../../../dashboard-suite/components/dashboard/EmployeeProfilesTab';

import PayrollPanel from '@/components/dashboard/PayrollPanel';

const TABS = [
  { id: 'payroll', label: 'Payroll', note: 'Effective rates, shifts and estimated pay', icon: Users },
  { id: 'employee-profiles', label: 'People', note: 'Team profiles', icon: Users },
  { id: 'docs', label: 'Docs', note: 'Guides and team progress', icon: BookOpen },
  { id: 'time', label: 'Timecard', note: 'Clock in and review shifts', icon: CalendarClock },
  { id: 'communications', label: 'Calls', note: 'Calls, messages and contacts', icon: MessageCircle },
  { id: 'sales', label: 'Sales', note: 'Recordings, playlists and scorecards', icon: Users },
  { id: 'sales-scripts', label: 'Sales Scripts', note: 'Meeting scripts and scoring guidance', icon: BookOpen },
  { id: 'accounting', label: 'Accounting', note: 'Books, transactions and reports', icon: Boxes },
  { id: 'leads', label: 'Leads', note: 'Leads', icon: Users },
  { id: 'automations', label: 'Automations', note: 'Workflows and connections', icon: Workflow },
  { id: 'ai', label: 'USATII AI', note: 'Workspace assistant', icon: Sparkles },
  { id: 'workflow', label: 'Work', note: 'Work boards', icon: LayoutDashboard },
  { id: 'overview', label: 'Overview', note: 'Business intelligence', icon: LayoutDashboard },
  { id: 'applications', label: 'Applications', note: 'Candidate inbox', icon: Users },
  { id: 'customers', label: 'Customers', note: 'Clients and workspaces', icon: Users },
  { id: 'inventory', label: 'Inventory', note: 'Items, labels and scanning', icon: Boxes },
  { id: 'catalog', label: 'Catalog', note: 'Software and pricing', icon: Boxes },
  { id: 'calendar', label: 'Calendar', note: 'Calls and milestones', icon: CalendarClock },
  { id: 'library', label: 'Library', note: 'Shared company documents', icon: Library },
  { id: 'live-chat', label: 'Live Chat', note: 'Website inbox', icon: MessageCircle },
  { id: 'academy', label: 'Academy', note: 'Assigned courses', icon: GraduationCap },
  { id: 'course-builder', label: 'Course Builder', note: 'Create and edit courses', icon: BookOpen },
];

const tabAliases = { 'appointments-calendar': 'calendar', scheduling: 'leads', learning: 'academy', changelog: 'docs' };
function resolveTab(id) {
  return tabAliases[id] || id;
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, { ...options, cache: 'no-store' });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `Request failed (${response.status}).`);
  return payload;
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

function Stat({ label, value, note }) {
  return <div className="border border-slate-300 bg-white p-4"><p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-500">{label}</p><p className="mt-2 text-2xl font-semibold text-slate-950">{value}</p>{note ? <p className="mt-1 text-xs text-slate-500">{note}</p> : null}</div>;
}

function OverviewTab({ email, onSelect }) {
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { fetchJson('/api/admin/overview?clientId=all').then(setOverview).catch((caught) => setError(caught.message)); }, []);
  const totals = overview?.totals || {};
  const sections = [['operations','Operations'],['attention','Attention queue'],['billing','Billing'],['activity','Recent activity'],['acquisition','Acquisition']];
  const dollars = (cents) => (Number(cents || 0) / 100).toLocaleString(undefined,{style:'currency',currency:'USD'});
  return (
    <div className="space-y-5">
      <DashboardHomeHero userName={email} isAdmin />
      {error ? <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
      <OverviewSectionDeck sections={sections.map(([id,label]) => ({id,label}))}>
          <div className="space-y-5"><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><Stat label="Clients" value={totals.clientCount ?? '—'} note="portal accounts" /><Stat label="Active Work" value={totals.activeWork ?? '—'} note="tracked deliverables" /><Stat label="Blocked" value={totals.blockedWork ?? '—'} note="requires intervention" /><Stat label="Late" value={totals.lateWork ?? '—'} note="past due" /><Stat label="Ready for Review" value={totals.readyForReview ?? '—'} note="awaiting action" /><Stat label="Unpaid Invoices" value={totals.unpaidInvoices ?? '—'} note="open balances" /><Stat label="Open Balance" value={dollars(totals.unpaidAmountCents)} note="accounts receivable" /><Stat label="Paid This Month" value={dollars(totals.paidThisMonthCents)} note="recognized receipts" /></div></div>
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white"><div className="divide-y divide-slate-200">{(overview?.ownerAttention||[]).map((item)=><article key={item.clientUserId} className="grid gap-3 p-4 sm:grid-cols-[1fr_180px_1.3fr]"><div><p className="font-bold text-slate-950">{item.clientName}</p><span className={`mt-2 inline-flex rounded-full px-2 py-1 text-[10px] font-black uppercase ${item.severity==='high'?'bg-rose-50 text-rose-700':'bg-amber-50 text-amber-700'}`}>{item.severity}</span></div><p className="text-sm font-semibold text-slate-700">{item.issue}</p><p className="text-sm text-slate-500">{item.action}</p></article>)}{!(overview?.ownerAttention||[]).length?<p className="p-8 text-sm text-slate-500">Nothing needs immediate attention.</p>:null}</div></div>
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>{['Invoice','Customer','Status','Due','Amount'].map((label)=><th key={label} className="px-4 py-3">{label}</th>)}</tr></thead><tbody className="divide-y">{(overview?.unpaidInvoices||[]).map((invoice)=><tr key={invoice.id}><td className="px-4 py-4 font-bold">#{invoice.id}</td><td className="px-4 py-4">{invoice.clientName}</td><td className="px-4 py-4"><span className={`rounded-full px-2 py-1 text-xs font-bold ${invoice.status==='overdue'?'bg-rose-50 text-rose-700':'bg-amber-50 text-amber-700'}`}>{invoice.status}</span></td><td className="px-4 py-4">{invoice.dueDate||'—'}</td><td className="px-4 py-4 font-bold">{dollars(invoice.amountCents)}</td></tr>)}</tbody></table>{!(overview?.unpaidInvoices||[]).length?<p className="p-8 text-sm text-slate-500">No open invoices.</p>:null}</div>
          <div className="rounded-2xl border border-slate-200 bg-white p-2">{(overview?.recentActivity||[]).map((item)=><div key={item.id} className="flex gap-3 rounded-xl p-3 hover:bg-slate-50"><span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-violet-500"/><div className="min-w-0 flex-1"><div className="flex flex-wrap justify-between gap-2"><p className="font-bold text-slate-950">{item.clientName}</p><time className="text-xs text-slate-400">{item.happenedAt?new Date(item.happenedAt).toLocaleString():'—'}</time></div><p className="mt-1 text-sm text-slate-600">{item.summary}</p><p className="mt-1 text-[10px] font-black uppercase tracking-wider text-[#927431]">{item.type}</p></div></div>)}</div>
          <AdminTelemetryPane/>
      </OverviewSectionDeck>
    </div>
  );
}

export default function UsatiiDashboard({ adminEmail }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [guide, setGuide] = useState(null);
  const [builderView, setBuilderView] = useState('builder');
  const [docsView, setDocsView] = useState('guides');
  const requested = resolveTab(searchParams.get('tab'));
  const initial = TABS.some((tab) => tab.id === requested) ? requested : 'overview';
  const [activeTab, setActiveTab] = useState(initial);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  function selectTab(requestedTab) {
    const tabId = resolveTab(requestedTab);
    if (!TABS.some(tab => tab.id === tabId)) return;
    setActiveTab(tabId); setMobileMenuOpen(false);
    const params = new URLSearchParams(window.location.search);
    if (tabId === 'overview') params.delete('tab'); else params.set('tab', tabId);
    window.history.replaceState(window.history.state, '', params.toString() ? `/dashboard?${params}` : '/dashboard');
  }

  const activeLabel = TABS.find((tab) => tab.id === activeTab)?.label || 'Overview';
  const content = useMemo(() => {
    if (activeTab === 'automations') return <AutomationsTab canWrite onAskAi={() => selectTab('ai')} />;
    if (activeTab === 'ai') return <AIChatShell contextPages={Object.fromEntries(TABS.map(({id}) => [id, {view:true, write:true}]))} />;
    if (activeTab === 'payroll') return <PayrollPanel />;
    if (activeTab === 'employee-profiles') return <EmployeeProfilesTab />;
    if (activeTab === 'docs') return <DocsTab tabOptions={TABS} initialView={docsView} onViewChange={setDocsView} onStart={next => { setGuide(next); selectTab(next.tab); }} />;
    if (activeTab === 'overview') return <OverviewTab email={adminEmail} onSelect={selectTab} />;
    if (activeTab === 'communications') return <CommunicationsTab />;
    if (activeTab === 'sales') return <SalesTab canWrite />;
    if (activeTab === 'sales-scripts') return <SalesScripts />;
    if (activeTab === 'time') return <Timecard />;
    if (activeTab === 'workflow') return <WorkflowBoardTab canViewInvoices />;
    if (activeTab === 'leads') return <SchedulingSubmissionsTab capabilities={{canWriteLeads:true, canReadMarketing:true}} />;
    if (activeTab === 'accounting') return <AccountingTab userName={adminEmail} />;
    if (activeTab === 'applications') return <ApplicationsTab />;
    if (activeTab === 'customers') return <CustomersTab canViewInvoices />;
    if (activeTab === 'inventory') return <InventoryTab />;
    if (activeTab === 'catalog') return <CatalogTab />;
    if (activeTab === 'calendar') return <CalendarTab />;
    if (activeTab === 'library') return <LibraryTab preferenceScope={adminEmail} />;
    if (activeTab === 'live-chat') return <LiveChatTab canConvertCustomer canViewCustomers />;
    if (activeTab === 'academy') return <LearningAssignmentsTab />;
    if (activeTab === 'course-builder') return <><nav aria-label="Course Builder" className="mb-4 flex gap-4">{['builder','assignments','progress'].map(view => <button key={view} className="capitalize" aria-pressed={view===builderView} onClick={() => setBuilderView(view)}>{view}</button>)}</nav><LearningManagementPanel selectedView={builderView} canManageAssignments canViewReports /></>;
    return null;
  }, [activeTab, adminEmail, docsView, builderView, searchParams]);

  async function logout() { await fetch('/api/portal/auth/logout', { method: 'POST' }); router.push('/admin/login'); router.refresh(); }

  return (
    <DashboardTabsContext.Provider value={{activeTab, tabOptions:TABS, setActiveTab:selectTab, startGuide:next => {setGuide(next); selectTab(next.tab);}}}>
    <DashboardSoftphoneProvider browserSoftphoneEnabled={false} showBrowserSoftphone={false} onOpenCommunications={() => selectTab('communications')}>
    {activeTab !== 'overview' && <DashboardHomeHero compact userName={adminEmail} isAdmin />}
    <div className={`admin-surface dashboard-light min-h-screen bg-slate-100 lg:grid ${collapsed ? 'lg:grid-cols-[minmax(0,1fr)]' : 'lg:grid-cols-[104px_minmax(0,1fr)]'}`}>
      {guide && <LiveOperationalGuide guide={guide} activeTab={activeTab} onNavigate={selectTab} onClose={() => setGuide(null)} onViewProgress={() => { setGuide(null); setDocsView('progress'); selectTab('docs'); }} />}
      <aside className={`sticky top-0 hidden h-screen overflow-y-auto overscroll-contain border-r border-slate-200 bg-white p-1.5 ${collapsed ? 'lg:hidden' : 'lg:flex'}`}><TabList tabs={TABS} activeTab={activeTab} onSelect={selectTab} rail /></aside>
      <div className="min-w-0 bg-slate-100">
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white"><div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8"><div className="flex items-center gap-3"><button type="button" onClick={() => setCollapsed((value) => !value)} className="hidden min-h-9 items-center rounded-lg border border-slate-200 bg-white px-3 text-slate-700 lg:inline-flex" aria-label={collapsed ? 'Expand dashboard menu' : 'Collapse dashboard menu'}>{collapsed ? <ChevronRight className="h-4 w-4"/> : <ChevronLeft className="h-4 w-4"/>}</button><button type="button" onClick={() => setMobileMenuOpen((value) => !value)} className="inline-flex min-h-9 items-center rounded-lg border border-slate-200 bg-white px-3 text-slate-700 lg:hidden">{mobileMenuOpen ? <X className="h-4 w-4"/> : <Menu className="h-4 w-4"/>}</button><div><p className="text-xs font-black tracking-tight text-slate-950">USATII</p><p className="text-[10px] uppercase tracking-[0.12em] text-slate-500">{activeLabel}</p></div></div><div className="flex items-center gap-3"><span className="hidden text-xs text-slate-500 sm:block">{adminEmail}</span><button type="button" onClick={logout} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700">Logout</button></div></div></header>
        <section data-guide-workspace data-employee-workflow={activeTab === 'workflow' || undefined} className={['accounting','docs','library','sales','time','workflow','automations','ai'].includes(activeTab) ? '' : 'px-4 py-5 sm:px-6 lg:px-8 lg:py-6'}><AnimatePresence mode="wait" initial={false}><motion.div key={activeTab} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2, ease: 'easeOut' }}>{content}</motion.div></AnimatePresence></section>
      </div>
      <div className={`fixed inset-0 z-40 lg:hidden ${mobileMenuOpen ? '' : 'pointer-events-none'}`}><button type="button" onClick={() => setMobileMenuOpen(false)} className={`absolute inset-0 bg-black/55 transition-opacity ${mobileMenuOpen ? 'opacity-100' : 'opacity-0'}`} aria-label="Close dashboard menu"/><aside className={`absolute inset-y-0 left-0 w-72 overflow-y-auto overscroll-contain border-r border-slate-200 bg-white px-4 py-6 transition-transform ${mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'}`}><div className="mb-4 flex items-center justify-between"><p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#927431]">USATII Menu</p><button type="button" onClick={() => setMobileMenuOpen(false)} className="rounded-lg border border-slate-200 p-2"><X className="h-4 w-4"/></button></div><TabList tabs={TABS} activeTab={activeTab} onSelect={selectTab}/></aside></div>
    </div>
    </DashboardSoftphoneProvider>
    </DashboardTabsContext.Provider>
  );
}
