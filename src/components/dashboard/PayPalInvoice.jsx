"use client";
import {useRef,useState} from "react";
import {Send,X} from "lucide-react";
import {invoiceRecipients} from "@/lib/paypal-recipients";
import {paymentScheduleAmounts} from "@/lib/payment-schedule";

const dollars = value => Number(value).toLocaleString("en-US",{style:"currency",currency:"USD"});
const signed = row => row.kind==="agreement" && row.metadata?.agreementSubmission?.status==="submitted";
function billingSource(customer,row) {
  if (row.metadata.estimate && !row.metadata.paypalInvoice) {
    return customer.entries.find(other=>signed(other) && String(other.metadata.sourceEstimateId)===row.id) || row;
  }
  if (signed(row)) {
    return customer.entries.find(other=>other.id===String(row.metadata.sourceEstimateId) && other.metadata?.paypalInvoice) || row;
  }
  return row;
}

export function PayPalInvoice({customer,entry,onUpdate}) {
  const source = billingSource(customer,entry);
  const invoice = source.metadata.paypalInvoice;
  const estimate = source.metadata.estimate ? source : source.metadata.estimateSnapshot;
  const data = estimate?.metadata;
  const dialog = useRef(null);
  const [value,setValue] = useState("");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState("");
  if (!(data?.total>0)) return null;
  const action = invoice?.status==="sent" || invoice?.sentAt ? "Resend PayPal invoice" : "Send PayPal invoice";
  const recipients = invoice?.recipients?.length ? invoice.recipients : [invoice?.email || customer.email].filter(Boolean);
  const open = ()=>{
    setError("");setNotice("");
    setValue(recipients.filter(email=>!email.endsWith(".invalid")).join("\n"));
    dialog.current.showModal();
  };
  async function send(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);setError("");
    try {
      const addresses = invoiceRecipients(value);
      const response = await fetch(`/api/dashboard/customers/${customer.id}/entries/${source.id}/invoice`,{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({recipients:addresses,requestId:crypto.randomUUID()}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || result.error || "Unable to send invoice.");
      const updated = {...source,metadata:{...source.metadata,paypalInvoice:result.invoice}};
      await onUpdate(source.metadata.estimate?{estimateEntry:updated}:{fileEntry:updated});
      if (result.invoice.status!=="sent") throw new Error(result.invoice.message || "Check invoice status.");
      setNotice("PayPal accepted delivery to "+addresses.join(", ")+".");
      dialog.current.close();
    } catch (e) {setError(e.message);}
    finally {setBusy(false);}
  }
  return <div className="my-2 whitespace-normal text-sm">
    <button type="button" onClick={open} className="inline-flex items-center gap-2 rounded-lg bg-[#003087] px-3 py-2 text-sm font-semibold text-white hover:bg-[#00205c]">
      <Send size={15}/>{action}
    </button>
    {invoice?.id && <p className="mt-1 text-xs text-slate-600">{invoice.id} · {invoice.status==="sent" ? "Sent to "+recipients.join(", ") : invoice.message || invoice.status}</p>}
    {notice && <p role="status" className="mt-1 text-emerald-700">{notice}</p>}
    <dialog ref={dialog} className="fixed m-auto w-[min(94vw,520px)] rounded-2xl bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/50" onCancel={e=>{if(busy)e.preventDefault();}}>
      <form onSubmit={send} className="space-y-4 p-6 text-left font-normal">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold">{action}</h3>
          <button type="button" aria-label="Close" disabled={busy} onClick={()=>dialog.current.close()}><X size={19}/></button>
        </div>
        <div className="rounded-xl bg-slate-50 p-3">
          <div className="flex justify-between gap-2 font-bold"><span>{estimate.title}</span><span>{dollars(data.total)}</span></div>
          <p className="text-xs text-slate-600">{customer.name} · {invoice?.id || (signed(source)?"Signed agreement":"Saved estimate")}</p>
          {paymentScheduleAmounts(data.total,data.paymentSchedule).map((row,i)=><div key={i} className="mt-2 flex justify-between gap-2"><span>{row.label}</span><span>{dollars(row.calculatedAmount)}</span></div>)}
        </div>
        <label className="block font-semibold">Recipient emails
          <textarea required rows={4} value={value} onChange={e=>setValue(e.target.value)} placeholder="client@company.com, billing@company.com" className="mt-1 block w-full rounded-lg border border-slate-300 p-3 font-normal"/>
        </label>
        <p className="text-xs leading-5 text-slate-600">Separate addresses with commas or new lines. The first is the billing contact. Up to 100 others receive visible CCs. This list replaces previous recipients on this invoice.</p>
        <p>{invoice?.id?"PayPal will use the same invoice and outstanding balance.":"This sends a real payment request immediately, even for a test estimate."}</p>
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <button type="submit" disabled={busy} className="w-full rounded-lg bg-[#003087] p-3 font-bold text-white disabled:opacity-50">{busy?"Sending…":action}</button>
      </form>
    </dialog>
  </div>;
}

export function CustomerPayPalInvoices({customer,onUpdate}) {
  const rows = customer.entries.filter(row=>row.status!=="Archived" && !row.metadata?.archived && (signed(row)||row.metadata?.estimate));
  const sources = [...new Map(rows.map(row=>billingSource(customer,row)).map(row=>[row.id,row])).values()];
  return <section className="mb-5 rounded-2xl border bg-white p-5">
    <h2 className="text-lg font-bold">PayPal invoices</h2>
    {!sources.length && <p className="text-sm">Save a customer estimate to send a PayPal invoice.</p>}
    {sources.map(row=><div key={row.id} className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t pt-2">
      <span className="font-semibold">{row.title} · {dollars((row.metadata.estimateSnapshot?.metadata || row.metadata).total)}</span>
      <PayPalInvoice customer={customer} entry={row} onUpdate={onUpdate}/>
    </div>)}
  </section>;
}
