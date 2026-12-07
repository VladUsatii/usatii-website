"use client";
import { RelationshipPopover } from "@/components/dashboard/relationships/RelationshipPopover";
import DateInput from "@/components/ui/DateTimeSelector";

import SiteSelect from "@/components/ui/Selector";


import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  APPOINTMENT_HELP_OPTIONS,
  APPOINTMENT_SERVICE_OPTIONS,
  formatPacificDateTimeLong,
} from "@/lib/appointments-utils";
import { AccountsFormsTable } from "@/components/dashboard/AccountsFormsTable";

const panelClass = "border border-slate-200 bg-slate-50 shadow-sm";
const inputClass =
  "h-9 w-full border border-slate-300 bg-white px-2 text-sm text-slate-900 outline-none transition focus:border-[#D1B064]";

function formatDateTime(value) {
  if (!value) return "-";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "-";
  return parsed.toLocaleString();
}

function statusChip(status) {
  const normalized = String(status || "").toLowerCase();
  if (normalized === "confirmed") return "border-emerald-200 bg-emerald-50 text-emerald-700";
  if (normalized === "cancelled") return "border-slate-200 bg-slate-100 text-slate-700";
  if (normalized === "declined") return "border-rose-200 bg-rose-50 text-rose-700";
  return "border-amber-200 bg-amber-50 text-amber-700";
}

function priorityChip(priorityTier) {
  const normalized = String(priorityTier || "").toLowerCase();
  if (normalized === "high") return "border-rose-200 bg-rose-50 text-rose-700";
  if (normalized === "medium") return "border-amber-200 bg-amber-50 text-amber-700";
  return "border-emerald-200 bg-emerald-50 text-emerald-700";
}

function riskChip(risk) {
  const normalized = String(risk || "").toLowerCase();
  if (normalized === "high") return "border-rose-200 bg-rose-50 text-rose-700";
  if (normalized === "medium") return "border-amber-200 bg-amber-50 text-amber-700";
  return "border-emerald-200 bg-emerald-50 text-emerald-700";
}

function buildListQuery({ filters, cursor }) {
  const params = new URLSearchParams();
  params.set("limit", "12");
  if (cursor) params.set("cursor", cursor);
  if (filters.status) params.set("status", filters.status);
  if (filters.serviceCategory) params.set("serviceCategory", filters.serviceCategory);
  if (filters.helpTopic) params.set("helpTopic", filters.helpTopic);
  if (filters.priorityTier) params.set("priorityTier", filters.priorityTier);
  if (filters.fromDate) params.set("fromDate", filters.fromDate);
  if (filters.toDate) params.set("toDate", filters.toDate);
  if (filters.q) params.set("q", filters.q);
  if (filters.sort) params.set("sort", filters.sort);
  return params.toString();
}

