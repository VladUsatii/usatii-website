"use client";
import {TimecardDateRange} from "./TimecardDateRange";
import {easternDay} from "@/lib/time/paypal-periods";
import {createPortal} from "react-dom";
import { createContext, useContext, useEffect, useState } from "react";

export const WidgetCalendarHost = createContext(undefined);
function WidgetCalendar(props) {
  const host = useContext(WidgetCalendarHost);
  const calendar = <TimecardDateRange {...props}/>;
  return host === undefined ? calendar : host && createPortal(calendar,host);
}

function useBookData(url, revision) {
  const [state, setState] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    setState(null);
    if (url) fetch(url, { signal: controller.signal, cache: "no-store" })
      .then(async response => { if (!response.ok) throw Error(); return response.json(); })
      .then(data => { if (!controller.signal.aborted) setState(data); })
      .catch(() => { if (!controller.signal.aborted) setState({ error: true }); });
    return () => controller.abort();
  }, [url, revision]);
  return state;
}
const amount = (n, currency) => n == null || n === "" || !Number.isFinite(Number(n)) ? "—" :
  new Intl.NumberFormat("en-US",{style:"currency",currency:currency || "USD"}).format(Number(n));

export function BankAccounts({revision,navigate}) {
  const banks = useBookData("/api/dashboard/accounting/accounts?accountType=Bank&limit=100",revision);
  const cards = useBookData("/api/dashboard/accounting/accounts?accountType=Credit%20Card&limit=100",revision);
  if (!banks || !cards) return <p>Loading accounts…</p>;
  if (banks.error || cards.error) return <p>Account balances unavailable.</p>;
  return <ul>{[...(banks.items || []),...(cards.items || [])].map(account => <li key={account.qboId}>
    <button className="accounting-chart-record" onClick={() => navigate("accounts")}>
      <strong>{account.displayName}</strong><span>In QuickBooks {amount(account.balance,account.currency)}</span>
    </button></li>)}</ul>;
}

function ReportRows({rows,depth=0}) {
  return (rows || []).map((row,i) => <ReportRow key={i} row={row} depth={depth}/>);
}
function ReportRow({row,depth}) {
  const cells = (values,bold) => values && <tr className={bold ? "font-semibold" : ""}>{values.map((col,i) =>
    <td key={i} style={i === 0 ? {paddingLeft:depth*14+6} : undefined} className={i ? "p-1 text-right" : "p-1"}>{col.value}</td>)}</tr>;
  return <>{cells(row.Header?.ColData,true)}{cells(row.ColData,false)}<ReportRows rows={row.Rows?.Row} depth={depth+1}/>{cells(row.Summary?.ColData,true)}</>;
}
export function AccountingReport({id,onClose}) {
  const data=useBookData("/api/dashboard/accounting/reports?id="+encodeURIComponent(id));
  const p=data?.payload;
  return <section className="accounting-report-sheet bg-white p-5">
    <div className="mb-4 flex justify-between print:hidden"><button onClick={onClose}>← Back</button><button onClick={()=>window.print()}>Print report</button></div>
    {!p ? <p>{data?.error ? "Report unavailable." : "Loading report…"}</p> : <>
      <h2 className="text-center text-2xl font-semibold">{(p.Header?.ReportName || data.name).replace(/([a-z])([A-Z])/g,"$1 $2")}</h2>
      <p className="mb-4 text-center">{[p.Header?.StartPeriod,p.Header?.EndPeriod].filter(Boolean).join(" – ")} · {p.Header?.ReportBasis} · {p.Header?.Currency}</p>
      <table className="w-full"><thead><tr>{p.Columns?.Column?.map((c,i)=><th key={i} className={i ? "text-right" : "text-left"}>{c.ColTitle}</th>)}</tr></thead><tbody><ReportRows rows={p.Rows?.Row}/></tbody></table>
    </>}
  </section>;
}

