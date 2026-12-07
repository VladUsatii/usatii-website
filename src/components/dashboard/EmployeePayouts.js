"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import TimeSourceBadge from "./TimeSourceBadge";
import layout from "./TimecardLayout.module.css";

const button = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 disabled:opacity-50";
const statusLabels = { pending: "Processing", posted: "Sent to bank", settled: "Already paid", returned: "Returned", failed: "Failed", cancelled: "Cancelled", submitting: "Submitting", review: "Needs review" };
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

async function request(url, body) {
  const response = await fetch(url, body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : { cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Unable to load payout information.");
  return data;
}

export default function EmployeePayouts({ staffUserId, rangeSuffix }) {
  const endpoint = "/api/dashboard/time/payouts";
  const params = new URLSearchParams(rangeSuffix);
  params.set("staffUserId", staffUserId);
  const url = `${endpoint}?${params}`;
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let active = true;
    request(url).then(value => { if (active) setData(value); })
      .catch(failure => { if (active) setError(failure.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [url]);

  async function refresh() {
    setDraft(null);
    setLoading(true);
    setError("");
    try { setData(await request(url)); }
    catch (failure) { setData(null); setError(failure.message); }
    finally { setLoading(false); }
  }

  async function send(event) {
    event.preventDefault();
    const amount = Number(draft.amount);
    if (!(amount >= 0.01 && amount <= 999999.99)) return;
    const formatted = amount.toFixed(2);
    if (!window.confirm(`${data.sandbox ? "Test payout: " : ""}Send ${money.format(amount)} to ${data.employeeName}’s bank ending in ${data.last4} for this shift?`)) return;
    setSending(true);
    let failureMessage = "";
    try {
      await request(endpoint, {
        staffUserId, from: params.get("from"), to: params.get("to"),
        shiftId: draft.shiftId, startedAt: draft.startedAt, endedAt: draft.endedAt, workedHours: draft.workedHours, amount: formatted, last4: data.last4, method: "plaid_ach",
      });
    } catch (failure) { failureMessage = failure.message; }
    finally {
      setDraft(null);
      await refresh();
      if (failureMessage) setError(failureMessage);
      setSending(false);
    }
  }

  return <section aria-label="Pay Out" className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-slate-600">{data?.sandbox ? "Test mode · " : ""}{data?.last4 ? `Plaid ACH · Bank ending in ${data.last4}` : data ? (data.available ? "No bank linked. Ask this employee to open Timecard → My timecard and select Link my bank." : "Plaid payouts are not configured.") : null}</p>
      <button className={button} disabled={loading || sending} onClick={refresh}>Refresh payout status</button>
    </div>
    {error ? <p role="alert" className="text-sm text-rose-700">{error}</p> : null}
    {loading ? <p role="status" className="text-sm text-slate-600">Checking payout status…</p> : null}
    {data ? <div className={layout.tableWrap}><table className={layout.table}>
      <thead><tr><th>Clock in</th><th>Clock out</th><th>Worked</th><th>Payout amount</th><th>Payout</th></tr></thead>
      <tbody>{data.shifts.map(shift => {
        const paid = shift.payout?.status === "settled";
        return <tr key={shift.id} title={paid ? "Already paid" : undefined} className={paid ? "text-slate-400" : undefined}>
          <td><span className="inline-flex items-center gap-2"><TimeSourceBadge/>{paid ? <Check size={16} className="text-green-600" aria-hidden="true"/> : null}{new Date(shift.startedAt).toLocaleString()}</span></td>
          <td>{new Date(shift.endedAt).toLocaleString()}</td><td>{shift.workedHours.toFixed(2)} h</td>
          <td>{shift.payout ? money.format(Number(shift.payout.amount)) : "—"}</td>
          <td>{shift.payout ? statusLabels[shift.payout.status] || "Needs review" : draft?.shiftId === shift.id ?
            <form className="flex flex-wrap items-end gap-2" onSubmit={send}>
              <label className="text-sm">Approved net pay ($)<input required type="number" min="0.01" max="999999.99" step="0.01" value={draft.amount} disabled={sending || loading} onChange={event => setDraft({ ...draft, amount: event.target.value })} className="block w-32 rounded border border-slate-300 px-2 py-1"/></label>
              <button className={button} disabled={sending || loading}>Send via Plaid</button>
              <button type="button" className={button} disabled={sending} onClick={() => setDraft(null)}>Cancel</button>
            </form> : <button className={button} disabled={!data.last4 || sending || loading} onClick={() => setDraft({ ...shift, shiftId: shift.id, amount: "" })}>Pay out</button>}</td>
        </tr>;
      })}{!data.shifts.length ? <tr><td colSpan={5}>No completed shifts in this period.</td></tr> : null}</tbody>
    </table></div> : null}
  </section>;
}
