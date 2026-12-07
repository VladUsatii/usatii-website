"use client";

import { useEffect, useState } from "react";

import { easternDay, isUnpaidPaypalInvoice, nearbyPaypalPeriods, overlapsRange, paypalPeriod } from "@/lib/time/paypal-periods";
import { TimecardDateRange } from "./TimecardDateRange";

const statuses = {
  CREATING: "Preparing", DRAFT: "Preparing", SENT: "Unpaid", UNPAID: "Unpaid",
  VIEWED: "Unpaid", PAID: "Paid", PAYMENT_PENDING: "Payment pending",
  PARTIALLY_PAID: "Partially paid", CANCELLED: "Canceled", REFUNDED: "Refunded", MARKED_AS_PAID: "Marked paid outside PayPal",
};
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function useTimecardPaypalInvoices(staffUserId, revision = 0) {
  const [data, setData] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    const query = staffUserId == null ? "" : `?staffUserId=${encodeURIComponent(staffUserId)}`;
    const load = () => fetch(`/api/dashboard/time/paypal/${query}`, { cache: "no-store", signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(result => { if (result && !controller.signal.aborted) setData(result); })
      .catch(() => {});
    load();
    window.addEventListener("focus", load);
    return () => {
      controller.abort();
      window.removeEventListener("focus", load);
    };
  }, [staffUserId, revision]);
  return data;
}

export default function TimecardPaypalInvoices({ staffUserId, children }) {
  const [revision, setRevision] = useState(0);
  const data = useTimecardPaypalInvoices(staffUserId, revision);
  const [start, setStart] = useState(() => nearbyPaypalPeriods()[0].startDay);
  const [end, setEnd] = useState(() => nearbyPaypalPeriods()[0].endDay);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const payday = paypalPeriod(start, end).payday;
  async function submitInvoice(cancelInvoice) {
    if (cancelInvoice && !window.confirm(`Cancel the entire unpaid PayPal invoice for ${cancelInvoice.startDay} through ${cancelInvoice.endDay} (${money.format(cancelInvoice.amount)})? Its checkout link will close. You can then create an invoice for your selected dates.`)) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/dashboard/time/paypal/", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ staffUserId: String(staffUserId), startDay: start, endDay: end, cancelInvoice: cancelInvoice?.number }),
      });
      const result = await response.json();
      if (response.ok && result.checkoutUrl) setChoice(start);
      setMessage(response.ok
        ? (cancelInvoice ? "Unpaid invoice canceled. You can now create your custom invoice." : "Invoice ready to pay.")
        : result.error || "Could not update the invoice.");
      setRevision(value => value + 1);
    } catch { setMessage("Could not confirm the invoice. Refresh to check its status."); }
    finally { setBusy(false); }
  }
  const [choice, setChoice] = useState("");
  if (!data?.eligible) return children ?? null;
  const blockedRanges = [...data.invoices.filter(invoice => !isUnpaidPaypalInvoice(invoice.status) && !["CANCELLED","REFUNDED"].includes(invoice.status)), ...(data.externalCoverage || [])];
  const covered = overlapsRange(blockedRanges, start, end);
  const unpaidOverlaps = data.invoices.filter(invoice => isUnpaidPaypalInvoice(invoice.status) && overlapsRange([invoice], start, end));
  const open = data.invoices.filter(invoice => invoice.checkoutUrl);
  const selected = open.find(invoice => invoice.startDay === choice) || open[0];
  const content = <div className="space-y-2 px-4 pb-3">
    {!data.connected ? <p>PayPal Business setup is pending.</p> : null}
    {data.connected && !data.invoices.length ? <p>No invoices yet.</p> : null}
    {data.canPay && data.connected ? <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <TimecardDateRange invoice fromDay={start} throughDay={end} setFromDay={setStart} setThroughDay={setEnd} blockedRanges={blockedRanges}/>
        <span>Payday {payday}</span>
        <button className="rounded border px-3 py-2 disabled:text-slate-400" disabled={busy || covered || unpaidOverlaps.length > 0 || end > easternDay(new Date())}
          onClick={() => submitInvoice()}>{busy ? "Processing…" : "Create invoice"}</button>
      </div>
      {covered ? <p className="text-slate-500">Selected dates already have an invoice or recorded payout.</p> : null}
      {unpaidOverlaps.map(invoice => <div key={invoice.number} className="flex flex-wrap items-center gap-2">
        <span>Unpaid invoice for {invoice.startDay} through {invoice.endDay} · {money.format(invoice.amount)}</span>
        <button disabled={busy} className="rounded border px-3 py-2" onClick={() => submitInvoice(invoice)}>Cancel unpaid invoice</button>
      </div>)}
      {message ? <p role="status">{message}</p> : null}
    </div> : null}
    {data.canPay && selected ? <div className="flex flex-wrap items-center gap-3">
      <select aria-label="Invoice to pay" className="rounded border border-slate-300 bg-white px-2 py-1"
        value={selected.startDay} onChange={event => setChoice(event.target.value)}>
        {open.map(invoice => <option key={invoice.startDay} value={invoice.startDay}>
          {invoice.startDay} to {invoice.endDay} · {money.format(invoice.amount)}
        </option>)}
      </select>
      <a className="inline-flex items-center rounded-md bg-slate-900 px-3 py-2 font-medium text-white hover:bg-slate-700" href={selected.checkoutUrl} target="_blank" rel="noopener noreferrer">Pay in PayPal</a>
    </div> : null}
    <ul className="space-y-1">
      {data.invoices.map(invoice => <li key={invoice.number} className={["PAID","MARKED_AS_PAID"].includes(invoice.status) ? "text-slate-500" : ""}>
        {invoice.startDay} to {invoice.endDay} · {money.format(invoice.amount)} · {statuses[invoice.status] || invoice.status} · Payday {invoice.payday}
      </li>)}
    </ul>
  </div>;
  return <section className="border-b border-slate-200 text-sm">
    <h3 className="px-4 py-3 font-semibold">PayPal invoices</h3>
    {content}
    {data.connected && children ? <details className="px-4 pb-3">
      <summary className="cursor-pointer">Bank payout history</summary>
      {children}
    </details> : children}
  </section>;
}