export function ProfitWidget({report:latest,expenses}) {
  const history=useBookData(latest ? "/api/dashboard/accounting/reports?history=ProfitAndLoss" : null,latest?.id);
  const [selected,setSelected]=useState("");
  const periods=[...new Map((history?.reportSnapshots || []).slice().reverse().map(r=>[[r.startDate,r.endDate,r.accountingMethod,r.currency].join("|"),r])).values()].reverse();
  const report=periods.find(r=>r.id===selected) || latest;
  const data=useBookData(report ? "/api/dashboard/accounting/reports?id="+encodeURIComponent(report.id) : null);
  if (!report || data?.error) return <p>Profit and loss report unavailable.</p>;
  if (!data) return <p>Loading report…</p>;
  const sections=data.payload?.Rows?.Row || [];
  const find=group => sections.find(s=>s.group===group);
  const value=row => (row?.Summary?.ColData || row?.ColData)?.at(-1)?.value;
  const currency=data.payload?.Header?.Currency;
  const rows=expenses ? (find("Expenses")?.Rows?.Row || []).map(row=>[(row.Header?.ColData || row.ColData)?.[0]?.value,value(row)]) :
    [["Income",value(find("Income"))],["Expenses",value(find("Expenses"))]];
  const max=Math.max(1,...rows.map(([,v])=>Math.abs(Number(v)||0)));
  return <>{periods.length>1 ? <WidgetCalendar accounting iconLabel={expenses?"Choose expense report period":"Choose profit and loss period"} fromDay={report.startDate} throughDay={report.endDate}
    savedPeriods={periods.map(r=>({id:r.id,startDay:r.startDate,endDay:r.endDate,label:`${r.startDate} – ${r.endDate} · ${r.accountingMethod}`,selected:r.id===report.id}))} onSelectPeriod={setSelected}/> : <p className="text-xs text-slate-600">{report.startDate} – {report.endDate}</p>}
    <strong className="accounting-figure">{amount(value(find(expenses ? "Expenses" : "NetIncome")),currency)}</strong>
    <p>{expenses ? "Total expenses" : "Net profit"}</p>
    {rows.map(([label,v],i)=><div key={i} className="my-3"><div className="flex justify-between gap-4"><span>{label}</span><strong>{amount(v,currency)}</strong></div>
      <div className="h-2 rounded bg-slate-100"><div className="h-full rounded bg-emerald-600" style={{width:Math.abs(Number(v)||0)/max*100+"%"}}/></div></div>)}</>;
}

const transactionColumns = [
  ["txnDate","Date"],["entityType","Type"],["docNumber","Reference number"],["contact","Contact"],
  ["dueDate","Due date"],["openBalance","Balance"],["totalAmount","Total amount"],["memo","Memo"],
  ["lastUpdatedTime","Last modified"],["paidStatus","Status"],
];
export function AdvancedRegister({rows,inspect}) {
  const [visible,setVisible]=useState(transactionColumns.map(([key])=>key));
  const columns=transactionColumns.filter(([key])=>visible.includes(key));
  function display(row,key) {
    if (key==="contact") return row.customerName || row.vendorName;
    if (key==="memo") return row.memo || row.privateNote;
    if (key==="totalAmount" || key==="openBalance") return amount(row[key],row.currency);
    if (key==="lastUpdatedTime" && row[key]) return new Date(row[key]).toLocaleString();
    return row[key];
  }
  return <section><details className="mb-2 print:hidden"><summary className="cursor-pointer">Customize columns</summary>
    <div className="flex flex-wrap gap-3 py-2">{transactionColumns.map(([key,label])=><label key={key}><input type="checkbox" checked={visible.includes(key)} disabled={visible.length===1 && visible[0]===key} onChange={()=>setVisible(v=>v.includes(key)?v.filter(k=>k!==key):[...v,key])}/> {label}</label>)}</div></details>
    <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{columns.map(([key,label])=><th className="border-b p-2" key={key}>{label}</th>)}</tr></thead>
    <tbody>{rows.map(row=><tr key={row.id} tabIndex={0} onClick={()=>inspect(row.id)} onKeyDown={e=>{if(e.key==="Enter")inspect(row.id);}} className="cursor-pointer border-b hover:bg-slate-50">{columns.map(([key])=><td className="p-2" key={key}>{display(row,key) ?? "—"}</td>)}</tr>)}</tbody></table></div>
  </section>;
}

export function SalesFunnel({revision,navigate}) {
  const [from,setFrom]=useState(()=>easternDay(new Date(Date.now()-29*86400000)));
  const [through,setThrough]=useState(()=>easternDay(new Date()));
  const result=useBookData("/api/dashboard/accounting/sales?funnel=1&"+new URLSearchParams({from,through}),revision);
  return <><WidgetCalendar accounting iconLabel="Choose sales period" fromDay={from} throughDay={through} setFromDay={setFrom} setThroughDay={setThrough}/>
    {!result ? <p>Loading sales…</p> : result.error ? <p>Sales unavailable.</p> : !result.items?.length ? <p>No posted sales or deposits in this period.</p> : result.items.map((row,i)=><div key={i} className="mt-3 divide-y">
      {[[ "Not paid",row.unpaid,row.overdue+" overdue invoices","invoices"],["Paid",row.received,row.received_count+" payments and sales receipts","payments"],["Deposited",row.deposits,row.deposit_count+" posted deposits","banking"]].map(([label,value,detail,target])=><button className="accounting-chart-record" key={label} onClick={()=>navigate(target)}><span>{label}<small className="block">{detail}</small></span><strong>{row.currency ? amount(value || 0,row.currency) : String(value || 0)}</strong></button>)}
    </div>)}</>;
}
