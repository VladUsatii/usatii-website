"use client";
import { RelationshipPopover } from "@/components/dashboard/relationships/RelationshipPopover";
import SiteSelect from "@/components/ui/Selector";


import { useMemo, useState } from "react";
import { QuoteStatusUpdater } from "@/components/dashboard/QuoteStatusUpdater";

const STATUS_LABELS = { new: "New", contact_attempted: "Contact Attempted", contacted: "Contacted", solicitor: "Solicitor", out_of_scope: "Out of Scope", spam_scam: "Spam/Scam", in_review: "In Review", qualified: "Qualified", appointment_scheduled: "Appointment Scheduled", estimate_sent: "Estimate Sent", won: "Won", lost: "Lost", declined: "Declined", closed: "Closed", converted: "Converted", archived: "Archived" };
const APP_LEAD_STATUSES = ["new", "contacted", "solicitor", "out_of_scope", "spam_scam", "archived"];

function formatDate(value) {
  if (!value) return "-";
  return new Date(value).toLocaleString();
}

function normalizeKeyText(value) {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function normalizePhoneKey(value) {
  return String(value || "").replace(/\D+/g, "");
}

export function AccountsFormsTable({ forms = [], appLeads = [], capabilities = {}, onAppLeadChanged = null }) {
  const [showDeclinedQuotes, setShowDeclinedQuotes] = useState(false);
  const [showLikelySpam, setShowLikelySpam] = useState(false);
  const [statusFilter, setStatusFilter] = useState("");
  const [sortBy, setSortBy] = useState("newest");
  const [deletedQuoteIds, setDeletedQuoteIds] = useState(() => new Set());
  const [busyAppLeadId, setBusyAppLeadId] = useState("");
  const [appLeadError, setAppLeadError] = useState("");

  const quoteForms = useMemo(() => {
    const seen = new Set();
    const deduped = [];

    const combined = [
      ...forms,
      ...appLeads.map((lead) => ({
        id: `app-lead-${lead.id}`,
        kind: "app_lead",
        summary: lead.jobName || lead.name,
        pagePath: "REBUILDIT App",
        status: lead.status,
        timestamp: lead.createdAt,
        detail: { name: lead.name, email: lead.email, phone: lead.phone, customerType: lead.jobTypes?.join(", ") || lead.jobType, message: lead.details || lead.description },
        appLead: lead,
      })),
    ];

    for (const row of combined) {
      if (!['quote_request', 'app_lead'].includes(row?.kind) || deletedQuoteIds.has(String(row?.quoteRequest?.id || ""))) continue;

      const normalizedEmail = normalizeKeyText(row?.detail?.email);
      const normalizedPhone = normalizePhoneKey(row?.detail?.phone);
      const normalizedAddress = normalizeKeyText(row?.quoteRequest?.address);
      const normalizedCustomerType = normalizeKeyText(row?.detail?.customerType);
      const normalizedMessage = normalizeKeyText(row?.detail?.message);
      const hasDetailDedupSignal = Boolean(
        normalizedMessage && (normalizedEmail || normalizedPhone || normalizedAddress),
      );

      const quoteId = String(row?.quoteRequest?.id || "").trim();
      const rowId = String(row?.id || "").trim();
      const detailKey = [
        normalizedEmail,
        normalizedPhone,
        normalizedAddress,
        normalizedCustomerType,
        normalizedMessage,
      ].join("|");
      const fallbackKey = [
        normalizedEmail,
        normalizedPhone,
        normalizeKeyText(row?.summary),
        normalizeKeyText(row?.pagePath),
      ].join("|");
      const key = quoteId ? `quote:${quoteId}` : rowId ? `row:${rowId}` : `fallback:${fallbackKey}`;
      const dedupeKey = hasDetailDedupSignal ? `detail:${detailKey}` : key;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      deduped.push(row);
    }

    return deduped;
  }, [appLeads, deletedQuoteIds, forms]);

  async function updateAppLead(leadId, action, status = "") {
    if (!capabilities.canWriteLeads) return;
    setBusyAppLeadId(String(leadId));
    setAppLeadError("");
    try {
      const endpoint = action === "convert" ? `/api/dashboard/app-leads/${leadId}/convert` : `/api/dashboard/app-leads/${leadId}`;
      const response = await fetch(endpoint, {
        method: action === "convert" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        ...(action === "convert" ? {} : { body: JSON.stringify({ status }) }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(String(data?.error || "Unable to update app lead."));
      await onAppLeadChanged?.();
    } catch (error) {
      setAppLeadError(String(error?.message || "Unable to update app lead."));
    } finally {
      setBusyAppLeadId("");
    }
  }

  const declinedQuoteCount = useMemo(
    () =>
      quoteForms.filter(
        (row) => row?.kind === "quote_request" && String(row?.status || "").toLowerCase() === "declined",
      ).length,
    [quoteForms],
  );

  const likelySpamCount = useMemo(
    () => quoteForms.filter((row) => row?.likelySpam === true).length,
    [quoteForms],
  );

  const statusOptions = useMemo(() => [...new Set(quoteForms.map((row) => String(row.status || "").toLowerCase()).filter(Boolean))].sort((a, b) => (STATUS_LABELS[a] || a).localeCompare(STATUS_LABELS[b] || b)), [quoteForms]);

  const visibleForms = useMemo(() => {
    return quoteForms.filter(
      (row) => (showLikelySpam || statusFilter === "spam_scam" || row?.likelySpam !== true)
        && (showDeclinedQuotes || statusFilter === "declined" || !(row?.kind === "quote_request" && String(row?.status || "").toLowerCase() === "declined"))
        && (!statusFilter || String(row?.status || "").toLowerCase() === statusFilter),
    ).sort((a, b) => {
      if (sortBy === "status") return (STATUS_LABELS[a.status] || a.status || "").localeCompare(STATUS_LABELS[b.status] || b.status || "") || new Date(b.timestamp || 0) - new Date(a.timestamp || 0);
      return (new Date(a.timestamp || 0) - new Date(b.timestamp || 0)) * (sortBy === "oldest" ? 1 : -1);
    });
  }, [quoteForms, showDeclinedQuotes, showLikelySpam, sortBy, statusFilter]);

  const allHiddenByDeclineFilter = !showDeclinedQuotes && quoteForms.length > 0 && visibleForms.length === 0;
  const allHiddenBySpamFilter = !showLikelySpam && likelySpamCount > 0 && visibleForms.length === 0;
  const emptyColSpan = 5;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
      <label className="inline-flex items-center gap-2 text-xs text-slate-600">
        <input
          type="checkbox"
          checked={showDeclinedQuotes}
          onChange={(event) => setShowDeclinedQuotes(event.target.checked)}
          className="h-4 w-4 rounded-none border border-slate-300 bg-transparent accent-[#D1B064]"
        />
        <span>
          Show declined quote requests{declinedQuoteCount > 0 ? ` (${declinedQuoteCount})` : ""}
        </span>
      </label>
      <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
        <input
          type="checkbox"
          checked={showLikelySpam}
          onChange={(event) => setShowLikelySpam(event.target.checked)}
          className="h-4 w-4 rounded-none border border-slate-300 bg-transparent accent-[#D1B064]"
        />
        <span>Likely Spam{likelySpamCount > 0 ? ` (${likelySpamCount})` : ""}</span>
      </label>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700">
        <label className="flex items-center gap-2">Status
          <SiteSelect aria-label="Filter leads by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="h-9 border border-slate-300 bg-white px-2 text-xs text-slate-900">
            <option value="">All statuses</option>
            {statusOptions.map((status) => <option key={status} value={status}>{STATUS_LABELS[status] || status}</option>)}
          </SiteSelect>
        </label>
        <label className="flex items-center gap-2">Sort
          <SiteSelect aria-label="Sort leads" value={sortBy} onChange={(event) => setSortBy(event.target.value)} className="h-9 border border-slate-300 bg-white px-2 text-xs text-slate-900">
            <option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="status">Status A–Z</option>
          </SiteSelect>
        </label>
        <span className="text-slate-500">{visibleForms.length} of {quoteForms.length} leads</span>
      </div>
      {appLeadError ? <p className="text-xs text-rose-700">{appLeadError}</p> : null}

      <div className="overflow-x-auto border border-slate-300 bg-white">
        <table className="min-w-full border-separate border-spacing-0 text-left text-[13px]">
          <thead className="bg-slate-50">
            <tr className="[&>th:last-child]:border-r-0">
              <th className="w-[18%] min-w-[180px] border-b border-r border-slate-300 px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-600">Summary</th>
              <th className="w-[12%] min-w-[120px] border-b border-r border-slate-300 px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-600">Status</th>
              <th className="w-[16%] min-w-[160px] border-b border-r border-slate-300 px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-600">Timestamp</th>
              <th className="w-[54%] min-w-[420px] border-b border-r border-slate-300 px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-600">Details</th>
              <th className="w-[18%] min-w-[240px] border-b border-r border-slate-300 px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-600">Actions</th>
            </tr>
          </thead>
          <tbody className="bg-white [&>tr:hover]:bg-slate-50 [&>tr:last-child>td]:border-b-0 [&_td:last-child]:border-r-0 [&_td]:border-b [&_td]:border-r [&_td]:border-slate-200 [&_td]:px-3 [&_td]:py-2.5 [&_td]:align-top">
            {visibleForms.length === 0 ? (
              <tr>
                <td className="text-slate-500" colSpan={emptyColSpan}>
                  {allHiddenBySpamFilter
                    ? "Likely spam is hidden. Turn on Likely Spam above to review it."
                    : allHiddenByDeclineFilter
                    ? "Only declined quote requests are in this window. Check the box above to view them."
                    : statusFilter ? "No leads match this status." : "No leads in this window."}
                </td>
              </tr>
            ) : (
              visibleForms.map((row) => {
                return (
                  <tr key={row.id} className="align-top">
                    <td>
                      <div className="flex flex-wrap items-center gap-2"><RelationshipPopover type={row.kind === "app_lead" ? "app_lead" : "quote_request"} id={row.kind === "app_lead" ? String(row.appLead.id) : String(row.quoteRequest?.id || "")} reportPresence={false}><p className="font-medium text-slate-950">{row.summary}</p></RelationshipPopover>{row.kind === "app_lead" ? <span className="border border-[#D1B064] bg-[#FFF8E5] px-1.5 py-0.5 text-[10px] font-bold uppercase text-[#765513]">App</span> : null}{row.likelySpam ? <span title={row.spamReason || "Likely spam"} className="border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-800">Likely Spam</span> : null}</div>
                      <p className="text-xs text-slate-500">{row.pagePath}</p>
                    </td>
                    <td className="text-slate-700">
                      <span>{STATUS_LABELS[row.status] || row.status}</span>
                      {row.urgent ? (
                        <span className="ml-2 border border-rose-300 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-rose-700">
                          Urgent
                        </span>
                      ) : null}
                    </td>
                    <td className="text-slate-700">{formatDate(row.timestamp)}</td>
                    <td>
                      <div className="space-y-0.5 text-xs text-slate-700">
                        <p><span className="text-slate-500">Email:</span> {row.detail.email || "-"}</p>
                        <p><span className="text-slate-500">Phone:</span> {row.detail.phone || "-"}</p>
                        <p><span className="text-slate-500">Address:</span> {row.kind === "app_lead" ? [row.appLead.address1,row.appLead.address2,row.appLead.city,row.appLead.state,row.appLead.postalCode].filter(Boolean).join(", ") : row.quoteRequest?.address || "-"}</p>
                        <p><span className="text-slate-500">Customer Type:</span> {row.detail.customerType || "-"}</p>
                        {Object.entries({service:'Service',city:'City',state:'State',postalCode:'ZIP code',preferredContact:'Preferred contact',bestContactTime:'Best contact time',projectTimeline:'Timeline',budgetRange:'Budget',propertyType:'Property type',propertyOwnership:'Property ownership',utmCampaign:'Campaign',utmSource:'Campaign source',utmMedium:'Campaign medium',landingPage:'Landing page',referrerHost:'Referring website'}).map(([key,label])=>row.quoteRequest?.[key]?<p key={key}><span className="text-slate-500">{label}:</span> {row.quoteRequest[key]}</p>:null)}
                        <p className="whitespace-pre-wrap break-words">
                          <span className="text-slate-500">Message:</span> {row.detail.message || "-"}
                        </p>
                      </div>
                    </td>
                    <td>
                      {!capabilities.canWriteLeads ? <span className="text-xs text-slate-500">Read only</span> : row.kind === "app_lead" ? (
                        <div className="flex min-w-[230px] flex-wrap gap-2">
                          {row.appLead.customerId ? <a href={`/dashboard?tab=customers&customerId=${row.appLead.customerId}`} className="inline-flex min-h-8 items-center border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800">Open customer</a> : <button type="button" disabled={busyAppLeadId === row.appLead.id} onClick={() => updateAppLead(row.appLead.id, "convert")} className="inline-flex min-h-8 items-center border border-[#D1B064] bg-[#FFF8E5] px-3 text-xs font-semibold text-[#765513] disabled:opacity-50">Create customer</button>}
                          <SiteSelect aria-label={`Status for ${row.appLead.name}`} value={row.appLead.status} disabled={busyAppLeadId === row.appLead.id || Boolean(row.appLead.customerId)} onChange={(event) => updateAppLead(row.appLead.id, "status", event.target.value)} className="h-8 border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-900 disabled:opacity-60">
                            {row.appLead.status === "converted" ? <option value="converted">Converted</option> : null}
                            {APP_LEAD_STATUSES.map((status) => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}
                          </SiteSelect>
                        </div>
                      ) : <>
                      <button
                        type="button"
                        className="mb-2 inline-flex min-h-8 items-center border border-[#D1B064] bg-[#FFF8E5] px-3 text-xs font-semibold text-[#765513] transition hover:bg-[#D1B064] hover:text-slate-950"
                        onClick={() => {
                          const params = new URLSearchParams({
                            tab: "customers",
                            newCustomer: "1",
                            name: String(row?.detail?.name || row?.summary || "").replace(/^Quote request:\s*/i, ""),
                            email: row?.detail?.email || "",
                            phone: row?.detail?.phone || "",
                            address: row?.quoteRequest?.address || "",
                            description: row?.detail?.message || "",
                            leadId: String(row?.quoteRequest?.id || row?.id || ""),
                          });
                          window.location.assign(`/dashboard?${params.toString()}`);
                        }}
                      >
                        Convert to customer
                      </button>
                      {row?.quoteRequest?.id ? (
                        <QuoteStatusUpdater
                          quoteRequestId={row.quoteRequest.id}
                          currentStatus={row.quoteRequest.status}
                          canWrite
                          canDecline
                          canDelete
                          onDeleted={(quoteRequestId) => {
                            setDeletedQuoteIds((current) => new Set([...current, quoteRequestId]));
                          }}
                        />
                      ) : (
                        <span className="text-xs text-slate-500">Unavailable</span>
                      )}
                      </>}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
