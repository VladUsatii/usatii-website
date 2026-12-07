"use client";
import { WidgetCalendarHost, AccountingReport, BankAccounts, ProfitWidget, SalesFunnel } from "./AccountingBookWidgets";
import { InvoiceLauncher } from "./InvoiceWorkspace";
import AutomationTooltip from "./AutomationTooltip";
import SiteSelect from "@/components/ui/Selector";

import { useContext, useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowUpRight, Maximize2, GripVertical, Settings2, X, Plus, Pencil, CircleCheck, Flag } from "lucide-react";

import AccountingRecordFeed, { RECORD_FEEDS } from "./AccountingRecordFeed";
import { AccountingRecordContext } from "./AccountingInspector";
import { WorkCount } from "./WorkFlowMotion";
import AccountingAnalysis from "./AccountingAnalysis";
import AccountingWidgetSettings from "./AccountingWidgetSettings";
import {
  CHART_RECIPES,
  SNAPSHOTS,
  PERIODS,
  snapshotWidget,
  templateWidgets,
} from "@/lib/qbo/dashboard-catalog";
import { QBO_TRANSACTION_ENTITY_TYPES } from "@/lib/qbo/constants";
import { ACCOUNTING_PIN_OPTIONS } from "@/lib/qbo/workspace-layout";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const format = (value) => (value == null ? "—" : money.format(value));