export function SchedulingSubmissionsTab({ capabilities = {}, leadForms = [], view = "all" }) {
  const canWriteLeads = Boolean(capabilities?.canWriteLeads);

  const [filters, setFilters] = useState({
    status: "",
    serviceCategory: "",
    helpTopic: "",
    priorityTier: "",
    fromDate: "",
    toDate: "",
    q: "",
    sort: "submitted_desc",
  });
  const [cursor, setCursor] = useState("");
  const [cursorHistory, setCursorHistory] = useState([]);
  const [items, setItems] = useState([]);
  const [summary, setSummary] = useState({ total: 0 });
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [appLeads, setAppLeads] = useState([]);

  const [activeAppointmentId, setActiveAppointmentId] = useState("");
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");

  const [statusDraft, setStatusDraft] = useState("pending");
  const [declinedReason, setDeclinedReason] = useState("");
  const [internalNotes, setInternalNotes] = useState("");
  const [statusSaving, setStatusSaving] = useState(false);
  const listEtagsRef = useRef(new Map());

  const queryString = useMemo(() => buildListQuery({ filters, cursor }), [filters, cursor]);

  const fetchAppLeads = useCallback(async () => {
    try {
      const response = await fetch("/api/dashboard/app-leads", { cache: "no-store", headers: { Accept: "application/json" } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(String(data?.error || "Unable to load app leads."));
      setAppLeads(Array.isArray(data?.items) ? data.items : []);
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to load app leads."));
    }
  }, []);

  const fetchList = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setLoading(true);
      setError("");

      try {
        const previousEtag = listEtagsRef.current.get(queryString) || "";
        const response = await fetch(`/api/dashboard/appointments?${queryString}`, {
          cache: "no-store",
          headers: {
            Accept: "application/json",
            ...(previousEtag ? { "If-None-Match": previousEtag } : {}),
          },
        });
        if (response.status === 304) return false;
        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
          throw new Error(String(data?.error || "Unable to load scheduling submissions."));
        }

        setItems(Array.isArray(data?.items) ? data.items : []);
        setSummary({ total: Number(data?.summary?.total || 0) });
        setNextCursor(data?.nextCursor || null);
        const nextEtag = response.headers.get("etag");
        if (nextEtag) listEtagsRef.current.set(queryString, nextEtag);
        return true;
      } catch (loadError) {
        setError(String(loadError?.message || "Unable to load scheduling submissions."));
        return false;
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [queryString],
  );

  const fetchDetail = useCallback(async (appointmentId, { silent = false } = {}) => {
    if (!appointmentId) return;
    if (!silent) setDetailLoading(true);
    setDetailError("");

    try {
      const response = await fetch(`/api/dashboard/appointments/${appointmentId}`, {
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(String(data?.error || "Unable to load appointment details."));
      }
      const appointment = data?.appointment || null;
      setDetail(appointment);
      setStatusDraft(String(appointment?.status || "pending"));
      setDeclinedReason(String(appointment?.declinedReason || ""));
      setInternalNotes(String(appointment?.internalNotes || ""));
    } catch (loadError) {
      setDetailError(String(loadError?.message || "Unable to load appointment details."));
    } finally {
      if (!silent) setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchList({ silent: false });
    fetchAppLeads();
  }, [fetchAppLeads, fetchList]);

  useEffect(() => {
    const intervalId = window.setInterval(async () => {
      if (document.hidden) return;
      const changed = await fetchList({ silent: true });
      await fetchAppLeads();
      if (changed && activeAppointmentId) {
        fetchDetail(activeAppointmentId, { silent: true });
      }
    }, 60_000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [activeAppointmentId, fetchAppLeads, fetchDetail, fetchList]);

  const handleFilterChange = useCallback((field, value) => {
    setFilters((current) => ({
      ...current,
      [field]: value,
    }));
    setCursor("");
    setCursorHistory([]);
  }, []);

  const openDetail = useCallback(
    (appointmentId) => {
      setActiveAppointmentId(appointmentId);
      fetchDetail(appointmentId, { silent: false });
    },
    [fetchDetail],
  );

  useEffect(()=>{
    const id=new URLSearchParams(window.location.search).get("appointmentId");
    if(id) openDetail(id);
  },[openDetail]);
  const closeDetail = useCallback(() => {
    setActiveAppointmentId("");
    setDetail(null);
    setDetailLoading(false);
    setDetailError("");
    setStatusDraft("pending");
    setDeclinedReason("");
    setInternalNotes("");
  }, []);

  const handleNextPage = useCallback(() => {
    if (!nextCursor) return;
    setCursorHistory((current) => [...current, cursor]);
    setCursor(nextCursor);
  }, [cursor, nextCursor]);

  const handlePreviousPage = useCallback(() => {
    setCursorHistory((current) => {
      const next = [...current];
      const previous = next.pop() || "";
      setCursor(previous);
      return next;
    });
  }, []);

  const saveStatus = useCallback(async () => {
    if (!canWriteLeads || !detail?.id) return;
    setStatusSaving(true);
    setDetailError("");

    try {
      const response = await fetch(`/api/admin/appointments/${detail.id}/status`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          status: statusDraft,
          declinedReason,
          internalNotes,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(String(data?.error || "Unable to update appointment status."));
      }

      await Promise.all([fetchList({ silent: true }), fetchDetail(detail.id, { silent: true })]);
    } catch (saveError) {
      setDetailError(String(saveError?.message || "Unable to update appointment status."));
    } finally {
      setStatusSaving(false);
    }
  }, [canWriteLeads, declinedReason, detail?.id, fetchDetail, fetchList, internalNotes, statusDraft]);

  useEffect(() => {
    if (!activeAppointmentId) return undefined;

    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        closeDetail();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeAppointmentId, closeDetail]);

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      className="space-y-8"
    >
      <div hidden={view !== "all" && view !== "appointments"}>
      <div className="space-y-8">
      <div>
        <h2 className={view === "all" ? "font-brand text-2xl font-semibold tracking-tight text-slate-950" : "sr-only"}>Scheduled Website Appointments</h2>
        {view === "all" && <p className="mt-1 text-sm text-slate-600">Customer appointments submitted through the scheduling form.</p>}
      </div>
      <div className="">
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          <SiteSelect
            className={inputClass}
            value={filters.status}
            onChange={(event) => handleFilterChange("status", event.target.value)}
            aria-label="Filter by status"
          >
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="confirmed">Confirmed</option>
            <option value="cancelled">Cancelled</option>
            <option value="declined">Declined</option>
          </SiteSelect>

          <SiteSelect
            className={inputClass}
            value={filters.serviceCategory}
            onChange={(event) => handleFilterChange("serviceCategory", event.target.value)}
            aria-label="Filter by service"
          >
            <option value="">All services</option>
            {APPOINTMENT_SERVICE_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </SiteSelect>

          <SiteSelect
            className={inputClass}
            value={filters.helpTopic}
            onChange={(event) => handleFilterChange("helpTopic", event.target.value)}
            aria-label="Filter by help topic"
          >
            <option value="">All help topics</option>
            {APPOINTMENT_HELP_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </SiteSelect>

          <SiteSelect
            className={inputClass}
            value={filters.priorityTier}
            onChange={(event) => handleFilterChange("priorityTier", event.target.value)}
            aria-label="Filter by priority tier"
          >
            <option value="">All priorities</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </SiteSelect>

          <DateInput
            type="date"
            className={inputClass}
            value={filters.fromDate}
            onChange={(event) => handleFilterChange("fromDate", event.target.value)}
            aria-label="From date"
          />

          <DateInput
            type="date"
            className={inputClass}
            value={filters.toDate}
            onChange={(event) => handleFilterChange("toDate", event.target.value)}
            aria-label="To date"
          />

          <input
            type="search"
            placeholder="Search name, city, email, service..."
            className={inputClass}
            value={filters.q}
            onChange={(event) => handleFilterChange("q", event.target.value)}
            aria-label="Search submissions"
          />

          <SiteSelect
            className={inputClass}
            value={filters.sort}
            onChange={(event) => handleFilterChange("sort", event.target.value)}
            aria-label="Sort order"
          >
            <option value="submitted_desc">Newest submitted</option>
            <option value="scheduled_asc">Scheduled time (asc)</option>
            <option value="scheduled_desc">Scheduled time (desc)</option>
          </SiteSelect>
        </div>
      </div>

      <AnimatePresence>
        {error ? (
          <motion.p
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            className="text-sm text-rose-700"
          >
            {error}
          </motion.p>
        ) : null}
      </AnimatePresence>

      <div className="border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="min-w-[1600px] table-fixed text-left text-sm text-slate-800">
            <colgroup>
              <col className="w-[160px]" />
              <col className="w-[220px]" />
              <col className="w-[150px]" />
              <col className="w-[140px]" />
              <col className="w-[90px]" />
              <col className="w-[100px]" />
              <col className="w-[170px]" />
              <col className="w-[180px]" />
              <col className="w-[130px]" />
              <col className="w-[120px]" />
              <col className="w-[120px]" />
              <col className="w-[120px]" />
              <col className="w-[110px]" />
              <col className="w-[90px]" />
            </colgroup>
            <thead className="bg-slate-100 text-xs uppercase tracking-[0.08em] text-slate-600">
              <tr>
                <th className="px-3 py-2">Name</th>
                <th className="px-3 py-2">Email</th>
                <th className="px-3 py-2">Phone</th>
                <th className="px-3 py-2">City</th>
                <th className="px-3 py-2">State</th>
                <th className="px-3 py-2">Zip</th>
                <th className="px-3 py-2">Service</th>
                <th className="px-3 py-2">Help Topic</th>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Time</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Priority</th>
                <th className="px-3 py-2">Travel</th>
                <th className="px-3 py-2">Action</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td className="px-3 py-4 text-slate-600" colSpan={14}>
                    Loading scheduling submissions...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td className="px-3 py-4 text-slate-600" colSpan={14}>
                    No submissions found for the current filters.
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr
                    key={item.id}
                    className={`border-t border-slate-200 ${
                      activeAppointmentId === item.id ? "bg-[#D1B064]/10" : "hover:bg-slate-50"
                    }`}
                  >
                    <td className="px-3 py-2 align-top">
                      <p className="truncate font-medium text-slate-900" title={`${item.firstName} ${item.lastName}`}>
                        {item.firstName} {item.lastName}
                      </p>
                    </td>
                    <td className="px-3 py-2 align-top">
                      <p className="truncate text-slate-700" title={item.email}>
                        {item.email}
                      </p>
                    </td>
                    <td className="px-3 py-2 align-top">
                      <p className="truncate text-slate-700" title={item.mobilePhone}>
                        {item.mobilePhone}
                      </p>
                    </td>
                    <td className="px-3 py-2 align-top">
                      <p className="truncate text-slate-700" title={item.city}>
                        {item.city}
                      </p>
                    </td>
                    <td className="px-3 py-2 align-top">
                      <p className="truncate text-slate-700" title={item.state}>
                        {item.state}
                      </p>
                    </td>
                    <td className="px-3 py-2 align-top">
                      <p className="truncate text-slate-700" title={item.zipCode}>
                        {item.zipCode}
                      </p>
                    </td>
                    <td className="px-3 py-2 align-top">
                      <p className="truncate text-slate-700" title={item.serviceCategory}>
                        {item.serviceCategory}
                      </p>
                    </td>
                    <td className="px-3 py-2 align-top">
                      <p className="truncate text-slate-700" title={item.helpTopic}>
                        {item.helpTopic}
                      </p>
                    </td>
                    <td className="px-3 py-2 align-top">
                      <p className="truncate text-slate-700" title={item.scheduledDateLocal}>
                        {item.scheduledDateLocal}
                      </p>
                    </td>
                    <td className="px-3 py-2 align-top">
                      <p className="truncate text-slate-700" title={item.scheduledTimeLabel}>
                        {item.scheduledTimeLabel}
                      </p>
                    </td>
                    <td className="px-3 py-2 align-top">
                      <span className={`inline-flex border px-2 py-0.5 text-xs font-semibold uppercase ${statusChip(item.status)}`}>
                        {item.status}
                      </span>
                    </td>
                    <td className="px-3 py-2 align-top">
                      <span
                        className={`inline-flex border px-2 py-0.5 text-xs font-semibold uppercase ${priorityChip(item?.insights?.priorityTier)}`}
                      >
                        {item?.insights?.priorityTier || "-"}
                      </span>
                    </td>
                    <td className="px-3 py-2 align-top text-xs text-slate-700">
                      {item?.insights?.minutesFromOfficeEstimate || "-"} min
                    </td>
                    <td className="px-3 py-2 align-top">
                      <button
                        type="button"
                        onClick={() => openDetail(item.id)}
                        className="inline-flex min-h-8 items-center border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:border-[#D1B064] hover:text-[#8B6F2E]"
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 px-3 py-2 text-sm">
          <p className="text-slate-600">
            Showing {items.length} of {summary.total} result(s)
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={cursorHistory.length === 0}
              onClick={handlePreviousPage}
              className="inline-flex min-h-8 items-center border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 disabled:opacity-50"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={!nextCursor}
              onClick={handleNextPage}
              className="inline-flex min-h-8 items-center border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 disabled:opacity-50"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      </div>
      </div>
      <section hidden={view !== "all" && view !== "leads"} className={view === "all" ? "space-y-4 border-t border-slate-200 pt-7" : "space-y-4"} aria-labelledby="leads-heading">
        <div>
          <h2 id="leads-heading" className={view === "all" ? "font-brand text-2xl font-semibold tracking-tight text-slate-950" : "sr-only"}>Leads</h2>
          {view === "all" && <p className="mt-1 text-sm text-slate-600">Customer-submitted website requests and app project plans.</p>}
        </div>
        <AccountsFormsTable forms={leadForms} appLeads={appLeads} capabilities={capabilities} onAppLeadChanged={fetchAppLeads} />
      </section>

      <AnimatePresence>
        {activeAppointmentId ? (
          <motion.div
            key="appointment-drawer"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-40 flex justify-end bg-black/35"
          >
            <button
              type="button"
              aria-label="Close appointment drawer"
              onClick={closeDetail}
              className="flex-1 cursor-default"
            />
            <motion.aside
              initial={{ x: 28 }}
              animate={{ x: 0 }}
              exit={{ x: 28 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="h-full w-full max-w-[520px] overflow-hidden border-l border-slate-200 bg-white shadow-[0_24px_72px_rgba(15,23,42,0.2)]"
            >
              <div className="flex h-full flex-col">
                <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
                  <div>
                    <p className="text-xs uppercase tracking-[0.14em] text-slate-500">Appointment #{detail?.id || activeAppointmentId}</p>
                    {detail ? <RelationshipPopover type="website_appointment" id={String(detail.id)}><h3 className="font-brand mt-1 text-xl text-slate-900">{detail.firstName} {detail.lastName}</h3></RelationshipPopover> : <h3 className="font-brand mt-1 text-xl text-slate-900">Loading details...</h3>}
                    {detail ? (
                      <p className="text-sm text-slate-600">
                        {detail.email}
                        {detail.mobilePhone ? ` · ${detail.mobilePhone}` : ""}
                      </p>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={closeDetail}
                    className="inline-flex h-9 w-9 items-center justify-center border border-slate-200 bg-white text-slate-700 transition hover:border-[#D1B064] hover:text-[#8B6F2E]"
                    aria-label="Close drawer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto p-5">
                  {!detail ? (
                    <p className="text-sm text-slate-600">{detailLoading ? "Loading details..." : "Appointment detail unavailable."}</p>
                  ) : (
                    <div className="space-y-4 text-sm">
                      <div className="grid gap-2 text-xs text-slate-700">
                        <p>
                          <span className="font-semibold text-slate-800">Submitted:</span> {formatDateTime(detail.submittedAt)}
                        </p>
                        <p>
                          <span className="font-semibold text-slate-800">Scheduled:</span>{" "}
                          {formatPacificDateTimeLong(detail.scheduledStartAtUtc) || detail.scheduledTimeLabel}
                        </p>
                        <p>
                          <span className="font-semibold text-slate-800">Address:</span>{" "}
                          {[detail.address1, detail.address2, `${detail.city}, ${detail.state} ${detail.zipCode}`]
                            .filter(Boolean)
                            .join(" ")}
                        </p>
                        <p>
                          <span className="font-semibold text-slate-800">Service:</span> {detail.serviceCategory} / {detail.helpTopic}
                        </p>
                        <p>
                          <span className="font-semibold text-slate-800">Source:</span> {detail.source || "direct"}
                        </p>
                      </div>

                      <div className="border border-slate-200 bg-slate-50 p-3 text-xs">
                        <div className="flex flex-wrap gap-2">
                          <span
                            className={`inline-flex border px-2 py-0.5 font-semibold uppercase ${priorityChip(detail?.insights?.priorityTier)}`}
                          >
                            Priority {detail?.insights?.priorityTier}
                          </span>
                          <span className={`inline-flex border px-2 py-0.5 font-semibold uppercase ${riskChip(detail?.insights?.schedulingRisk)}`}>
                            Risk {detail?.insights?.schedulingRisk}
                          </span>
                        </div>
                        <p className="mt-2 text-slate-700">
                          {detail?.insights?.minutesFromOfficeEstimate} min from office ({detail?.insights?.confidence} confidence)
                        </p>
                        <p className="mt-2 text-slate-700">{detail?.insights?.nextActionRecommendation}</p>
                        <ul className="mt-2 list-disc space-y-1 pl-4 text-slate-600">
                          {(detail?.insights?.rationale || []).map((line) => (
                            <li key={line}>{line}</li>
                          ))}
                        </ul>
                      </div>

                      {canWriteLeads ? (
                        <div className="space-y-2 border border-slate-200 p-3">
                          <p className="text-xs uppercase tracking-[0.14em] text-slate-500">Lead status controls</p>
                          <SiteSelect className={inputClass} value={statusDraft} onChange={(event) => setStatusDraft(event.target.value)}>
                            <option value="pending">Pending</option>
                            <option value="confirmed">Confirmed</option>
                            <option value="cancelled">Cancelled</option>
                            <option value="declined">Declined</option>
                          </SiteSelect>
                          <textarea
                            className="min-h-[74px] w-full border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 outline-none transition focus:border-[#D1B064]"
                            value={declinedReason}
                            placeholder="Declined reason (used when status is declined)"
                            onChange={(event) => setDeclinedReason(event.target.value)}
                          />
                          <textarea
                            className="min-h-[74px] w-full border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 outline-none transition focus:border-[#D1B064]"
                            value={internalNotes}
                            placeholder="Internal notes"
                            onChange={(event) => setInternalNotes(event.target.value)}
                          />
                          <button
                            type="button"
                            onClick={saveStatus}
                            disabled={statusSaving}
                            className="inline-flex min-h-10 items-center border border-[#D1B064] bg-[#D1B064] px-4 text-sm font-semibold text-white disabled:opacity-60"
                          >
                            {statusSaving ? "Saving..." : "Save status"}
                          </button>
                        </div>
                      ) : (
                        <p className="border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                          Read-only mode: request Marketing write access in Dashboard Overview to update appointment statuses.
                        </p>
                      )}

                      <details className="border border-slate-200 bg-slate-50 p-3">
                        <summary className="cursor-pointer text-xs font-semibold uppercase tracking-[0.08em] text-slate-700">
                          Raw submission payload
                        </summary>
                        <pre className="mt-2 overflow-x-auto text-[11px] leading-5 text-slate-700">
                          {JSON.stringify(detail.submissionPayloadJson || {}, null, 2)}
                        </pre>
                      </details>

                      <AnimatePresence>
                        {detailError ? (
                          <motion.p
                            initial={{ opacity: 0, y: -4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            className="text-xs text-rose-700"
                          >
                            {detailError}
                          </motion.p>
                        ) : null}
                      </AnimatePresence>
                    </div>
                  )}
                </div>
              </div>
            </motion.aside>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </motion.section>
  );
}
