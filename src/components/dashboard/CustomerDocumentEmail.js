"use client";
import { useEffect, useState } from "react";
import { Loader2, Paperclip, X } from "lucide-react";

export function CustomerDocumentEmail({ customer, documents, channel = "email", onClose }) {
  const [entryId, setEntryId] = useState(String(documents[0]?.id || ""));
  const [to, setTo] = useState((channel === "sms" ? customer.phone : customer.email) || "");
  const [subject, setSubject] = useState(`${documents[0]?.title || documents[0]?.name || "Document"} · ${customer.jobName || customer.name}`);
  const [message, setMessage] = useState(channel === "sms" ? "REBUILDIT: Please review your PDF." : `Hi ${customer.name || "there"},\n\nPlease find the attached document for your review.\n\nThank you,\nREBUILDIT`);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [sent, setSent] = useState(false);
  const [inboxes, setInboxes] = useState([]), [inboxId, setInboxId] = useState("");
  useEffect(()=>{ if(channel!=="sms")return;let cancelled=false;fetch(`/api/dashboard/customers/${encodeURIComponent(customer.id)}/files/${encodeURIComponent(documents[0].id)}/delivery`,{cache:"no-store"}).then(async response=>{const data=await response.json();if(!response.ok)throw Error(data.error);return data;}).then(data=>{if(!cancelled){setInboxes(data.inboxes || []);setInboxId(data.inboxes?.[0]?.id || "");}}).catch(error=>{if(!cancelled)setError(error.message);});return ()=>{cancelled=true;};},[channel,customer.id,documents]);
  const entry = documents.find(item => String(item.id) === entryId);
  async function send(event) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const response = await fetch(`/api/dashboard/customers/${encodeURIComponent(customer.id)}/files/${encodeURIComponent(entryId)}/delivery`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel, to, subject, message, ...(channel === "sms" ? {inboxId} : {}), baseVersionId: entry?.metadata?.pdfCurrentVersionId || "original" }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to send document.");
      setSent(true);
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }
  const field = "mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm";
  return <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-labelledby="document-email-title"><form onSubmit={send} className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"><div className="flex items-center justify-between"><h2 id="document-email-title" className="text-xl font-semibold">{channel === "sms" ? "Text document" : "Email document"}</h2><button type="button" disabled={busy} onClick={onClose} aria-label="Close email" className="rounded-lg p-2 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>{sent ? <><p role="status" className="mt-5 text-emerald-700">{channel === "sms" ? "Text sent with a secure PDF link." : "Email sent with the attached PDF."}</p><button type="button" onClick={onClose} className="mt-5 rounded-lg border px-4 py-2">Done</button></> : <><fieldset disabled={busy} className="mt-5 space-y-4"><label className="block text-sm font-medium">To<input type={channel === "sms" ? "tel" : "email"} required value={to} onChange={e=>setTo(e.target.value)} className={field}/></label>{channel === "email" && <label className="block text-sm font-medium">Subject<input required maxLength={200} value={subject} onChange={e=>setSubject(e.target.value)} className={field}/></label>}{channel === "sms" && <label className="block text-sm font-medium">From<select required value={inboxId} onChange={e=>setInboxId(e.target.value)} className={field}><option value="">Choose your texting number</option>{inboxes.map(inbox=><option key={inbox.id} value={inbox.id}>{inbox.name} · {inbox.phoneNumber}</option>)}</select>{!inboxes.length?<span className="mt-2 block text-sm text-slate-500">No assigned texting number is available.</span>:null}</label>}<label className="block text-sm font-medium">Message<textarea required maxLength={channel === "sms" ? 40 : 20000} rows={channel === "sms" ? 3 : 6} value={message} onChange={e=>setMessage(e.target.value)} className={field}/></label><label className="block text-sm font-medium"><span className="flex items-center gap-2"><Paperclip className="h-4 w-4"/>{channel === "sms" ? "PDF link (expires in 7 days)" : "Attached PDF"}</span><select value={entryId} onChange={e=>setEntryId(e.target.value)} className={field} required>{documents.map(item=><option key={item.id} value={item.id}>{item.title || item.name}</option>)}</select></label><a className="inline-block text-sm underline" href={`/api/dashboard/customers/${encodeURIComponent(customer.id)}/files/${encodeURIComponent(entryId)}?download=1`}>Download attached PDF</a></fieldset>{error?<p role="alert" className="mt-4 text-sm text-rose-700">{error}</p>:null}<div className="mt-5 flex justify-end gap-2"><button type="button" disabled={busy} onClick={onClose} className="rounded-lg border px-4 py-2">Cancel</button><button disabled={busy || !entry || channel === "sms" && !inboxId} className="inline-flex items-center gap-2 rounded-lg border border-[#D1B064] bg-[#D1B064] px-4 py-2 font-semibold disabled:opacity-40">{busy?<Loader2 className="h-4 w-4 animate-spin"/>:null}{busy?"Sending…":channel === "sms"?"Send text":"Send email"}</button></div></>}</form></div>;
}

export function customerEmailDocuments(customer, section) {
  const kind = ({ Documents: "job_document", Presentations: "presentation", Proposal: "proposal", Agreement: "agreement", Inspection: "inspection", Signatures: "signatures", COC: "coc" })[section];
  if (!kind) return null;
  return (customer.entries || []).filter(entry=>entry.type === "file" && entry.status !== "Archived" && entry.metadata?.archived !== true && (entry.mimeType === "application/pdf" || /\.pdf$/i.test(entry.name || "")) && !["estimate_attachment", "estimate_line_attachment"].includes(entry.metadata?.source) && (entry.kind === kind || entry.metadata?.customerSection === section.toLowerCase() || section === "Signatures" && Number(entry.metadata?.signatureCount)>0)).sort((a,b)=>String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || "")));
}
