'use client';

import './dashboard-suite.css';
import { DashboardTabs } from '@/components/dashboard/DashboardTabs';
import { DashboardTopBarTitle } from '@/components/dashboard/DashboardTopBarTitle';
import { DashboardTableSelection } from '@/components/dashboard/TableSelection';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { DashboardHomeHero } from '@/components/dashboard/DashboardHomeHero';
import { OverviewSectionDeck } from '@/components/dashboard/OverviewSectionDeck';
import AdminTelemetryPane from '@/app/admin/_components/admin-telemetry-pane';
import ApplicationsTab from '@/app/dashboard/applications-tab';
import { SalesScripts } from '../../../dashboard-suite/components/dashboard/SalesScripts';
import PayrollPanel from '@/components/dashboard/PayrollPanel';
async function fetchJson(url, options = {}) {
  const response = await fetch(url, { ...options, cache: 'no-store' });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `Request failed (${response.status}).`);
  return payload;
}

function Stat({ label, value, note }) {
  return <div className="border border-slate-300 bg-white p-4"><p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-500">{label}</p><p className="mt-2 text-2xl font-semibold text-slate-950">{value}</p>{note ? <p className="mt-1 text-xs text-slate-500">{note}</p> : null}</div>;
}

function OverviewTab({ email }) {
  const section = useSearchParams().get('tab');
  useEffect(() => {
    if (['applications', 'payroll', 'sales-scripts'].includes(section)) {
      window.dispatchEvent(new CustomEvent('dashboard-analytics-open', { detail: section }));
      document.getElementById('dashboard-analytics')?.scrollIntoView();
    }
  }, [section]);
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { fetchJson('/api/admin/overview?clientId=all').then(setOverview).catch((caught) => setError(caught.message)); }, []);
  const totals = overview?.totals || {};
  const sections = [['dashboard-page-stats','Page Stats'],['attention','Attention queue'],['billing','Billing'],['activity','Recent activity'],['dashboard-acquisition','Acquisition'],['applications','Applications'],['payroll','Payroll'],['sales-scripts','Sales Scripts']];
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
          <ApplicationsTab/>
          <PayrollPanel/>
          <SalesScripts/>
      </OverviewSectionDeck>
    </div>
  );
}

export default function UsatiiDashboard({ adminEmail, userId, capabilities, isAdmin }) {
  const params = useSearchParams();
  const initialTab = params.get('tab') || 'overview';

  return (
    <main className="dashboard-light min-h-screen bg-slate-100 text-slate-900">
      <DashboardTableSelection />
      <DashboardTabs searchAdmin={isAdmin} playgroundUserId={userId} playgroundUserName={adminEmail}
        initialTab={initialTab} capabilities={capabilities}
        boardOnly={initialTab === 'workflow' && params.get('employeeBoard') === '1'}
        topBar={<DashboardTopBarTitle currentUserId={userId} />}>
        {isAdmin ? <OverviewTab email={adminEmail} /> : <DashboardHomeHero userName={adminEmail} />}
      </DashboardTabs>
    </main>
  );
}