function Bars({ rows }) {
  const reduced = useReducedMotion();
  const max = Math.max(1, ...rows.map(([, v]) => Math.abs(v || 0)));
  return (
    <div className="space-y-3">
      {rows.map(([label, value, color]) => (
        <div key={label}>
          <div className="flex justify-between gap-3 text-sm">
            <span>{label}</span>
            <strong>{format(value)}</strong>
          </div>
          <div className="mt-1 h-2 rounded-full bg-slate-100">
            <motion.div
              className="h-full rounded-full"
              initial={reduced ? false : { width: 0 }}
              animate={{ width: (Math.abs(value || 0) / max) * 100 + "%" }}
              transition={{ duration: reduced ? 0 : 0.35 }}
              style={{ background: color }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function WidgetContent({ config, snapshot, navigate, inspect, layout }) {
  const reduced = useReducedMotion();
  const openRecord = useContext(AccountingRecordContext);
  const {
    summary = {},
    dailySummary: daily = {},
    monthClose: close = {},
    recentTransactions = [],
    reportSnapshots = [],
  } = snapshot;
  const metric = (report, key) =>
    reportSnapshots.find((r) => r.reportName === report)?.summary?.metrics?.[key];
  const completed = close.completedCount || 0;
  const pct = close.totalCount ? Math.round((completed / close.totalCount) * 100) : null;
  const incoming = daily.moneyInAmount;
  const outgoing = daily.moneyOutAmount;
  const sources = {
    transactions: recentTransactions,
    projects: (snapshot.projectMargins || []).map((r) => ({
      ...r,
      title: r.customerName || r.customerId,
      totalAmount: r.margin,
    })),
    exceptions: snapshot.exceptionRules?.matches,
    suspicious: (snapshot.attentionQueue || []).filter((r) => r.kind === "suspicious"),
    missingData: Object.entries(snapshot.missingDataSignals || {}).map(([key, v]) => ({
      title: key.replace(/([A-Z])/g, " $1"),
      state: v,
    })),
    handoff: Object.entries(snapshot.accountantPacket?.blockers || {}).map(([key, v]) => ({
      title: key.replace(/([A-Z])/g, " $1"),
      state: v,
    })),
    reviewQueue: snapshot.attentionQueue,
    reports: reportSnapshots,
    approvals: snapshot.pendingApprovals,
    timeLabor: recentTransactions.filter((r) => r.entityType === "TimeActivity"),
    monthClose: close.checklist,
    connection: snapshot.recentSyncRuns,
  };
  const id = config.source;
  if (id === "salesFunnel") return <SalesFunnel revision={snapshot.generatedAt} navigate={navigate}/>;
  if (id === "bankAccounts") return <BankAccounts revision={snapshot.generatedAt} navigate={navigate}/>;
  if (id === "profitLoss" || id === "spending") return <ProfitWidget expenses={id === "spending"} report={reportSnapshots.find(r=>r.reportName==="ProfitAndLoss")}/>;
  if (RECORD_FEEDS[id]) return <AccountingRecordFeed source={id} revision={snapshot.generatedAt} />;
  if (id === "analytics")
    return (
      <AccountingAnalysis
        config={{
          ...config,
          currency: config.currency === "global" ? layout.currency || "USD" : config.currency,
          entity: config.entity === "global" ? layout.entity || "" : config.entity,
        }}
        period={layout.period}
        inspect={inspect}
        revision={snapshot.generatedAt}
      />
    );
  if (id === "position")
    return (
      <>
        <div className="accounting-figure">
          {format(metric("BalanceSheet", "cashAndBank") ?? metric("CashFlow", "cashAtEnd"))}
        </div>
        <p className="mb-4 text-xs text-slate-500">Latest reported cash and bank balance</p>
        <Bars
          rows={[
            ["Receivables", metric("AgedReceivables", "totalReceivables"), "#07836e"],
            ["Payables", metric("AgedPayables", "totalPayables"), "#597594"],
          ]}
        />
      </>
    );
  if (id === "movement")
    return (
      <>
        <div className="accounting-figure">
          {format(incoming == null || outgoing == null ? null : incoming - outgoing)}
        </div>
        <p className="mb-5 text-xs text-slate-500">Net movement · {daily.date || "Indexed transactions"}</p>
        <div className="mb-3 flex h-7 overflow-hidden rounded bg-slate-100" aria-hidden="true">
          {[incoming, outgoing].map((v, i) => (
            <span key={i} style={{ flexGrow: Math.abs(v || 0), background: i ? "#597594" : "#07836e" }} />
          ))}
        </div>
        <p className="text-sm">
          In {format(incoming)} · Out {format(outgoing)}
        </p>
      </>
    );
  if (id === "qualityMilestones") {
    if (!snapshot.connection?.realmId || !summary.totalTransactions)
      return <p className="text-sm text-slate-600">Import QuickBooks transactions to track review milestones.</p>;
    const milestones = [
      ["Receipt evidence", summary.missingReceipts, "receipts", "missing receipts"],
      ["Job assignments", summary.unassignedJobs, "projects", "unassigned expenses"],
      ["Required fields", summary.missingData, "missingData", "records to complete"],
      ["Flagged transactions", summary.suspiciousTransactions, "suspicious", "flagged for review"],
    ].filter(([, count]) => Number.isFinite(count));
    return <ul aria-label="Review milestones" className="divide-y divide-slate-100">
      {milestones.map(([title, count, target, unit]) => (
        <li key={target}><button className="accounting-chart-record" onClick={() => navigate(target)}>
          <span className="flex items-center gap-2">
            {count === 0 ? <CircleCheck size={16} className="text-emerald-700" /> : <Flag size={15} />}
            {title}
          </span>
          <span className={count === 0 ? "text-emerald-700" : "text-slate-600"}>
            {count === 0 ? "Queue clear" : <><WorkCount value={count} /> {unit}</>}
          </span>
        </button></li>
      ))}
    </ul>;
  }
  if (id === "readiness")
    return (
      <>
        <div className="flex items-center gap-5">
          <div className="relative grid size-24 shrink-0 place-items-center">
            <svg aria-hidden="true" className="absolute inset-0 size-full -rotate-90" viewBox="0 0 100 100">
              <circle cx="50" cy="50" r="43" fill="none" stroke="#e7edef" strokeWidth="8" />
              <motion.circle
                cx="50"
                cy="50"
                r="43"
                fill="none"
                stroke="#087f83"
                strokeWidth="8"
                strokeLinecap="round"
                initial={reduced ? false : { pathLength: 0 }}
                animate={{ pathLength: (pct || 0) / 100 }}
                transition={{ duration: reduced ? 0 : 0.45 }}
              />
            </svg>
            <strong className="text-2xl">
              {pct == null ? (
                "—"
              ) : (
                <>
                  <WorkCount value={pct} />%
                </>
              )}
            </strong>
          </div>
          <p className="text-sm">
            {close.totalCount
              ? `${completed} of ${close.totalCount} checks complete`
              : "Checklist unavailable"}
          </p>
        </div>
        {close.totalCount > 0 && (
          <div className="my-2 flex gap-1" aria-label="Close checklist milestones">
            {(close.checklist || []).map((step) => (
              <button key={step.id} type="button"
                className="group flex h-6 min-w-0 flex-1 items-center"
                title={step.title + " · " + step.status}
                aria-label={step.title + ", " + step.status}
                onClick={() => navigate(step.target || "monthClose")}>
                <motion.span className="block h-2 w-full rounded-sm group-hover:h-3"
                  animate={{ backgroundColor: step.status === "completed" ? "#087f83" : "#cbd5e1" }}
                  transition={{ duration: reduced ? 0 : 0.3 }} />
              </button>
            ))}
          </div>
        )}
        {(close.checklist || [])
          .filter((step) => step.status !== "completed")
          .slice(0, 2)
          .map((step) => (
            <button
              key={step.id}
              className="accounting-chart-record"
              onClick={() => navigate(step.target || "monthClose")}
            >
              {step.title}
              <ArrowUpRight size={14} />
            </button>
          ))}
        {close.ready && <p className="mt-3 font-medium text-emerald-700">All close checks complete</p>}
      </>
    );
  if (id === "performance")
    return (
      <>
        <div className="accounting-figure">{format(summary.projectedMargin)}</div>
        <Bars
          rows={[
            ["Net posted revenue", summary.invoiceTotal, "#07836e"],
            ["Net actual costs", summary.costTotal, "#597594"],
          ]}
        />
      </>
    );
  if (id === "attention")
    return (
      <>
        {(snapshot.attentionQueue || []).length ? (
          <ul className="divide-y">
            {snapshot.attentionQueue.slice(0, 4).map((item) => (
              <li key={item.id}>
                <button
                  className="w-full py-2 text-left text-sm"
                  onClick={() =>
                    item.transactionId
                      ? inspect(item.transactionId)
                      : navigate(item.approvalId ? "approvals" : "reviewQueue")
                  }
                >
                  <strong>{item.title}</strong> {item.detail}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">No exceptions in this snapshot.</p>
        )}
      </>
    );
  if (id === "forecast")
    return (
      <CashScenario
        cash={metric("BalanceSheet", "cashAndBank") ?? metric("CashFlow", "cashAtEnd")}
        receivables={metric("AgedReceivables", "totalReceivables")}
        payables={metric("AgedPayables", "totalPayables")}
      />
    );
  const title = config.title,
    rows = sources[id] || [];
  return (
    <>
      <ul className="divide-y divide-slate-100">
        {rows.slice(0, 5).map((r, i) => {
          const txn = recentTransactions.includes(r);
          const label = txn
            ? r.docNumber || r.qboId
            : r.ruleName ||
              r.reportName ||
              r.vendorName ||
              r.title ||
              r.actionType ||
              r.status ||
              (id === "receipts" ? "Receipt evidence" : r.id);
          return (
            <li key={r.id || i}>
              <button
                className="flex w-full justify-between gap-3 py-2 text-left text-sm"
                aria-label={txn ? `Details for ${label}` : undefined}
                onClick={() => {
                  if (txn || r.transactionId) return inspect(r.transactionId || r.id);
                  const types = {
                    projects: "Customer",
                    reports: "@report",
                    connection: "@sync",
                    approvals: "@approval",
                  };
                  if (types[id])
                    return openRecord?.({
                      ...r,
                      entityType: types[id],
                      qboId: id === "projects" ? r.customerId : r.id,
                      displayName: label,
                    });
                  navigate(id);
                }}
              >
                <span>{label}</span>
                <span>
                  {r.totalAmount != null
                    ? format(r.totalAmount)
                    : (r.receiptCount ?? r.state ?? r.periodEnd ?? r.entityType)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {!rows.length && (
        <p className="text-sm text-slate-500">No recent {title.toLowerCase()} in this snapshot.</p>
      )}
    </>
  );
}

function CashScenario({ cash, receivables, payables }) {
  const [collection, setCollection] = useState(85),
    [outflow, setOutflow] = useState(100);
  if ([cash, receivables, payables].some((v) => v == null))
    return <p>Refresh the balance sheet and both aging reports to model cash.</p>;
  return (
    <div className="space-y-3 text-sm">
      <strong className="accounting-figure">
        {format(cash + (receivables * collection) / 100 - (payables * outflow) / 100)}
      </strong>
      <p>Scenario ending cash from the latest reported balances</p>
      <label className="block">
        Collect {collection}% of {format(receivables)}
        <input
          className="block w-full"
          type="range"
          value={collection}
          onChange={(e) => setCollection(+e.target.value)}
        />
      </label>
      <label className="block">
        Pay {outflow}% of {format(payables)}
        <input
          className="block w-full"
          type="range"
          value={outflow}
          onChange={(e) => setOutflow(+e.target.value)}
        />
      </label>
    </div>
  );
}
const destinations = {
  position: "reports",
  movement: "transactions",
  readiness: "monthClose",
  qualityMilestones: "reviewQueue",
  performance: "projects",
  attention: "reviewQueue",
  forecast: "reports",
  analytics: "transactions",
};
const uid = () => crypto.randomUUID();
function firstConfig(pins, tabs) {
  return {
    active: "overview",
    layouts: [
      {
        id: "overview",
        name: "Financial overview",
        period: "90",
        widgets: templateWidgets("Executive", pins, tabs),
      },
    ],
  };
}
function DashboardWidget({
  widget,
  children,
  editing,
  onEdit,
  onRemove,
  onResize,
  onMove,
  onDrag,
  onDrop,
  onOpen, onReport,
}) {
  const reduced = useReducedMotion(),
    ref = useRef(null),
    drag = useRef(null);
  const [dragSize, setDragSize] = useState(null);
  const [calendarHost, setCalendarHost] = useState(null);
  const size = dragSize || widget;
  function pointerSize(event) {
    const start = drag.current;
    if (!start) return;
    return {
      width: Math.min(4, Math.max(1, start.width + Math.round((event.clientX - start.x) / start.col))),
      height: Math.min(5, Math.max(1, start.height + Math.round((event.clientY - start.y) / 105))),
    };
  }
  return (
    <motion.section
      ref={ref}
      aria-label={widget.title}
      layout={!reduced}
      transition={{ type: "spring", stiffness: 340, damping: 26 }}
      onDragOver={(event) => {
        if (editing) event.preventDefault();
      }}
      onDrop={(event) => {
        event.preventDefault();
        onDrop();
      }}
      className="accounting-widget"
      style={{ "--widget-span": size.width, "--widget-height": size.height }}
    >
      <header>
        {editing && (
          <button
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData("text/plain", widget.id);
              onDrag();
            }}
            title="Drag to move"
            aria-label={"Move " + widget.title}
          >
            <GripVertical size={16} />
          </button>
        )}
        <h3>{widget.title}</h3>
        {editing && (
          <>
            <button aria-label={"Settings for " + widget.title} onClick={onEdit}>
              <Settings2 size={15} />
            </button>
            <button aria-label={"Remove " + widget.title} onClick={onRemove}>
              <X size={15} />
            </button>
          </>
        )}
        <span ref={setCalendarHost} className="empty:hidden"/>
        <button
          aria-label={"Resize " + widget.title}
          aria-pressed={widget.width > 1}
          onClick={() =>
            onResize({ width: widget.width === 4 ? 1 : widget.width + 1, height: widget.height })
          }
        >
          <Maximize2 size={14} />
        </button>
        <SiteSelect label={"Options for "+widget.title} triggerLabel="•••" value="" options={[
          {value:"open",label:"Open details"}, ...(onReport ? [{value:"report",label:"View report"}] : []), {value:"hide",label:"Hide widget"},
        ]} onChange={({target})=>({open:onOpen,report:onReport,hide:onRemove})[target.value]()}/>

      </header>
      <div className="accounting-widget-body"><WidgetCalendarHost.Provider value={calendarHost}>{children}</WidgetCalendarHost.Provider></div>
      {editing && (
        <div className="accounting-move">
          <button onClick={() => onMove(-1)}>Move earlier</button>
          <button onClick={() => onMove(1)}>Move later</button>
        </div>
      )}
      <span
        className="accounting-resize-grip"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const grid = ref.current.parentElement;
          const columns = getComputedStyle(grid).gridTemplateColumns.split(" ").length;
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            width: widget.width,
            height: widget.height,
            col: grid.clientWidth / columns,
          };
        }}
        onPointerMove={(e) => {
          const next = pointerSize(e);
          if (next) setDragSize(next);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setDragSize(null);
        }}
        onPointerUp={(e) => {
          const next = pointerSize(e);
          drag.current = null;
          setDragSize(null);
          if (next) onResize(next);
        }}
      />
    </motion.section>
  );
}
export default function AccountingCanvas({ userName, snapshot, pins, tabs, navigate, inspect, sync }) {
  const [saved, setSaved] = useState(null),
    [draft, setDraft] = useState(null),
    [revision, setRevision] = useState(0),
    [sharedRevision, setSharedRevision] = useState(0);
  const [canPublish, setCanPublish] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [ready, setReady] = useState(false);
  const [add, setAdd] = useState(false),
    [settings, setSettings] = useState(""),
    [template, setTemplate] = useState("Executive");
  const [catalog, setCatalog] = useState("trends"),
    [highlight, setHighlight] = useState("");
  const drag = useRef(null);

  const [reportId,setReportId] = useState(null);
  const initial = firstConfig(pins, tabs);
  const config = draft || saved || initial;
  const layout = config.layouts.find((l) => l.id === config.active) || config.layouts[0];
  async function reload(signal) {
    const response = await fetch("/api/dashboard/accounting/dashboards", { cache: "no-store", signal });
    if (!response.ok) throw Error("Unable to load saved dashboards.");
    const data = await response.json();
    if (signal?.aborted) return;
    setSaved(data.personal || data.shared || null);
    setRevision(data.revision || 0);
    setSharedRevision(data.sharedRevision || 0);
    setCanPublish(Boolean(data.canPublish));
    setReady(true);
    setDraft(null);
    setError("");
  }
  useEffect(() => {
    const c = new AbortController();
    reload(c.signal).catch((e) => {
      if (!c.signal.aborted) setError(e.message);
    });
    return () => c.abort();
  }, []);
  function changeLayout(patch) {
    setDraft({
      ...config,
      layouts: config.layouts.map((l) => (l.id === layout.id ? { ...l, ...patch } : l)),
    });
  }
  function changeWidget(id, patch) {
    changeLayout({ widgets: layout.widgets.map((w) => (w.id === id ? { ...w, ...patch } : w)) });
  }
  function move(id, to) {
    const list = [...layout.widgets],
      from = list.findIndex((w) => w.id === id);
    if (from < 0 || to < 0 || to >= list.length) return;
    list.splice(to, 0, list.splice(from, 1)[0]);
    changeLayout({ widgets: list });
  }
  async function persist(scope) {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/dashboard/accounting/dashboards", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...config, scope, revision: scope === "shared" ? sharedRevision : revision }),
      });
      const result = await r.json();
      if (!r.ok) throw Error(result.error || "Unable to save dashboard.");
      if (scope === "shared") setSharedRevision(result.revision);
      else setRevision(result.revision);
      setSaved(config);
      setDraft(null);
      setAdd(false);
      setHighlight(scope === "shared" ? "Published shared dashboards." : "Dashboard saved.");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const catalogEntries = [
    ...Object.entries(CHART_RECIPES).map(([key, w]) => [key, w.title]),
    ...Object.entries(SNAPSHOTS),
    ...tabs
      .filter((t) => ACCOUNTING_PIN_OPTIONS.includes(t.id) && t.id !== "overview")
      .map((t) => [t.id, t.label]),
  ];
  function addWidget() {
    const w =
      CHART_RECIPES[catalog] || snapshotWidget(catalog, catalogEntries.find(([k]) => k === catalog)[1]);
    const next = { ...w, id: uid() };
    changeLayout({ widgets: [...layout.widgets, next] });
    setAdd(false);
    setSettings(next.id);
  }
  function createDashboard() {
    const id = uid(),
      next = {
        id,
        name: template === "Blank" ? "Untitled dashboard" : template + " dashboard",
        period: "90",
        widgets: templateWidgets(template, pins, tabs),
      };
    setDraft({ ...config, active: id, layouts: [...config.layouts, next] });
  }
  const editWidget = layout.widgets.find((w) => w.id === settings);
  if (reportId) return <AccountingReport id={reportId} onClose={()=>setReportId(null)}/>;
  const reportFor = source => snapshot.reportSnapshots?.find(r=>r.reportName===({bankAccounts:"AccountList",profitLoss:"ProfitAndLoss",spending:"ProfitAndLoss",position:"BalanceSheet"}[source]));
  return (
    <div className="accounting-canvas">
      <div className="accounting-canvas-title">
        <h2>{userName && userName !== "You" ? "Welcome, "+userName.split(" ")[0]+"!" : "Welcome!"}</h2>

      </div>
      {error && (
        <p role="alert">
          {error}{" "}
          <button onClick={() => reload().catch((e) => setError(e.message))}>Reload saved layouts</button>
        </p>
      )}
      {highlight && !draft && <p role="status">{highlight}</p>}
      <section className="mb-6">
        <div className="flex flex-wrap justify-center gap-2">
          <button
            className="accounting-control"
            disabled={!ready || busy}
            onClick={() => {
              setDraft(config);
              setHighlight("");
            }}
          >
            <Pencil size={14} />
            Customize
          </button>
{[["Accounting","banking","Review bank transactions and reconcile accounts."],["Expenses & bills","expenses","Find expenses, vendor bills and bill payments."],["Sales & get paid","salesTransactions","Review sales transactions and customer payments."],["Sales tax","tax","View sales tax balances and filings."],["Reports","reports","Open financial reports and statements."]].map(([label,id,tip])=><AutomationTooltip key={id} label={tip}><button className="accounting-control" onClick={()=>navigate(id)}><span className="underline decoration-dotted underline-offset-4">{label}</span></button></AutomationTooltip>)}
          <InvoiceLauncher renderTrigger={openInvoice => <SiteSelect label="Create" triggerLabel="Create +" value="" options={[
            ...(snapshot.permissions?.canRunSync ? [{value:"invoice",label:"Create invoice"}] : []),
            {value:"receipts",label:"Review missing receipts"}, {value:"reports",label:"Review financial statements"},
          ]} onChange={({target})=>target.value==="invoice" ? openInvoice() : navigate(target.value)}/>}/>

        </div>
      </section>
      <h3 className="mb-3 text-xl font-semibold">Business at a glance</h3>
      <div className="accounting-toolbar">
        {(draft || config.layouts.length > 1) && <label>
          <SiteSelect
            aria-label="Dashboard layout"
            value={layout.id}
            onChange={(e) => {
              const next = { ...config, active: e.target.value };
              if (draft) setDraft(next);
              else setSaved(next);
            }}
          >
            {config.layouts.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </SiteSelect>
        </label>}
        {draft && <><label>
          <SiteSelect aria-label="Chart period" value={layout.period} onChange={(e) => changeLayout({ period: e.target.value })}>
            {Object.entries(PERIODS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </SiteSelect>
        </label>
        <label>
          <SiteSelect aria-label="Chart documents" value={layout.entity || ""} onChange={(e) => changeLayout({ entity: e.target.value })}>
            <option value="">All document types</option>
            {QBO_TRANSACTION_ENTITY_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </SiteSelect>
        </label>
        <label>
          <SiteSelect
            aria-label="Chart currency"
            value={layout.currency || "USD"}
            onChange={(e) => changeLayout({ currency: e.target.value })}
          >
            {["USD", "CAD", "EUR", "GBP", "AUD", "MXN"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </SiteSelect>
        </label></>}
      </div>
      {draft && (
        <fieldset disabled={busy} className="accounting-editor">
          <label>
            Dashboard name
            <input
              maxLength={70}
              value={layout.name}
              onChange={(e) => changeLayout({ name: e.target.value })}
            />
          </label>
          <label>
            Start from
            <SiteSelect aria-label="Start from" value={template} onChange={(e) => setTemplate(e.target.value)}>
              {["Executive", "Controller", "Receivables", "Payables", "Project manager", "Blank"].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </SiteSelect>
          </label>
          <button disabled={config.layouts.length >= 12} onClick={createDashboard}>
            New dashboard
          </button>
          {config.layouts.length > 1 && (
            <button
              onClick={() => {
                const layouts = config.layouts.filter((l) => l.id !== layout.id);
                setDraft({ layouts, active: layouts[0].id });
              }}
            >
              Remove dashboard
            </button>
          )}
          <button disabled={layout.widgets.length >= 40 || busy} onClick={() => setAdd(!add)}>
            <Plus size={14} />
            Add widget
          </button>
          <button
            onClick={() => {
              setDraft(null);
              setSettings("");
              setAdd(false);
              setError("");
            }}
          >
            Cancel
          </button>
          {canPublish && (
            <button disabled={!layout.name.trim()} onClick={() => persist("shared")}>
              Publish for team
            </button>
          )}
          <button
            className="accounting-primary"
            disabled={!ready || !layout.name.trim()}
            onClick={() => persist("personal")}
          >
            Save my dashboards
          </button>
          {add && (
            <div className="flex items-end gap-2">
              <label>
                Widget library
                <SiteSelect aria-label="Widget library" value={catalog} onChange={(e) => setCatalog(e.target.value)}>
                  {catalogEntries.map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </SiteSelect>
              </label>
              <button onClick={addWidget}>Insert widget</button>
            </div>
          )}
        </fieldset>
      )}
      {editWidget && (
        <AccountingWidgetSettings
          key={settings}
          widget={editWidget}
          onClose={() => setSettings("")}
          onSave={(updated) => {
            changeWidget(settings, updated);
            setSettings("");
          }}
        />
      )}
      <div className="accounting-widget-grid">
        {layout.widgets.map((w, index) => (
          <DashboardWidget
            key={w.id}
            widget={w}
            editing={Boolean(draft)}
            onEdit={() => setSettings(w.id)}
            onRemove={() => changeLayout({ widgets: layout.widgets.filter((other) => other.id !== w.id) })}
            onResize={(size) => changeWidget(w.id, size)}
            onMove={(delta) => move(w.id, index + delta)}
            onDrag={() => {
              drag.current = w.id;
            }}
            onDrop={() => {
              if (drag.current) move(drag.current, index);
              drag.current = null;
            }}
            onReport={reportFor(w.source) ? () => setReportId(reportFor(w.source).id) : null}
            onOpen={() => navigate(({salesFunnel:"salesTransactions",bankAccounts:"accounts",profitLoss:"reports",spending:"expenses"})[w.source] || destinations[w.source] || w.source)}
          >
            <WidgetContent
              config={w}
              snapshot={snapshot}
              navigate={navigate}
              inspect={inspect}
              layout={layout}
            />
          </DashboardWidget>
        ))}
      </div>

      {!layout.widgets.length && (
        <p className="py-8">
          This dashboard has no widgets. Use Customize dashboard to add your first chart.
        </p>
      )}
    </div>
  );
}
