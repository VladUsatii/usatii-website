"use client";

import {TableActions,useTableSelection} from './TableSelection';
import {pulse,ripplePress,WorkCount} from './WorkFlowMotion';
import CustomerHandoffEditor from './CustomerHandoffEditor';
import { calculateEstimateCommission } from "@/lib/estimate-commission";
import { estimateFinanceOffers } from "@/lib/estimate-financing";
import { classifyEstimateMeasurement, estimateMeasurementQuantity, measurementQuantityForLine } from "@/lib/estimate-measurements";
import { catalogEstimatePrice, priceEstimateLineWithMarkup } from "@/lib/estimate-markup";
import { matchingEstimateDocuments } from "@/lib/estimate-document-rules";
import { estimateSalesTaxRates } from "@/lib/estimate-sales-tax";
import { showsEstimateField } from "@/lib/estimate-visibility";
import FilePicker, { filesRequest } from "@/components/files/FilePicker";
import SharedFile from "@/components/files/SharedFile";
import { CustomerDocumentEmail, customerEmailDocuments } from "@/components/dashboard/CustomerDocumentEmail";
import JobDocuments from "@/components/installers/JobDocuments";
import { OrganizationConnections } from "@/components/dashboard/relationships/OrganizationConnections";
import { RelationshipPopover } from "@/components/dashboard/relationships/RelationshipPopover";
import WorkWindow from "./WorkWindow";
import EstimatePricePresentation from "./EstimatePricePresentation";
import InvoiceWorkspace, { InvoiceLauncher } from "./InvoiceWorkspace";
import CocWorkspace from "./CocWorkspace";
import SuggestedInput from "@/components/ui/SuggestedInput";
import MenuDisclosure from "@/components/ui/MenuDisclosure";

import AnimatedMenu from "@/components/ui/AnimatedMenu";
import { AnimatePresence } from "framer-motion";

import DateInput from "@/components/ui/DateTimeSelector";

import SiteSelect from "@/components/ui/Selector";

import { TradeSelect } from "./TradeSelect";
/* Blob-hosted customer thumbnails are already transformed and cached by the storage CDN. */
/* eslint-disable @next/next/no-img-element */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  CalendarDays,
  Calculator,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock3,
  Copy,
  Download,
  ExternalLink,
  FileSignature,
  FileText,
  Filter,
  Folder,
  Grid2X2,
  History,
  Image,
  LayoutList,
  Library,
  Loader2,
  MapPin,
  MoreHorizontal,
  NotebookPen,
  Phone,
  Plus,
  Presentation,
  Ruler,
  Search,
  Settings2,
  Trash2,
  Upload,
  Users,
  Wrench,
  X,
} from "lucide-react";
import { customerR2Upload } from "@/lib/customer-r2-upload";
import { ProductThumbnail } from "@/components/dashboard/ProductThumbnail";
import { EstimateGlobalSettings } from "@/components/admin/EstimateGlobalSettings";
import { fromZonedDateTime, shiftDateKey, zoneLabel, zoneOptions, zonedDateTime } from "@/lib/calendar-time";
import WorkSelect from "./WorkSelect";
import { APPOINTMENT_TIMEZONE, zonedDateTimeToUtc } from "@/lib/appointments-utils";
import { calendarDragTimeKey } from "@/lib/customer-appointment-occurrences";
import { calculateConfiguredCatalogPricing,calculateEstimateTotals,calculateMonthlyPayment, paymentScheduleAmounts,isIncludedEstimateLine } from "@/lib/estimator-calculations";
import { businessHoursForDate, closedCalendarBlocks, isWithinBusinessHours } from "@/lib/business-hours";
import { buildEstimateFinancialCsv } from "@/lib/estimate-exports";

const JOB_TYPES = [
  "Roofing",
  "Siding",
  "Windows",
  "Doors",
  "Gutters",
  "Bathroom Remodel",
  "Kitchen Remodel",
  "Home Addition",
  "Flooring",
  "Sliding Glass Doors",
  "Inspection",
  "Repair",
  "Other",
];
const STATUSES = [
  "Lead",
  "Appointment Set",
  "Drawing Board",
  "Ready to Buy",
  "Sold",
  "Production",
  "Completed",
  "On Hold",
  "Archived",
];
const GOVERNMENT_PROJECT_LABEL = "Government project";
function CatalogClickJourney({categories,category,subcategories,onCategory,onSubcategory,onCustom,onClose}){const [path,setPath]=useState([]),[query,setQuery]=useState(""),normalized=subcategories.map(item=>({...item,segments:String(item.subcategory||"Other").split(/\s*(?:>|\/|→)\s*/).filter(Boolean)})),candidates=normalized.filter(item=>path.every((part,index)=>item.segments[index]===part)),direct=path.length?candidates.find(item=>item.segments.length===path.length):null,next=[...new Set(candidates.map(item=>item.segments[path.length]).filter(Boolean))],needle=query.trim().toLowerCase(),visibleCategories=categories.filter(item=>!needle||item.category.toLowerCase().includes(needle)),visibleNext=next.filter(part=>!needle||part.toLowerCase().includes(needle));function choose(part){const selected=[...path,part],matches=normalized.filter(item=>selected.every((value,index)=>item.segments[index]===value)),exact=matches.find(item=>item.segments.length===selected.length);setQuery("");if(exact&&matches.every(item=>item.segments.length===selected.length))onSubcategory(exact.filterValue||exact.subcategory);else setPath(selected)}return <WorkWindow title={category||"Choose a product category"} wide maxWidth={860} onClose={onClose}><div className="min-h-0 overflow-y-auto p-5"><p className="text-sm text-slate-500">Choose a category, then a subcategory, then one concrete product.</p><label className="relative mt-4 block"><Search className="absolute left-3 top-3 h-4 w-4 text-slate-400"/><input autoFocus value={query} onChange={event=>setQuery(event.target.value)} placeholder={category?"Search this category…":"Search categories…"} className="h-10 w-full rounded-lg border border-slate-200 pl-9 pr-3 text-sm"/></label><div className="mt-4 flex items-center justify-between gap-3"><div>{category?<div className="flex flex-wrap items-center gap-2 text-xs"><button type="button" onClick={()=>{setPath([]);setQuery("");onCategory("")}} className="font-bold text-[#765513] underline">All categories</button>{path.map((part,index)=><button key={`${part}-${index}`} type="button" onClick={()=>{setPath(path.slice(0,index+1));setQuery("")}} className="rounded-full bg-slate-100 px-2 py-1 font-semibold">{part}</button>)}</div>:null}</div><button type="button" onClick={onCustom} className="shrink-0 rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold">Write a custom item</button></div><div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{!category?visibleCategories.map(item=><button key={item.category} type="button" onClick={()=>{setPath([]);setQuery("");onCategory(item.category)}} className="rounded-lg border border-slate-200 bg-white p-4 text-left hover:border-[#D1B064] hover:bg-[#FFF8E5]"><b>{item.category}</b><span className="mt-1 block text-xs text-slate-500">{item.count} items</span></button>):visibleNext.length?<>{direct&&!needle?<button type="button" onClick={()=>onSubcategory(direct.filterValue||direct.subcategory)} className="rounded-xl border border-[#D1B064] bg-[#FFF8E5] p-4 text-left"><b>View items in this section</b><span className="mt-1 block text-xs text-slate-500">{direct.count} items</span></button>:null}{visibleNext.map(part=>{const count=candidates.filter(item=>item.segments[path.length]===part).reduce((sum,item)=>sum+Number(item.count||0),0);return <button key={part} type="button" onClick={()=>choose(part)} className="rounded-lg border border-slate-200 bg-white p-4 text-left hover:border-[#D1B064] hover:bg-[#FFF8E5]"><b>{part}</b><span className="mt-1 block text-xs text-slate-500">{count} items</span></button>})}</>:needle?<p className="col-span-full p-8 text-center text-sm text-slate-500">No matching section. Clear the search to see every option.</p>:<button type="button" onClick={()=>onSubcategory("")} className="rounded-xl border border-[#D1B064] bg-[#FFF8E5] p-4 text-left font-bold">View {category} items</button>}</div></div></WorkWindow>}
const CUSTOMER_NAVIGATION = [
  {
    items: [
      ["Information", Users],
      ["Appointments", CalendarDays],
      ["Installers", Users],
      ["Tools", Wrench],
      ["Photos", Image],
      ["Documents", FileText],
      ["Measurements", Ruler],
      ["Notes", NotebookPen],
      ["History", History],
    ],
  },
  {
    label: "Company information",
    items: [
      ["Presentations", Presentation],
      ["Estimates", ClipboardCheck],
      ["Invoices", FileText],
    ],
  },
  {
    label: "Proposals and agreements",
    items: [
      ["Proposal", FileText],
      ["Agreement", FileSignature],
      ["Inspection", ClipboardCheck],
      ["Signatures", FileSignature],
      ["COC", FileSignature],
    ],
  },
];
const input =
  "h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-[#D1B064] focus:ring-2 focus:ring-[#D1B064]/20";
const button =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border px-3 text-sm font-semibold transition";

function address(customer) {
  return [customer.address1, customer.city, customer.state, customer.postalCode]
    .filter(Boolean)
    .join(", ");
}
function emptyCustomer() {
  return {
    name: "",
    email: "",
    phone: "",
    phoneType: "Mobile",
    description: "",
    jobName: "",
    status: "Lead",
    organization: "Rebuildit",
    assignee: "Installs",
    assignedUserIds: [],
    source: "Manual",
    jobType: "",
    requiredWorkers: 1,
    labels: [],
    address1: "",
    address2: "",
    city: "",
    state: "NY",
    postalCode: "",
    country: "United States",
    customerSameAddress: true,
  };
}

function Modal({ children, onClose, wide = false }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-sm"
      onMouseDown={onClose}
    >
      <div
        className={`max-h-[94vh] w-full overflow-auto rounded-2xl bg-white shadow-2xl ${wide ? "max-w-5xl" : "max-w-xl"}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}
function CustomerActionModal({ title, description, confirmLabel="Confirm", destructive=false, busy=false, error="", onClose, onConfirm }) {
  return <Modal onClose={busy?()=>{}:onClose}><div className="p-6" role="dialog" aria-modal="true" aria-labelledby="customer-action-modal-title"><h2 id="customer-action-modal-title" className="text-xl font-semibold text-slate-950">{title}</h2>{description?<p className="mt-3 text-sm leading-6 text-slate-600">{description}</p>:null}{error?<p role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>:null}<div className="mt-6 flex justify-end gap-3"><button type="button" disabled={busy} onClick={onClose} className={`${button} border-slate-300 bg-white disabled:opacity-50`}>Cancel</button><button type="button" disabled={busy} onClick={onConfirm} className={`${button} ${destructive?"border-rose-700 bg-rose-700 text-white":"border-[#D1B064] bg-[#D1B064]"} disabled:opacity-50`}>{busy?<Loader2 className="h-4 w-4 animate-spin"/>:null}{busy?"Working…":confirmLabel}</button></div></div></Modal>;
}
function CustomerNoticeModal({ title, description, onClose }) {
  return <Modal onClose={onClose}><div className="p-6" role="dialog" aria-modal="true" aria-labelledby="customer-notice-modal-title"><span className="grid h-11 w-11 place-items-center rounded-xl bg-emerald-50 text-emerald-700"><Check className="h-5 w-5"/></span><h2 id="customer-notice-modal-title" className="mt-4 text-xl font-semibold text-slate-950">{title}</h2><p className="mt-2 text-sm leading-6 text-slate-600">{description}</p><button type="button" onClick={onClose} className={`${button} mt-6 w-full border-[#D1B064] bg-[#D1B064]`}>Done</button></div></Modal>;
}
function GovernmentProjectConfirmation({ onCancel, onConfirm }) {
  return (
    <Modal onClose={onCancel}>
      <div className="p-6">
        <p className="text-xs font-bold uppercase tracking-[.16em] text-blue-700">Permanent designation</p>
        <h2 className="mt-2 text-xl font-semibold text-slate-950">Create this Government project?</h2>
        <p className="mt-3 text-sm leading-6 text-slate-600">
          Confirming will permanently label this Customer as a Government project and create its linked opportunity in BidOps. This designation cannot be removed afterward.
        </p>
        <div className="mt-6 flex justify-end gap-3">
          <button type="button" className={`${button} border-slate-300 bg-white text-slate-700`} onClick={onCancel}>Cancel</button>
          <button type="button" className={`${button} government-confirm-button border-blue-700 bg-blue-700 text-white`} onClick={onConfirm}>Confirm Government project</button>
        </div>
      </div>
    </Modal>
  );
}
function Empty({ icon: Icon = Folder, title, text, action }) {
  return (
    <div className="flex min-h-56 flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
      <span className="rounded-2xl bg-white p-4 text-[#A77A21] shadow-sm">
        <Icon className="h-7 w-7" />
      </span>
      <h3 className="mt-4 font-semibold text-slate-950">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-slate-500">{text}</p>
      {action}
    </div>
  );
}

export function CustomersTab({ canViewGovernmentProjects = false, canManageGovernmentProjects = false, canViewInvoices = false }) {
  const prefill =
    typeof window === "undefined"
      ? null
      : new URLSearchParams(window.location.search);
  const [customers, setCustomers] = useState([]),
    [assignees, setAssignees] = useState([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [view, setView] = useState("cards"),
    [hasMore, setHasMore] = useState(false),
    [pageFailed, setPageFailed] = useState(false),
    [query, setQuery] = useState(""),
    [filterOpen, setFilterOpen] = useState(false),
    [status, setStatus] = useState(""),
    [jobType, setJobType] = useState(""),
    [draft, setDraft] = useState(() => ({
      ...emptyCustomer(),
      ...(prefill?.get("newCustomer") === "1"
        ? {
            name: prefill.get("name") || "",
            email: prefill.get("email") || "",
            phone: prefill.get("phone") || "",
            address1: prefill.get("address") || "",
            description: prefill.get("description") || "",
            source: "Lead conversion",
            leadId: prefill.get("leadId") || "",
          }
        : {}),
    })),
    [modal, setModal] = useState(() => prefill?.get("newCustomer") === "1"),
    [selected, setSelected] = useState(null),
    [tab, setTab] = useState("Information"),
    [requestedSection] = useState(() => typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("customerSection") || "");
  function syncCustomerLocation(customerId, section = "") {
    const params = new URLSearchParams(window.location.search);
    if (customerId) {
      params.set("customerId", String(customerId));
      if (section) params.set("customerSection", section);
      else params.delete("customerSection");
    } else {
      params.delete("customerId");
      params.delete("customerSection");
    }
    const queryString = params.toString();
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${queryString ? `?${queryString}` : ""}${window.location.hash}`);
  }
  const loadMore = useRef(null);
  const sentinel = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    let offset = 0;
    let pending = false;
    async function loadPage() {
      if (pending || offset == null || controller.signal.aborted) return;
      pending = true;
      setLoading(true);
      setPageFailed(false);
      setError("");
      try {
        const params = new URLSearchParams({ limit: "12", offset: String(offset) });
        if (query.trim()) params.set("q", query.trim());
        if (status) params.set("status", status);
        if (jobType) params.set("jobType", jobType);
        const response = await fetch(`/api/dashboard/customers?${params}`, { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) throw new Error(data.error || "Unable to load customers.");
        const next = data.nextOffset;
        if (next != null && (!Number.isInteger(next) || next <= offset)) throw new Error("Customer pagination did not advance.");
        setCustomers(current => {
          const ids = new Set(current.map(customer => String(customer.id)));
          return [...current, ...(data.items || []).filter(customer => !ids.has(String(customer.id)))];
        });
        if (!offset) setAssignees(data.assignees || []);
        offset = next;
        setHasMore(next != null);
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err.message);
          setPageFailed(true);
        }
      } finally {
        pending = false;
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    setCustomers([]);
    setHasMore(false);
    setPageFailed(false);
    setLoading(true);
    loadMore.current = loadPage;
    const timer = query.trim() ? setTimeout(loadPage, 150) : null;
    if (timer == null) loadPage();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [query, status, jobType]);
  useEffect(() => {
    if (loading || pageFailed || !hasMore || !sentinel.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) loadMore.current?.();
    }, { rootMargin: "240px" });
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [hasMore, loading, pageFailed, selected]);
  useEffect(() => {
    if (selected?.id) syncCustomerLocation(selected.id, tab);
  }, [selected?.id, tab]);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const customerId = params.get("customerId");
    if (!customerId) return;
    let cancelled = false;
    fetch(`/api/dashboard/customers/${encodeURIComponent(customerId)}`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) {
          if (response.status === 404) {
            if (!cancelled) {
              params.delete("customerId");
              params.delete("customerSection");
              const queryString=params.toString();
              window.history.replaceState(window.history.state,"",`${window.location.pathname}${queryString?`?${queryString}`:""}${window.location.hash}`);
              setError("");
            }
            return;
          }
          throw new Error(data.error || "Unable to open customer.");
        }
        if (!cancelled) {
          setSelected(normalizeDetail(data.customer));
          setTab(params.get("customerSection") || "Appointments");
        }
      })
      .catch((openError) => { if (!cancelled) setError(openError.message); });
    return () => { cancelled = true; };
  }, []);
  const filtered = useMemo(
    () =>
      customers.filter((c) => {
        const hay =
          `${c.name} ${c.email} ${c.phone} ${c.jobName} ${address(c)}`.toLowerCase();
        return (
          (!query || hay.includes(query.toLowerCase())) &&
          (!status || c.status === status) &&
          (!jobType || String(c.jobType || "").split(",").map(item => item.trim()).includes(jobType))
        );
      }),
    [customers, query, status, jobType],
  );
  async function openCustomer(id) {
    setError("");
    const normalizedId=String(id||"").trim();
    if(!normalizedId)return;
    const response = await fetch(`/api/dashboard/customers/${encodeURIComponent(normalizedId)}`, {
      cache: "no-store",
    });
    const data = await response.json();
    if (!response.ok) {
      if(response.status===404){
        setCustomers((current)=>current.filter((customer)=>String(customer.id)!==normalizedId));
        const params=new URLSearchParams(window.location.search);
        if(params.get("customerId")===normalizedId){
          params.delete("customerId");
          params.delete("customerSection");
          const queryString=params.toString();
          window.history.replaceState(window.history.state,"",`${window.location.pathname}${queryString?`?${queryString}`:""}${window.location.hash}`);
        }
        return;
      }
      setError(data.error || "Unable to open customer.");
      return;
    }
    setSelected(normalizeDetail(data.customer));
    setTab(requestedSection || "Information");
  }
  async function updateSelected(patch) {
    if (!selected) return;
    if (patch.completionRefresh) { const value=patch.completionRefresh; setCustomers(current=>current.map(row=>row.id===selected.id?{...row,status:value.status,completedAt:value.completedAt}:row)); setSelected(current=>normalizeDetail({...current,status:value.status,completedAt:value.completedAt,entries:[...current.entries.filter(e=>e.kind!=="coc"),...value.documents]})); return true; }
    if (patch.fileDelete) {
      setSelected((current) => normalizeDetail({
        ...current,
        entries: current.entries.filter((entry) => String(entry.id) !== String(patch.fileDelete)),
      }));
      return true;
    }
    if (patch.fileEntry) {
      setSelected((current) => normalizeDetail({
        ...current,
        entries: [patch.fileEntry, ...current.entries.filter((entry) => String(entry.id) !== String(patch.fileEntry.id))],
      }));
      return true;
    }
    if (patch.estimateEntry) {
      setSelected((current) => normalizeDetail({
        ...current,
        entries: current.entries.some((entry) => entry.id === patch.estimateEntry.id)
          ? current.entries.map((entry) => entry.id === patch.estimateEntry.id ? patch.estimateEntry : entry)
          : [patch.estimateEntry, ...current.entries],
      }));
      return true;
    }
    if (patch.estimateDelete) {
      setSelected((current) => normalizeDetail({
        ...current,
        entries: current.entries.filter((entry) => entry.id !== patch.estimateDelete),
      }));
      return true;
    }
    if (patch.noteDelete) {
      const response = await fetch(`/api/dashboard/customers/${selected.id}/entries/${patch.noteDelete}`, { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) { setError(data.error || "Unable to delete note."); return false; }
      setSelected((current) => normalizeDetail({ ...current, entries: current.entries.filter((entry) => String(entry.id) !== String(patch.noteDelete)) }));
      return true;
    }
    if (patch.appointmentDelete) {
      const response = await fetch(`/api/dashboard/customers/${selected.id}/entries/${patch.appointmentDelete}`, { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) { setError(data.error || "Unable to cancel appointment."); return false; }
      setSelected((c) => normalizeDetail({ ...c, entries: c.entries.filter((e) => e.id !== patch.appointmentDelete) }));
      return true;
    }
    if (patch.reschedule) {
      const { id, ...changes } = patch.reschedule;
      const response = await fetch(
        `/api/dashboard/customers/${selected.id}/entries/${id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(changes),
        },
      );
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || "Unable to reschedule.");
        return false;
      }
      setSelected((c) =>
        normalizeDetail({
          ...c,
          entries: c.entries.map((e) => (e.id === id ? data.entry : e)),
        }),
      );
      return true;
    }
    const entry = entryFromPatch(patch);
    if (entry) {
      const response = await fetch(
        `/api/dashboard/customers/${selected.id}/entries`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(entry),
        },
      );
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || "Unable to save.");
        return false;
      }
      setSelected((c) =>
        normalizeDetail({ ...c, entries: [data.entry, ...(c.entries || [])] }),
      );
      return true;
    }
    const response = await fetch(`/api/dashboard/customers/${selected.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const data = await response.json();
    if (!response.ok) {
      setError(data.error || "Unable to save.");
      return;
    }
    setSelected((c) => normalizeDetail({ ...c, ...data.customer }));
    setCustomers((list) =>
      list.map((c) => (c.id === selected.id ? data.customer : c)),
    );
  }
  async function updateCustomerRow(customerId, patch) {
    setError("");
    const response = await fetch(`/api/dashboard/customers/${customerId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const data = await response.json();
    if (!response.ok) {
      const message = data.error || "Unable to save customer.";
      setError(message);
      throw new Error(message);
    }
    setCustomers((current) => current.map((customer) => customer.id === customerId ? { ...customer, ...data.customer, appointmentCount: data.customer.appointmentCount ?? customer.appointmentCount } : customer));
    return data.customer;
  }
  async function createCustomer(e) {
    e.preventDefault();
    setError("");
    const response = await fetch("/api/dashboard/customers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(draft),
    });
    const data = await response.json();
    if (!response.ok) {
      setError(data.error || "Unable to create customer.");
      return;
    }
    setCustomers((c) => [data.customer, ...c]);
    setModal(false);
    setDraft(emptyCustomer());
    await openCustomer(data.customer.id);
    setTab("Information");
  }
  async function removeSelected() {
    if (!selected) return;
    const response = await fetch(`/api/dashboard/customers/${selected.id}`, {
      method: "DELETE",
    });
    if (!response.ok) {
      setError("Unable to delete customer.");
      return;
    }
    setCustomers((c) => c.filter((x) => x.id !== selected.id));
    setSelected(null);
    syncCustomerLocation(null);
  }
  if (selected)
    return (
      <CustomerWorkspace
        customer={selected}
        canViewInvoices={canViewInvoices}
        tab={tab}
        setTab={setTab}
        onBack={() => { setSelected(null); syncCustomerLocation(null); }}
        onUpdate={updateSelected}
        onDelete={removeSelected}
        assignees={assignees}
        canViewGovernmentProjects={canViewGovernmentProjects}
        canManageGovernmentProjects={canManageGovernmentProjects}
      />
    );
  return (
    <div className="mx-auto max-w-[1500px] space-y-5">
      {error && (
        <p role="alert" className="text-sm font-medium text-rose-600">
          {error}
        </p>
      )}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <input
              className={`${input} pl-9`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search customers, jobs, email, phone, or address"
            />
          </div>
          <button
            className={`${button} border-[#D1B064] bg-[#D1B064] text-slate-950 hover:bg-[#c5a04b]`}
            onClick={() => setModal(true)}
          >
            <Plus className="h-4 w-4" />
            Add Job
          </button>
          <button
            className={`${button} ${filterOpen ? "border-[#D1B064] bg-[#FFF8E5]" : "border-slate-300 bg-white"}`}
            onClick={() => setFilterOpen((v) => !v)}
          >
            <Filter className="h-4 w-4" />
            Filters
            {(status || jobType) && (
              <span className="rounded-full bg-[#D1B064] px-2 text-xs">
                {Number(Boolean(status)) + Number(Boolean(jobType))}
              </span>
            )}
          </button>
          <OrganizationConnections enabled />
          <div className="flex rounded-lg border border-slate-300 p-1">
            <button
              aria-label="Card view"
              className={`rounded p-2 ${view === "cards" ? "bg-[#D1B064] text-slate-950 shadow-sm" : "text-slate-500 hover:bg-slate-100"}`}
              onClick={() => setView("cards")}
            >
              <Grid2X2 className="h-4 w-4" />
            </button>
            <button
              aria-label="Row view"
              className={`rounded p-2 ${view === "rows" ? "bg-[#D1B064] text-slate-950 shadow-sm" : "text-slate-500 hover:bg-slate-100"}`}
              onClick={() => setView("rows")}
            >
              <LayoutList className="h-4 w-4" />
            </button>
          </div>
        </div>
        {filterOpen && (
          <div className="grid gap-3 border-b border-slate-200 bg-slate-50 p-4 sm:grid-cols-3">
            <Select
              value={status}
              onChange={setStatus}
              label="Job status"
              options={STATUSES}
            />
            <Select
              value={jobType}
              onChange={setJobType}
              label="Job type"
              options={JOB_TYPES}
            />
            <button
              className={`${button} mt-auto border-slate-300 bg-white`}
              onClick={() => {
                setStatus("");
                setJobType("");
              }}
            >
              Clear filters
            </button>
          </div>
        )}
        <div className="p-4">
          {!loading && !pageFailed && filtered.length === 0 ? (
            <Empty
              icon={Users}
              title="No customers found"
              text="Try changing the filters or create a new homeowner job."
              action={
                <button
                  className={`${button} mt-4 border-[#D1B064] bg-[#D1B064]`}
                  onClick={() => setModal(true)}
                >
                  <Plus className="h-4 w-4" />
                  Add job
                </button>
              }
            />
          ) : view === "cards" ? (
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {filtered.map((c) => (
                <CustomerCard
                  key={c.id}
                  customer={c}
                  onClick={() => openCustomer(c.id)}
                />
              ))}
              {loading && Array.from({ length: 12 }, (_, index) => (
                <div key={`loading-${index}`} aria-hidden="true" className="customer-shimmer min-h-[440px] border border-slate-200 border-b-4 bg-slate-50 px-7 pt-8">
                  <div className="h-7 w-3/4 rounded bg-slate-200" />
                  <div className="mt-6 h-4 w-1/2 rounded bg-slate-200" />
                  <div className="mt-2 h-4 w-2/3 rounded bg-slate-200" />
                </div>
              ))}
            </div>
          ) : (
            <CustomerRows
              customers={filtered}
              loading={loading}
              assignees={assignees}
              canManageGovernmentProjects={canManageGovernmentProjects}
              onClick={openCustomer}
              onSave={updateCustomerRow}
              onDelete={async id=>{
                const response=await fetch(`/api/dashboard/customers/${id}`,{method:'DELETE'});
                if(!response.ok)throw Error('Unable to delete Customer.');
                setCustomers(rows=>rows.filter(row=>row.id!==id));
              }}
            />
          )}
          {loading && <span role="status" className="sr-only">Loading customers…</span>}
          {(hasMore || pageFailed) && !loading && (
            <button ref={sentinel} type="button" className={`${button} mt-4`} onClick={() => loadMore.current?.()}>
              {pageFailed ? "Retry loading customers" : "Load more customers"}
            </button>
          )}
        </div>
      </section>
      {modal && (
        <>
          <NewCustomerModal
            draft={draft}
            setDraft={setDraft}
            onClose={() => setModal(false)}
            onSubmit={createCustomer}
            assignees={assignees}
            canViewGovernmentProjects={canManageGovernmentProjects}
          />
          {!draft.customerSameAddress && (
            <CustomerAddressOverlay draft={draft} setDraft={setDraft} />
          )}
        </>
      )}
    </div>
  );
}

function appointmentParts(value, timeZone) {
  if (!value) return { date: "", time: "" };
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "UTC", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(value)).filter((p) => p.type !== "literal").map((p) => [p.type, p.value]));
    return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
  } catch { return { date: String(value).slice(0, 10), time: String(value).slice(11, 16) }; }
}

function normalizeDetail(customer) {
  const entries = customer.entries || [];
  return {
    ...customer,
    entries,
    appointments: entries
      .filter((x) => x.type === "appointment")
      .map((x) => ({
        id: x.id,
        title: x.title,
        ...appointmentParts(x.startsAt, x.metadata?.timezone),
        startsAt: x.startsAt,
        endsAt: x.endsAt,
        body: x.body,
        status: x.status,
        assignee: x.assignee,
        metadata: x.metadata || {},
      })),
    notes: entries
      .filter(
        (x) =>
          x.type === "note" &&
          x.status !== "Archived" &&
          x.metadata?.archived !== true &&
          !x.metadata?.presentation &&
          !x.metadata?.estimate,
      )
      .map((x) => ({ id: x.id, text: x.body, salesRecordingId: x.metadata?.salesRecordingId, hasMeetingAudio: x.metadata?.hasMeetingAudio, createdAt: x.createdAt, createdByUserId: x.createdByUserId })),
    folders: entries.filter((x) => x.type === "file" && x.kind === "photo" && x.status !== "Archived" && x.metadata?.archived !== true),
    documents: entries.filter((x) => x.type === "file" && x.kind !== "photo" && x.status !== "Archived" && x.metadata?.archived !== true),
  };
}
function entryFromPatch(patch) {
  if (patch.measurementLink)
    return {
      type: "measurement_link",
      kind: patch.measurementLink.kind,
      title: patch.measurementLink.title,
      status: patch.measurementLink.status,
      metadata: {
        measurementId: patch.measurementLink.measurementId,
        propertyLabel: patch.measurementLink.propertyLabel,
        captureType: patch.measurementLink.captureType,
        importMode: patch.measurementLink.importMode,
        level: patch.measurementLink.level,
        location: patch.measurementLink.location,
        category: patch.measurementLink.category,
      },
    };
  if (patch.presentation)
    return {
      type: "note",
      title: patch.presentation.title,
      body: "Saved customer presentation",
      metadata: { ...patch.presentation, presentation: true },
    };
  if (patch.appointments) {
    const a = patch.appointments.at(-1);
    return {
      type: "appointment",
      title: a.title,
      status: a.status,
      startsAt: a.date ? `${a.date}T${a.time || "09:00"}:00` : null,
      endsAt: a.endsAt || null,
      body: a.body || "",
      assignee: a.assignee,
      metadata: a.metadata || {},
    };
  }
  if (patch.notes) {
    const n = patch.notes[0];
    return { type: "note", body: n.text };
  }
  if (patch.invite)
    return {
      type: "photo_invite",
      title: patch.invite.title || "Photo upload invitation",
      folderId: patch.invite.folderId || null,
      metadata: {
        token: patch.invite.token,
        expiresAt: patch.invite.expiresAt,
      },
    };
  if (patch.newFolder)
    return {
      type: "folder",
      title: patch.newFolder,
      name: patch.newFolder,
      kind: patch.folderKind || "photo",
    };
  if (patch.folders) {
    const f = patch.folders.at(-1);
    return {
      type: f.entryType || "file",
      name: f.name,
      title: f.name,
      kind: "photo",
      mimeType: f.contentType || f.type || "",
      sizeBytes: f.size || 0,
      storageKey: f.url || "",
      folderId: f.folderId || null,
      metadata: {
        pathname: f.pathname || "",
        downloadUrl: f.downloadUrl || "",
      },
    };
  }
  if (patch.documents) {
    const f = patch.documents.at(-1);
    return {
      type: "file",
      name: f.name,
      title: f.name,
      kind: f.kind || "job_document",
      mimeType: f.contentType || f.type || "",
      sizeBytes: f.size || 0,
      storageKey: f.url || "",
      folderId: f.folderId || null,
      metadata: {
        pathname: f.pathname || "",
        downloadUrl: f.downloadUrl || "",
      },
    };
  }
  return null;
}

function Metric({ label, value }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </p>
      <p className="mt-2 text-2xl font-semibold text-slate-950">{value}</p>
    </div>
  );
}
function Status({ value }) {
  return (
    <span className="inline-flex rounded-full border border-[#D1B064]/50 bg-[#FFF8E5] px-2.5 py-1 text-xs font-semibold text-[#765513]">
      {value}
    </span>
  );
}
function GovernmentRibbon({ compact = false }) {
  return (
    <span
      data-testid="government-project-ribbon"
      className={`government-project-ribbon pointer-events-none absolute z-10 block rotate-45 bg-blue-500 text-center font-bold text-white shadow-sm ${compact ? "-right-8 top-3 w-28 py-0.5 text-[8px]" : "-right-12 top-6 w-40 py-1 text-[10px]"}`}
    >
      Government
    </span>
  );
}
function CustomerCard({ customer, onClick }) {
  const updatedAt = customer.updatedAt || customer.createdAt;
  const governmentProject = (customer.labels || []).includes(GOVERNMENT_PROJECT_LABEL);
  return (
    <button
      onClick={onClick}
      className="group relative flex min-h-[440px] flex-col overflow-hidden border border-slate-200 border-b-4 border-b-[#D1B064] bg-white px-7 pb-4 pt-8 text-left shadow-[0_8px_24px_rgba(15,23,42,.08)] transition hover:-translate-y-0.5 hover:border-[#D1B064] hover:shadow-[0_12px_30px_rgba(15,23,42,.13)]"
    >
      {governmentProject ? <GovernmentRibbon /> : null}
      {/* <span
        className={`absolute right-6 h-3.5 w-3.5 rounded-full border-2 border-[#D1B064] bg-[#FFF1C9] ${governmentProject ? "top-16" : "top-6"}`}
        title={customer.status}
        aria-label={`Status: ${customer.status}`}
      /> */}
      <h3 className="max-w-[85%] text-[27px] font-normal leading-[1.15] tracking-tight text-slate-800">
        {customer.name}
      </h3>
      <div className="mt-6 space-y-0.5 text-[15px] leading-snug text-slate-700">
        <p>{customer.phone || "No phone"}</p>
        <p className="truncate" title={customer.email}>{customer.email || "No email"}</p>
        <p className="text-sm">{customer.jobType || customer.jobName || "Job type needed"}</p>
      </div>
      <div className="mt-5 border-t border-slate-200 pt-5">
        <p className="text-sm font-bold uppercase text-slate-400">Price</p>
        <p className="mt-1 text-base text-slate-800">{customer.sourceDisplayedPrice != null ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(customer.sourceDisplayedPrice) : 'Not estimated'}</p>
        <p className="mt-4 text-sm font-bold uppercase text-slate-400">Appointment</p>
        <p className="mt-1 text-base text-slate-800">{Number(customer.appointmentCount || 0) ? `${customer.appointmentCount} scheduled` : "No Appt."}</p>
      </div>
      <div className="mt-5 border-t border-slate-200 pt-5">
        <p className="text-sm font-bold uppercase text-slate-400">Sales rep.</p>
        <p className="mt-1 text-base text-slate-800">{customer.assignee || "Unassigned"}</p>
      </div>
      <div className="mt-auto flex items-end justify-between gap-3 pt-8 text-[11px] font-bold uppercase text-slate-400">
        <span>Updated: {updatedAt ? new Date(updatedAt).toLocaleString([], { month: "numeric", day: "numeric", year: "2-digit", hour: "numeric", minute: "2-digit" }) : "Unknown"}</span>
        <span className="shrink-0 text-[#8A681E] opacity-0 transition group-hover:opacity-100">Open →</span>
      </div>
    </button>
  );
}
function InlineCustomerCell({ value, onSave, type = "text", options = [], placeholder = "—", disabled = false, ariaLabel }) {
  const normalizedValue = type === "toggle" ? Boolean(value) : String(value ?? "");
  const [draftValue, setDraftValue] = useState(normalizedValue);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => setDraftValue(normalizedValue), [normalizedValue]);

  async function save(nextValue = draftValue) {
    if (disabled || nextValue === normalizedValue || saving) return;
    setSaving(true);
    setFailed(false);
    try {
      await onSave(nextValue);
    } catch {
      setDraftValue(normalizedValue);
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  const sharedClass = `min-h-9 w-full min-w-[120px] rounded-md border bg-transparent px-2 text-sm outline-none transition hover:bg-white focus:bg-white focus:ring-2 ${failed ? "border-rose-300 focus:ring-rose-200" : "border-transparent hover:border-slate-200 focus:border-[#D1B064] focus:ring-[#D1B064]/20"} ${disabled ? "cursor-not-allowed opacity-60" : ""}`;
  if (type === "select") return (
    <span className="relative block">
      <SiteSelect aria-label={ariaLabel} disabled={disabled || saving} className={`${sharedClass} appearance-none pr-7`} value={draftValue} onChange={(event) => { setDraftValue(event.target.value); save(event.target.value); }}>
        <option value="">{placeholder}</option>
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </SiteSelect>
      {saving ? <Loader2 className="pointer-events-none absolute right-2 top-2.5 h-4 w-4 animate-spin text-[#A77A21]" /> : <ChevronDown className="pointer-events-none absolute right-2 top-2.5 h-4 w-4 text-slate-400" />}
    </span>
  );
  if (type === "toggle") return (
    <button type="button" role="switch" aria-label={ariaLabel} aria-checked={draftValue} disabled={disabled || saving} onClick={() => { const next = !draftValue; setDraftValue(next); save(next); }} className={`relative h-6 w-11 rounded-full transition ${draftValue ? "bg-[#D1B064]" : "bg-slate-300"} ${disabled ? "cursor-not-allowed opacity-60" : ""}`}>
      <span className={`absolute top-1 h-4 w-4 rounded-full bg-white shadow transition ${draftValue ? "left-6" : "left-1"}`} />
      {saving ? <Loader2 className="absolute -right-5 top-1 h-4 w-4 animate-spin text-[#A77A21]" /> : null}
    </button>
  );
  return (
    <span className="relative block">
      <DateInput aria-label={ariaLabel} disabled={disabled || saving} type={type} className={`${sharedClass} ${saving ? "pr-7" : ""}`} value={draftValue} placeholder={placeholder} onChange={(event) => setDraftValue(event.target.value)} onBlur={() => save()} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); if (event.key === "Escape") { setDraftValue(normalizedValue); event.currentTarget.blur(); } }} />
      {saving ? <Loader2 className="pointer-events-none absolute right-2 top-2.5 h-4 w-4 animate-spin text-[#A77A21]" /> : null}
    </span>
  );
}

function CustomerRows({ customers, loading, assignees = [], canManageGovernmentProjects = false, onClick, onSave, onDelete }) {
  const selection=useTableSelection(customers.map(customer=>customer.id));
  const [operation,setOperation]=useState(null),[busy,setBusy]=useState(false),[bulkError,setBulkError]=useState('');
  const [status,setStatus]=useState(STATUSES[0]);
  const table=useRef(null);
  async function apply(){
    setBusy(true);
    setBulkError('');
    let failures=0;
    for(const id of operation.ids){
      try{await (operation.type==='delete'?onDelete(id):onSave(id,{status}));}catch{failures++;}
    }
    if(failures)setBulkError(`${failures} Customer updates failed.`);
    else pulse(table.current);
    selection.clear();
    setOperation(null);
    setBusy(false);
  }
  const targets=selection.menu?.targets || [];
  const editable=targets.every(id=>canManageGovernmentProjects || !customers.find(c=>c.id===id)?.labels?.includes(GOVERNMENT_PROJECT_LABEL));
  const assigneeOptions = [...new Set(assignees.map((person) => person.name).filter(Boolean))];
  const columns = ["Customer", "Job", "Status", "Type", "Assigned", "Phone", "Phone type", "Organization", "Source", "Street address", "City", "State", "ZIP", "Mailing same", "Labels", "Appointments", "Updated", ""];
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200" onPointerDown={ripplePress}>
      {bulkError && <p role="alert" className="px-3 py-2 text-sm text-rose-700">{bulkError}</p>}
      {selection.visible.length>0 && <button type="button" className="px-3 py-2 text-sm" onClick={event=>selection.context(event,selection.visible[0])}><WorkCount value={selection.visible.length}/> selected · Actions</button>}
      <TableActions selection={selection} actions={[
        {label:'Open Customer',disabled:targets.length!==1,run:ids=>onClick(ids[0])},
        {label:'Change status',disabled:!editable || busy,run:ids=>setOperation({type:'status',ids})},
        {label:'Delete selected Customers',disabled:!editable || busy,run:ids=>setOperation({type:'delete',ids})},
      ]}/>
      {operation?.type==='delete' && <CustomerActionModal title={operation.ids.length===1?"Delete this Customer?":`Delete ${operation.ids.length} Customers?`} description="This permanently removes the selected Customer records and their files and entries." confirmLabel="Delete Customers" destructive busy={busy} onClose={()=>setOperation(null)} onConfirm={apply}/>}
      {operation?.type==='status' && <div className="flex items-center gap-2 border-b px-3 py-2"><label>New status <select value={status} onChange={event=>setStatus(event.target.value)}>{STATUSES.map(value=><option key={value}>{value}</option>)}</select></label><button type="button" disabled={busy} onClick={apply}>Apply</button><button type="button" disabled={busy} onClick={()=>setOperation(null)}>Cancel</button></div>}
      <p className="border-b bg-[#FFF8E5] px-3 py-2 text-xs font-medium text-[#765513]">Click any editable cell to update it. Text saves on Enter or when you leave the cell; dropdowns and toggles save immediately.</p>
      <table ref={table} className="min-w-[2450px] text-left text-sm">
        <thead className="sticky top-0 z-10 bg-slate-50">
          <tr className="border-b text-xs uppercase tracking-wider text-slate-500">
            <th aria-label="Selection"/>
            {columns.map((h, index) => (
              <th className="whitespace-nowrap px-3 py-3" key={`${h}-${index}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {customers.map((c) => {
            const governmentProject = (c.labels || []).includes(GOVERNMENT_PROJECT_LABEL);
            const readOnly = governmentProject && !canManageGovernmentProjects;
            const save = (field, transform = (next) => next) => (next) => onSave(c.id, { [field]: transform(next) });
            return (
            <tr
              key={c.id}
              {...selection.row(c.id)}
              className="border-b border-slate-100 hover:bg-slate-50"
            >
              <td className="px-2"><input type="checkbox" aria-label={`Select ${c.name}`} checked={selection.visible.includes(c.id)} onChange={()=>selection.toggle(c.id)}/></td>
              <td className={`relative min-w-[230px] overflow-hidden py-2 pl-2 ${governmentProject ? "pr-12" : "pr-2"}`}>
                {governmentProject ? <GovernmentRibbon compact /> : null}
                <InlineCustomerCell ariaLabel={`Customer name for ${c.name}`} value={c.name} disabled={readOnly} onSave={save("name")} />
                <InlineCustomerCell ariaLabel={`Email for ${c.name}`} type="email" value={c.email} placeholder="No email" disabled={readOnly} onSave={save("email")} />
              </td>
              <td className="min-w-[190px] px-2 py-2"><InlineCustomerCell ariaLabel={`Job name for ${c.name}`} value={c.jobName} disabled={readOnly} onSave={save("jobName")} /></td>
              <td className="min-w-[170px] px-2 py-2"><InlineCustomerCell ariaLabel={`Status for ${c.name}`} type="select" value={c.status} options={STATUSES} disabled={readOnly} onSave={save("status")} /></td>
              <td className="min-w-[180px] px-2 py-2"><InlineCustomerCell ariaLabel={`Job type for ${c.name}`} type="select" value={c.jobType} options={JOB_TYPES} disabled={readOnly} onSave={save("jobType")} /></td>
              <td className="min-w-[170px] px-2 py-2"><InlineCustomerCell ariaLabel={`Assignee for ${c.name}`} type="select" value={c.assignee} options={assigneeOptions} placeholder="Unassigned" disabled={readOnly} onSave={save("assignee")} /></td>
              <td className="min-w-[155px] px-2 py-2"><InlineCustomerCell ariaLabel={`Phone for ${c.name}`} type="tel" value={c.phone} placeholder="No phone" disabled={readOnly} onSave={save("phone")} /></td>
              <td className="min-w-[130px] px-2 py-2"><InlineCustomerCell ariaLabel={`Phone type for ${c.name}`} type="select" value={c.phoneType} options={["Mobile", "Home", "Work", "Other"]} disabled={readOnly} onSave={save("phoneType")} /></td>
              <td className="min-w-[160px] px-2 py-2"><InlineCustomerCell ariaLabel={`Organization for ${c.name}`} value={c.organization} disabled={readOnly} onSave={save("organization")} /></td>
              <td className="min-w-[150px] px-2 py-2"><InlineCustomerCell ariaLabel={`Source for ${c.name}`} value={c.source} disabled={readOnly} onSave={save("source")} /></td>
              <td className="min-w-[210px] px-2 py-2"><InlineCustomerCell ariaLabel={`Street address for ${c.name}`} value={c.address1} disabled={readOnly} onSave={save("address1")} /></td>
              <td className="min-w-[140px] px-2 py-2"><InlineCustomerCell ariaLabel={`City for ${c.name}`} value={c.city} disabled={readOnly} onSave={save("city")} /></td>
              <td className="min-w-[100px] px-2 py-2"><InlineCustomerCell ariaLabel={`State for ${c.name}`} value={c.state} disabled={readOnly} onSave={save("state")} /></td>
              <td className="min-w-[110px] px-2 py-2"><InlineCustomerCell ariaLabel={`Postal code for ${c.name}`} value={c.postalCode} disabled={readOnly} onSave={save("postalCode")} /></td>
              <td className="px-5 py-2 text-center"><InlineCustomerCell ariaLabel={`Customer mailing address matches property for ${c.name}`} type="toggle" value={c.customerSameAddress} disabled={readOnly} onSave={save("customerSameAddress", Boolean)} /></td>
              <td className="min-w-[210px] px-2 py-2"><InlineCustomerCell ariaLabel={`Labels for ${c.name}`} value={(c.labels || []).join(", ")} placeholder="No labels" disabled={readOnly} onSave={save("labels", (next) => [...new Set(String(next).split(",").map((label) => label.trim()).filter(Boolean))])} /></td>
              <td className="px-3 py-2 text-center font-semibold text-slate-600">{Number(c.appointmentCount || 0)}</td>
              <td className="min-w-[160px] px-3 py-2 text-xs text-slate-500">{c.updatedAt ? new Date(c.updatedAt).toLocaleString() : "—"}</td>
              <td className="sticky right-0 bg-white px-3 group-hover:bg-slate-50">
                <button
                  className={`${button} border-slate-300 bg-white`}
                  onClick={() => onClick(c.id)}
                >
                  Open
                </button>
              </td>
            </tr>
          )})}
          {loading && Array.from({ length: 12 }, (_, index) => (
            <tr key={`loading-${index}`} aria-hidden="true" className="h-16 border-b">
              <td colSpan={columns.length + 1} className="customer-shimmer bg-slate-50" />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Select({ label, value, onChange, options, required = false }) {
  const optionLabel = (option) => String(option).includes("_") || String(option) === String(option).toLowerCase()
    ? String(option).replaceAll("_", " ").replace(/\b\w/g, (char) => char.toUpperCase())
    : option;
  return (
    <label className="block text-xs font-semibold text-slate-600">
      {label}
      <span className="relative mt-1 block">
        <SiteSelect
          className={`${input} appearance-none pr-9`}
          value={value}
          required={required}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">Select…</option>
          {options.map((o) => (
            <option key={o} value={o}>{optionLabel(o)}</option>
          ))}
        </SiteSelect>
        <ChevronDown className="pointer-events-none absolute right-3 top-3 h-4 w-4 text-slate-400" />
      </span>
    </label>
  );
}
function AssigneePicker({ employees = [], value = [], onChange }) {
  const selected = (Array.isArray(value) ? value : []).map(String);
  return (
    <fieldset className="sm:col-span-2">
      <legend className="text-xs font-semibold text-slate-600">Assigned employees</legend>
      <div className="mt-1 grid gap-2 rounded-lg border border-slate-300 bg-white p-3 sm:grid-cols-2">
        {employees.length ? employees.map((employee) => {
          const id = String(employee.id);
          return (
            <label key={id} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-slate-700 hover:bg-slate-50">
              <input
                type="checkbox"
                checked={selected.includes(id)}
                onChange={(event) => onChange(event.target.checked ? [...selected, id] : selected.filter((item) => item !== id))}
              />
              <span><b>{employee.name}</b>{employee.email ? <span className="block text-xs text-slate-500">{employee.email}</span> : null}</span>
            </label>
          );
        }) : <p className="text-sm text-slate-500">No active employees are available.</p>}
      </div>
    </fieldset>
  );
}
function Field({
  label,
  value,
  onChange,
  type = "text",
  required = false,
  placeholder = "",
}) {
  return (
    <label className="block text-xs font-semibold text-slate-600">
      {label}
      <DateInput
        className={`${input} mt-1`}
        type={type}
        required={required}
        value={value || ""}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
function NewCustomerModal({ draft, setDraft, onClose, onSubmit, assignees = [], canViewGovernmentProjects = false }) {
  const [confirmGovernment, setConfirmGovernment] = useState(false);
  const set = (k, v) => setDraft((d) => ({ ...d, [k]: v }));
  const governmentProject = (draft.labels || []).includes(GOVERNMENT_PROJECT_LABEL);
  const valid = Boolean(
    draft.address1 && draft.city && draft.state && draft.postalCode,
  );
  return (
    <Modal wide onClose={onClose}>
      <form onSubmit={onSubmit}>
        <header className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[.16em] text-[#A77A21]">
              New homeowner job
            </p>
            <h2 className="text-xl font-semibold">Add customer</h2>
          </div>
          <button
            type="button"
            className="rounded-lg p-2 hover:bg-slate-100"
            onClick={onClose}
          >
            <X className="h-5 w-5" />
          </button>
        </header>
        <div className="grid gap-7 p-6 lg:grid-cols-[1fr_320px]">
          <div className="space-y-7">
            <FormSection title="Customer details">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="Customer's name"
                  required
                  value={draft.name}
                  onChange={(v) => set("name", v)}
                />
                <Field
                  label="Email address"
                  type="email"
                  value={draft.email}
                  onChange={(v) => set("email", v)}
                />
                <Field
                  label="Phone number"
                  type="tel"
                  value={draft.phone}
                  onChange={(v) => set("phone", v)}
                />
                <Select
                  label="Type"
                  value={draft.phoneType}
                  onChange={(v) => set("phoneType", v)}
                  options={["Mobile", "Home", "Work"]}
                />
                <label className="sm:col-span-2 text-xs font-semibold text-slate-600">
                  Description
                  <textarea
                    className={`${input} mt-1 h-20 py-2`}
                    value={draft.description}
                    onChange={(e) => set("description", e.target.value)}
                  />
                </label>
              </div>
            </FormSection>
            <FormSection title="Job details">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="Job name"
                  required
                  value={draft.jobName}
                  onChange={(v) => set("jobName", v)}
                />
                <Select
                  label="Job status"
                  required
                  value={draft.status}
                  onChange={(v) => set("status", v)}
                  options={STATUSES}
                />
                <Field
                  label="Organization"
                  value={draft.organization}
                  onChange={(v) => set("organization", v)}
                />
                <AssigneePicker
                  employees={assignees}
                  value={draft.assignedUserIds}
                  onChange={(assignedUserIds) => setDraft((current) => ({
                    ...current,
                    assignedUserIds,
                    assignee: assignees.filter((employee) => assignedUserIds.includes(String(employee.id))).map((employee) => employee.name).join(", "),
                  }))}
                />
                <Select
                  label="Lead source"
                  value={draft.source}
                  onChange={(v) => set("source", v)}
                  options={[
                    "Manual",
                    "Website",
                    "Referral",
                    "Google",
                    "Facebook",
                    "Home show",
                    "Lead conversion",
                    "Other",
                  ]}
                />
                <TradeSelect
                  label="Trades"
                  required
                  value={draft.jobType}
                  onChange={(v) => set("jobType", v)}
                  options={JOB_TYPES}
                />
                <label className="text-xs font-semibold text-slate-600">
                  Installers required
                  <input
                    className={`${input} mt-1`}
                    type="number"
                    min="1"
                    max="30"
                    value={draft.requiredWorkers}
                    onChange={(event) => set("requiredWorkers", Number(event.target.value))}
                  />
                </label>
                {canViewGovernmentProjects ? <label className="sm:col-span-2 flex items-center gap-3 rounded-lg border border-slate-300 bg-slate-50 px-3 py-3 text-sm font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={governmentProject}
                    disabled={governmentProject}
                    onChange={(event) => { if (event.target.checked) setConfirmGovernment(true); }}
                  />
                  Government project
                  <span className="font-normal text-slate-500">Only labeled customers feed BidOps.</span>
                </label> : null}
              </div>
            </FormSection>
            <FormSection title="Job address">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Field
                    label="Address 1"
                    value={draft.address1}
                    onChange={(v) => set("address1", v)}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Field
                    label="Address 2"
                    value={draft.address2}
                    onChange={(v) => set("address2", v)}
                  />
                </div>
                <Field
                  label="City"
                  value={draft.city}
                  onChange={(v) => set("city", v)}
                />
                <Field
                  label="State"
                  value={draft.state}
                  onChange={(v) => set("state", v)}
                />
                <Field
                  label="Postal code"
                  value={draft.postalCode}
                  onChange={(v) => set("postalCode", v)}
                />
                <Field
                  label="Country"
                  value={draft.country}
                  onChange={(v) => set("country", v)}
                />
              </div>
            </FormSection>
          </div>
          <aside className="lg:sticky lg:top-24 lg:self-start">
            <div className="overflow-hidden rounded-xl border border-slate-200">
              <div className="h-52 bg-slate-100">
                {valid ? (
                  <iframe
                    title="Job address map"
                    className="h-full w-full border-0"
                    loading="lazy"
                    referrerPolicy="no-referrer-when-downgrade"
                    src={`https://maps.google.com/maps?q=${encodeURIComponent(address(draft))}&z=16&output=embed`}
                  />
                ) : (
                  <div className="flex h-full items-center justify-center p-6 text-center">
                    <div>
                      <MapPin className="mx-auto h-8 w-8 text-slate-400" />
                      <p className="mt-3 font-semibold">No valid address</p>
                      <p className="mt-1 text-sm text-slate-500">
                        Enter a valid address to generate a map.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>
            {valid && (
              <a
                className="mt-3 inline-flex text-sm font-semibold text-[#8A681E] underline"
                target="_blank"
                rel="noreferrer"
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address(draft))}`}
              >
                Open in Google Maps
              </a>
            )}
            <label className="mt-4 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={draft.customerSameAddress}
                onChange={(e) => set("customerSameAddress", e.target.checked)}
              />
              Use job address for customer
            </label>
          </aside>
        </div>
        <footer className="sticky bottom-0 flex justify-end gap-3 border-t bg-white px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className={`${button} border-slate-300 bg-white`}
          >
            Cancel
          </button>
          <button className={`${button} border-[#D1B064] bg-[#D1B064]`}>
            <Check className="h-4 w-4" />
            Create customer & job
          </button>
        </footer>
      </form>
      {confirmGovernment ? (
        <GovernmentProjectConfirmation
          onCancel={() => setConfirmGovernment(false)}
          onConfirm={() => {
            set("labels", [...new Set([...(draft.labels || []), GOVERNMENT_PROJECT_LABEL])]);
            setConfirmGovernment(false);
          }}
        />
      ) : null}
    </Modal>
  );
}
function FormSection({ title, children }) {
  return (
    <section>
      <h3 className="mb-4 border-b border-slate-200 pb-2 text-sm font-bold uppercase tracking-wider text-slate-950">
        {title}
      </h3>
      {children}
    </section>
  );
}
function CustomerAddressOverlay({ draft, setDraft }) {
  const [open, setOpen] = useState(true),
    value = draft.customerAddress || {};
  const set = (key, next) =>
    setDraft((current) => ({
      ...current,
      customerAddress: { ...(current.customerAddress || {}), [key]: next },
    }));
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-6 right-6 z-[60] rounded-full border border-[#D1B064] bg-[#FFF8E5] px-4 py-3 text-sm font-semibold text-[#765513] shadow-lg"
      >
        Edit customer address
      </button>
    );
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/45 p-4">
      <section className="w-full max-w-xl rounded-2xl bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[.16em] text-[#A77A21]">
              Customer address
            </p>
            <h3 className="mt-1 text-xl font-semibold">
              Enter the homeowner mailing address
            </h3>
            <p className="mt-1 text-sm text-slate-500">
              This address is stored separately from the job property.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg p-2 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field
              label="Address 1"
              value={value.address1 || ""}
              onChange={(v) => set("address1", v)}
            />
          </div>
          <div className="sm:col-span-2">
            <Field
              label="Address 2"
              value={value.address2 || ""}
              onChange={(v) => set("address2", v)}
            />
          </div>
          <Field
            label="City"
            value={value.city || ""}
            onChange={(v) => set("city", v)}
          />
          <Field
            label="State"
            value={value.state || draft.state || ""}
            onChange={(v) => set("state", v)}
          />
          <Field
            label="Postal code"
            value={value.postalCode || ""}
            onChange={(v) => set("postalCode", v)}
          />
          <Field
            label="Country"
            value={value.country || draft.country || "United States"}
            onChange={(v) => set("country", v)}
          />
        </div>
        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className={`${button} border-[#D1B064] bg-[#D1B064]`}
          >
            <Check className="h-4 w-4" />
            Use separate address
          </button>
        </div>
      </section>
    </div>
  );
}

function CustomerWorkspace({
  customer,
  tab,
  setTab,
  onBack,
  onUpdate,
  onDelete,
  assignees,
  canViewGovernmentProjects,
  canManageGovernmentProjects,
  canViewInvoices,
}) {
  const [emailOpen, setEmailOpen] = useState(false);
  const emailDocuments = customerEmailDocuments(customer, tab);
  return (
    <div className="mx-auto max-w-[1500px] space-y-5">
      <div className="flex flex-col gap-4">
        <button
          className="inline-flex w-fit items-center gap-2 text-sm font-semibold text-slate-600 hover:text-slate-950"
          onClick={onBack}
        >
          <ArrowLeft className="h-4 w-4" />
          All customers
        </button>
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
          <div className="flex gap-4">
            <img
              src="/images/customer-avatar.webp"
              alt=""
              className="h-14 w-14 rounded-full border border-slate-200 object-cover"
            />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <RelationshipPopover type="customer" id={String(customer.id)}>
                  <h1 className="text-2xl font-semibold text-slate-950">{customer.name}</h1>
                </RelationshipPopover>
                <Status value={customer.status} />
              </div>
              <p className="mt-1 text-sm font-medium text-slate-700">
                {customer.jobName} · {customer.jobType}
              </p>
              <p className="mt-1 text-sm text-slate-500">{address(customer)}</p>
            </div>
          </div>
          <div className="flex gap-2">
            {canViewInvoices && <InvoiceLauncher customerId={String(customer.id)} className={`${button} border-[#D1B064] bg-[#FFF8E5] text-[#765513]`} />}
            {emailDocuments ? <button type="button" className={`${button} border-slate-300 bg-white`} disabled={!emailDocuments.length} title={emailDocuments.length ? "Compose an email with the current PDF attached" : "Add a PDF to email it"} onClick={()=>setEmailOpen("email")}><FileText className="h-4 w-4"/>Email {tab === "Documents" || tab === "Signatures" ? "PDF" : tab}</button> : <a className={`${button} border-slate-300 bg-white`} href={`mailto:${customer.email}`}><ExternalLink className="h-4 w-4"/>Email</a>}
            {emailDocuments ? <button type="button" className={`${button} border-slate-300 bg-white`} disabled={!emailDocuments.length} onClick={()=>setEmailOpen("sms")}>Text PDF</button> : null}
            <button
              type="button"
              className={`${button} border-[#D1B064] bg-[#FFF8E5] text-[#765513] hover:bg-[#F7EAC2]`}
              onClick={() => {
                const params = new URLSearchParams({
                  tab: "communications",
                  callPhone: customer.phone || "",
                  callName: customer.name || "Customer",
                });
                window.location.assign(`/dashboard?${params.toString()}`);
              }}
              disabled={!customer.phone}
              title={customer.phone ? `Call ${customer.phone}` : "No phone number available"}
            >
              <Phone className="h-4 w-4" />
              Call
            </button>
            <button
              className={`${button} border-rose-200 bg-white text-rose-700`}
              onClick={() =>
                confirm("Delete this customer and job?") && onDelete()
              }
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
      {emailOpen && emailDocuments?.length ? <CustomerDocumentEmail key={`${customer.id}-${tab}-${emailOpen}`} channel={emailOpen} customer={customer} documents={emailDocuments} onClose={()=>setEmailOpen(false)}/> : null}
      <div className="grid items-start gap-5 lg:grid-cols-[250px_minmax(0,1fr)]">
        <nav className="rounded-2xl border border-slate-200 bg-white p-2 shadow-sm lg:sticky lg:top-4">
          {CUSTOMER_NAVIGATION.map((group, groupIndex) => (
            <div
              key={group.label || "customer"}
              className={groupIndex ? "mt-4 border-t border-slate-200 pt-4" : ""}
            >
              {group.label ? (
                <p className="px-3 pb-2 text-[10px] font-bold uppercase tracking-[.16em] text-slate-500">
                  {group.label}
                </p>
              ) : null}
              <div className="space-y-1">
                {group.items.filter(([label]) => label !== "Invoices" || canViewInvoices).map(([label, Icon]) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => setTab(label)}
                    className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left text-sm font-semibold transition ${tab === label ? "border-[#D1B064] bg-[#FFF8E5] text-[#765513]" : "border-transparent text-slate-600 hover:border-slate-200 hover:bg-slate-50 hover:text-slate-950"}`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </nav>
        <main className="min-w-0">
          <Detail customer={customer} tab={tab} onUpdate={onUpdate} assignees={assignees} canViewGovernmentProjects={canManageGovernmentProjects} />
        </main>
      </div>
    </div>
  );
}

function Detail({ customer, tab, onUpdate, assignees, canViewGovernmentProjects }) {
  if (tab === "Information")
    return <Info customer={customer} onUpdate={onUpdate} assignees={assignees} canViewGovernmentProjects={canViewGovernmentProjects} />;
  if (tab === "Tools") return <Tools customer={customer} />;
  if (tab === "Appointments")
    return <Appointments customer={customer} onUpdate={onUpdate} />;
  if (tab === "Installers") return <CustomerInstallers customer={customer} />;
  if (tab === "Notes") return <Notes customer={customer} onUpdate={onUpdate} />;
  if (tab === "Photos")
    return <FileArea customer={customer} onUpdate={onUpdate} photos />;
  if (tab === "Documents") return <CustomerDocumentSection customer={customer} section="documents" />;
  if (tab === "Measurements") return <Measurements customer={customer} onUpdate={onUpdate} />;
  if (tab === "History") return <HistoryTab customer={customer} />;
  if (tab === "COC") return <Panel title="COC" icon={FileSignature}><CocWorkspace customer={customer} /></Panel>;
  if (tab === "Production handoff") return <ProductionHandoff customer={customer} />;
  if (tab === "Presentations") return <CustomerDocumentSection customer={customer} section="presentations" />;
  if (tab === "Estimates") return <Estimates customer={customer} onUpdate={onUpdate} />;
  if (tab === "Invoices") return <InvoiceWorkspace customerId={String(customer.id)} />;
  if (["Proposal", "Agreement", "Inspection", "Signatures"].includes(tab)) return <CustomerDocumentSection customer={customer} section={tab.toLowerCase()} onUpdate={onUpdate} />;
  return <Info customer={customer} onUpdate={onUpdate} assignees={assignees} canViewGovernmentProjects={canViewGovernmentProjects} />;
}
function Panel({ title, icon: Icon, action, children }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <header className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
        <div className="flex items-center gap-3">
          {Icon && <Icon className="h-5 w-5 text-[#A77A21]" />}
          <h2 className="font-semibold text-slate-950">{title}</h2>
        </div>
        {action}
      </header>
      <div className="p-5">{children}</div>
    </section>
  );
}
function CustomerInstallers({ customer }) {
  return <Panel title="Installers" icon={Users}><a className="inline-flex min-h-10 items-center rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-900 hover:bg-slate-50" href="/dashboard?tab=installers">Open installer schedule</a><JobDocuments customerId={customer.id} /></Panel>;
}
function CustomerAddressSearch({customer,readOnly,onUpdate}) {
  const [query,setQuery]=useState(customer.address1 || '');
  const [focused,setFocused]=useState(false);
  const [matches,setMatches]=useState([]);
  useEffect(()=>{
    setMatches([]);
    if(!focused || readOnly || query.trim().length<6)return;
    const controller=new AbortController();
    const timer=setTimeout(async()=>{
      try{
        const response=await fetch(`/api/dashboard/customers/${customer.id}?addressSearch=${encodeURIComponent(query.trim())}`,{signal:controller.signal});
        if(response.ok && !controller.signal.aborted)setMatches((await response.json()).items || []);
      }catch{}
    },350);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[customer.id,focused,query,readOnly]);
  return <div className="relative" onBlur={event=>{
    if(event.currentTarget.contains(event.relatedTarget))return;
    setFocused(false);
    if(!readOnly && query.trim()!==customer.address1)onUpdate({address1:query.trim()});
  }}>
    <label className="text-sm font-medium">Street address
      <input className={input} value={query} readOnly={readOnly} onFocus={()=>setFocused(true)} onChange={event=>setQuery(event.target.value)}/>
    </label>
    {focused && matches.length>0 && <ul className="absolute z-20 w-full rounded border bg-white shadow">
      {matches.map(({label,...address})=>{
        const start=label.toLowerCase().indexOf(query.trim().toLowerCase());
        const end=start+query.trim().length;
        return <li key={label}><button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-slate-100" onClick={()=>{
          setQuery(address.address1);setFocused(false);onUpdate(address);
        }}>{start<0?label:<>{label.slice(0,start)}<strong>{label.slice(start,end)}</strong>{label.slice(end)}</>}</button></li>;
      })}
    </ul>}
  </div>;
}

function Info({ customer, onUpdate, assignees = [], canViewGovernmentProjects = false }) {
  const [confirmGovernment, setConfirmGovernment] = useState(false);
  const governmentProject = (customer.labels || []).includes(GOVERNMENT_PROJECT_LABEL);
  const readOnly = governmentProject && !canViewGovernmentProjects;
  return (
    <Panel title="Customer and job information" icon={Users}>
      {readOnly ? <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">Read Only Government access: you can review this job, but only staff with Full Permissions can change it.</p> : null}
      <fieldset
        disabled={readOnly}
        data-testid="customer-information-fields"
        className="grid grid-cols-1 gap-4 md:grid-cols-2"
      >
        <Field
          label="Customer name"
          value={customer.name}
          onChange={(v) => onUpdate({ name: v })}
        />
        <Field
          label="Email"
          value={customer.email}
          onChange={(v) => onUpdate({ email: v })}
        />
        <Field
          label="Phone"
          value={customer.phone}
          onChange={(v) => onUpdate({ phone: v })}
        />
        <Select
          label="Status"
          value={customer.status}
          onChange={(v) => onUpdate({ status: v })}
          options={STATUSES}
        />
        <Field
          label="Job name"
          value={customer.jobName}
          onChange={(v) => onUpdate({ jobName: v })}
        />
        <TradeSelect
          label="Trades"
          value={customer.jobType}
          onChange={(v) => onUpdate({ jobType: v })}
          options={JOB_TYPES}
        />
        <AssigneePicker
          employees={assignees}
          value={customer.assignedUserIds}
          onChange={(assignedUserIds) => onUpdate({
            assignedUserIds,
            assignee: assignees.filter((employee) => assignedUserIds.includes(String(employee.id))).map((employee) => employee.name).join(", "),
          })}
        />
        <Field
          label="Lead source"
          value={customer.source}
          onChange={(v) => onUpdate({ source: v })}
        />
        {canViewGovernmentProjects ? <label className="md:col-span-2 flex items-center gap-3 rounded-lg border border-slate-300 bg-slate-50 px-3 py-3 text-sm font-semibold text-slate-700">
          <input
            type="checkbox"
            checked={governmentProject}
            disabled={governmentProject}
            onChange={(event) => { if (event.target.checked) setConfirmGovernment(true); }}
          />
          Government project
          <span className="font-normal text-slate-500">{governmentProject ? "Permanent · linked to BidOps." : "Eligible for BidOps ingestion."}</span>
        </label> : null}
        {confirmGovernment ? (
          <GovernmentProjectConfirmation
            onCancel={() => setConfirmGovernment(false)}
            onConfirm={() => {
              onUpdate({ labels: [...new Set([...(customer.labels || []), GOVERNMENT_PROJECT_LABEL])] });
              setConfirmGovernment(false);
            }}
          />
        ) : null}
        <div className="sm:col-span-2">
          <CustomerAddressSearch key={customer.id} customer={customer} readOnly={readOnly} onUpdate={onUpdate}/>
        </div>
        <Field
          label="City"
          value={customer.city}
          onChange={(v) => onUpdate({ city: v })}
        />
        <Field
          label="State"
          value={customer.state}
          onChange={(v) => onUpdate({ state: v })}
        />
        <Field
          label="Postal code"
          value={customer.postalCode}
          onChange={(v) => onUpdate({ postalCode: v })}
        />
        <Field
          label="Country"
          value={customer.country}
          onChange={(v) => onUpdate({ country: v })}
        />
      </fieldset>
      <p className="mt-4 text-xs text-slate-500">
        Changes save automatically to this workspace.
      </p>
    </Panel>
  );
}
function Tools({ customer }) {
  const q = encodeURIComponent(address(customer));
  const search = (suffix) => `https://www.google.com/search?q=${encodeURIComponent(`${address(customer)} ${suffix}`)}`;
  return (
    <Panel title="Property intelligence" icon={Wrench}>
      <p className="mb-4 text-sm text-slate-500">Fast public-source research for imagery, parcels, hazards, permits, valuation, and market context.</p>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <ToolCard
          icon={MapPin}
          title="Google Maps"
          text="Satellite, Street View, routes, and nearby context."
          href={`https://www.google.com/maps/search/?api=1&query=${q}`}
        />
        <ToolCard
          icon={ExternalLink}
          title="Zillow"
          text="Public property details and market context."
          href={`https://www.zillow.com/homes/${q}_rb/`}
        />
        <ToolCard icon={MapPin} title="Google Earth" text="3D terrain, historical imagery, and site context." href={`https://earth.google.com/web/search/${q}`} />
        <ToolCard icon={MapPin} title="Bing Maps" text="Aerial imagery and an alternate street dataset." href={`https://www.bing.com/maps?q=${q}`} />
        <ToolCard icon={ExternalLink} title="Realtor.com" text="Listing history, tax facts, and neighborhood data." href={`https://www.realtor.com/realestateandhomes-search/${q}`} />
        <ToolCard icon={ExternalLink} title="Redfin" text="Sales history, estimates, and comparable properties." href={`https://www.redfin.com/search#query=${q}`} />
        <ToolCard icon={MapPin} title="County parcel records" text="Find assessor, parcel, ownership, and tax records." href={search("county assessor parcel property records")} />
        <ToolCard icon={ClipboardCheck} title="Permit records" text="Find local building permits and inspection records." href={search("building permits inspection records")} />
        <ToolCard icon={MapPin} title="FEMA flood maps" text="Research mapped flood zones and flood risk." href={`https://msc.fema.gov/portal/search?AddressQuery=${q}`} />
        <ToolCard icon={Image} title="Sentinel satellite" text="Explore recent public satellite imagery." href={`https://apps.sentinel-hub.com/eo-browser/?zoom=15&search=${q}`} />
        <ToolCard icon={ExternalLink} title="EPA environment" text="Look for nearby environmental sites and records." href={search("site:epa.gov environmental records")} />
        <ToolCard icon={ExternalLink} title="Local zoning" text="Find municipal zoning maps and land-use rules." href={search("zoning map land use")} />
      </div>
    </Panel>
  );
}
function ToolCard({ icon: Icon, title, text, href }) {
  return (
    <a
      target="_blank"
      rel="noreferrer"
      href={href}
      className="flex items-center gap-4 rounded-xl border border-slate-200 p-5 hover:border-[#D1B064] hover:bg-[#FFF8E5]"
    >
      <span className="rounded-xl border border-[#D1B064] bg-[#FFF8E5] p-3 text-[#765513]">
        <Icon className="h-5 w-5" />
      </span>
      <span>
        <b>{title}</b>
        <span className="mt-1 block text-sm text-slate-500">{text}</span>
      </span>
      <ExternalLink className="ml-auto h-4 w-4" />
    </a>
  );
}
function appointmentColor(color) {
  return { blue: "border-blue-500 bg-blue-50 text-blue-900", green: "border-emerald-500 bg-emerald-50 text-emerald-900", violet: "border-violet-500 bg-violet-50 text-violet-900", red: "border-rose-500 bg-rose-50 text-rose-900" }[color] || "border-[#D1B064] bg-[#FFF8E5] text-[#5f4717]";
}

function Appointments({ customer, onUpdate }) {
  const emptyDraft = () => ({
    id: null, title: "", date: "", startTime: "09:00", endDate: "", endTime: "10:00",
    allDay: false, timezone: APPOINTMENT_TIMEZONE,
    recurrence: "none", recurrenceEnd: "", meetingType: "customer_site", phoneNumber: customer.phone || "",
    location: [customer.address1, customer.city, customer.state, customer.postalCode].filter(Boolean).join(", "),
    reminders: [{ method: "email", amount: 30, unit: "minutes" }], smsNotifications: false, smsPhoneNumber: customer.phone || "", assignee: customer.assignee || "",
    calendarColor: "gold", availability: "busy", visibility: "default", description: "",
    guests: customer.email ? [customer.email] : [],
  });
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(emptyDraft);
  const [editorTab, setEditorTab] = useState("details");
  const [conflicts, setConflicts] = useState([]);
  const [occupied, setOccupied] = useState([]);
  const [draggingAppointment, setDraggingAppointment] = useState(null);
  const [dragPreview, setDragPreview] = useState(null);
  const [calendarView, setCalendarView] = useState("week");
  const [calendarNow, setCalendarNow] = useState(() => new Date());
  const appointmentWeekGridRef = useRef(null);
  const [calendarMonth, setCalendarMonth] = useState(() => { return new Date(`${zonedDateTime(new Date(), APPOINTMENT_TIMEZONE).slice(0, 7)}-01T12:00:00`); });
  const calendarClock = zonedDateTime(calendarNow, APPOINTMENT_TIMEZONE);
  const today = calendarClock.slice(0, 10);
  const days = Array.from({ length: 7 }, (_, index) => shiftDateKey(today, index));
  const monthGridDates = useMemo(() => {
    const first = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1, 12);
    first.setDate(first.getDate() - first.getDay());
    return Array.from({ length: 42 }, (_, index) => { const date = new Date(first); date.setDate(first.getDate() + index); return date; });
  }, [calendarMonth]);
  useEffect(() => {
    const timer = window.setInterval(() => setCalendarNow(new Date()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (calendarView !== "week" || !appointmentWeekGridRef.current) return;
    const current = zonedDateTime(new Date(), APPOINTMENT_TIMEZONE);
    appointmentWeekGridRef.current.scrollTop = Math.max(0, Number(current.slice(11, 13)) * 60 + Number(current.slice(14, 16)) - 120);
  }, [calendarView]);
  function openCreate() { setDraft(emptyDraft()); setEditorTab("details"); setOpen(true); }
  function openEdit(appointment) {
    const meta = appointment.metadata || {};
    const timezone = meta.timezone || "UTC";
    const startParts = appointmentParts(appointment.startsAt, timezone);
    const endParts = appointmentParts(appointment.endsAt, timezone);
    setDraft({
      ...emptyDraft(), id: appointment.id, title: appointment.title || "", date: startParts.date,
      startTime: startParts.time || "09:00", endDate: endParts.date || startParts.date,
      endTime: endParts.time || "10:00", assignee: appointment.assignee || "",
      description: appointment.body || "", ...meta, timezone,
      originalStart: appointment.startsAt, originalEnd: appointment.endsAt,
      reminders: Array.isArray(meta.reminders) ? meta.reminders : emptyDraft().reminders,
      guests: Array.isArray(meta.guests) ? meta.guests : [],
    });
    setEditorTab("details");
    setOpen(true);
  }
  useEffect(() => {
    const month = `${calendarMonth.getFullYear()}-${String(calendarMonth.getMonth() + 1).padStart(2, "0")}`;
    const first = calendarView === "calendar" ? shiftDateKey(`${month}-01`, -7) : today;
    const last = calendarView === "calendar" ? shiftDateKey(first, 49) : shiftDateKey(today, 7);
    const params = new URLSearchParams({ from: fromZonedDateTime(`${first}T00:00`, APPOINTMENT_TIMEZONE), to: fromZonedDateTime(`${last}T00:00`, APPOINTMENT_TIMEZONE) });
    fetch(`/api/dashboard/customers/appointments/availability?${params}`, { cache: "no-store" }).then((r) => r.json()).then((data) => setOccupied(Array.isArray(data.items) ? data.items : [])).catch(() => setOccupied([]));
  }, [calendarMonth, calendarView, customer.appointments, today]);
  useEffect(() => {
    if (!open || editorTab !== "availability") return;
    const params = new URLSearchParams({
      from: fromZonedDateTime(`${today}T00:00`, APPOINTMENT_TIMEZONE),
      to: fromZonedDateTime(`${shiftDateKey(today, 7)}T00:00`, APPOINTMENT_TIMEZONE),
    });
    if (draft.id) params.set("excludeEntryId", draft.id);
    fetch(`/api/dashboard/customers/appointments/availability?${params}`, { cache: "no-store" }).then((r) => r.json()).then((data) => setConflicts(Array.isArray(data.items) ? data.items : [])).catch(() => setConflicts([]));
  }, [draft.assignee, draft.id, editorTab, open, today]);
  function slotBusy(date, time) {
    if (!isWithinBusinessHours(date, time, 60)) return true;
    const start = zonedDateTimeToUtc({ dateString: date, timeKey: time, timeZone: APPOINTMENT_TIMEZONE });
    if (!start) return true;
    const end = new Date(start.getTime() + 3600000);
    return conflicts.some((item) => new Date(item.startsAt) < end && new Date(item.endsAt || new Date(item.startsAt).getTime() + 3600000) > start);
  }
  const save = async (e) => {
    e.preventDefault();
    let startsAt, endsAt;
    try {
      startsAt = fromZonedDateTime(`${draft.date}T${draft.allDay ? "00:00" : draft.startTime}`, draft.timezone, draft.originalStart);
      endsAt = fromZonedDateTime(`${draft.endDate || draft.date}T${draft.allDay ? "23:59" : draft.endTime}`, draft.timezone, draft.originalEnd);
    } catch (error) {
      window.alert(error.message);
      return;
    }
    if (!startsAt || !endsAt || new Date(endsAt) <= new Date(startsAt)) { window.alert("The appointment end must be after its start."); return; }
    if (draft.recurrence !== "none") {
      const repeatEnd = new Date(`${draft.recurrenceEnd}T23:59:59Z`);
      if (!draft.recurrenceEnd || repeatEnd < new Date(startsAt) || repeatEnd.getTime() > Date.now() + 30 * 86400000) { window.alert("Recurring appointment reminders are fully scheduled up to 30 days ahead. Choose a repeat-until date within the next 30 days."); return; }
    }
    if (draft.meetingType === "phone_call" && !draft.phoneNumber.trim()) { window.alert("Enter the phone number that will be called."); return; }
    if (draft.smsNotifications && !draft.smsPhoneNumber.trim()) { window.alert("Enter the customer mobile number for appointment texts."); return; }
    if (["customer_site", "in_office", "custom_location"].includes(draft.meetingType) && !draft.location.trim()) { window.alert("Enter the appointment location."); return; }
    const metadata = { ...draft };
    delete metadata.id; delete metadata.title; delete metadata.date; delete metadata.startTime; delete metadata.endDate;
    delete metadata.endTime; delete metadata.assignee; delete metadata.description;
    let saved;
    if (draft.id) {
      const original = customer.appointments.find((appointment) => appointment.id === draft.id);
      const timeChanged = original && (original.startsAt !== startsAt || original.endsAt !== endsAt);
      if (timeChanged) {
        const when = new Date(startsAt).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
        if (!window.confirm(`Reschedule “${draft.title}” to ${when}?\n\nConfirming sends an appointment update email to the customer.`)) return;
      }
      saved = await onUpdate({ reschedule: { id: draft.id, title: draft.title, startsAt, endsAt, assignee: draft.assignee, body: draft.description, status: "Scheduled", metadata } });
    } else {
      saved = await onUpdate({ appointments: [...(customer.appointments || []), { title: draft.title, date: draft.date, time: draft.allDay ? "00:00" : draft.startTime, endsAt, body: draft.description, assignee: draft.assignee, status: "Scheduled", metadata }] });
    }
    if (saved !== false) setOpen(false);
  };
  async function drop(event, date) {
    event.preventDefault();
    const id = event.dataTransfer.getData("text/appointment-id"),
      appointment = customer.appointments.find((a) => a.id === id);
    if (appointment) {
      const gridTop = event.currentTarget.querySelector("[data-appointment-time-grid]")?.getBoundingClientRect().top;
      const durationMinutes = Math.max(5, (new Date(appointment.endsAt || appointment.startsAt).getTime() - new Date(appointment.startsAt).getTime()) / 60000);
      const timeKey = dragPreview?.date === date ? dragPreview.time : calendarDragTimeKey({ clientY: event.clientY, gridTop, grabOffset: draggingAppointment?.grabOffset, durationMinutes }) || appointment.time || "09:00";
      setDragPreview(null);
      setDraggingAppointment(null);
      const nextStart = zonedDateTimeToUtc({ dateString: date, timeKey, timeZone: APPOINTMENT_TIMEZONE });
      const duration = Math.max(0, new Date(appointment.endsAt || appointment.startsAt).getTime() - new Date(appointment.startsAt).getTime());
      const nextEnd = nextStart ? new Date(nextStart.getTime() + duration) : null;
      if (!nextStart || !nextEnd) { window.alert("Choose a valid time on the calendar."); return; }
      let availability;
      try {
        const params = new URLSearchParams({ from: nextStart.toISOString(), to: nextEnd.toISOString(), excludeEntryId: id });
        const availabilityResponse = await fetch(`/api/dashboard/customers/appointments/availability?${params}`, { cache: "no-store" });
        availability = await availabilityResponse.json();
        if (!availabilityResponse.ok) throw new Error(availability.error || "Unable to verify that time.");
      } catch (error) {
        window.alert(error.message || "Unable to verify that time. Nothing was changed.");
        return;
      }
      if ((availability.items || []).length > 0) {
        window.alert("That time is already occupied. Choose another time.");
        return;
      }
      const when = nextStart.toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
      if (!window.confirm(`Reschedule “${appointment.title}” to ${when}?\n\nConfirming sends an appointment update email to the customer.`)) return;
      const saved = await onUpdate({
        reschedule: {
          id,
          startsAt: nextStart?.toISOString(),
          endsAt: nextEnd.toISOString(),
        },
      });
      if (saved !== false) setOccupied((items) => items.map((item) => item.id === id ? { ...item, startsAt: nextStart.toISOString(), endsAt: nextEnd.toISOString() } : item));
    }
  }
  function previewDrop(event, date) {
    event.preventDefault();
    if (!draggingAppointment) return;
    const gridTop = event.currentTarget.querySelector("[data-appointment-time-grid]")?.getBoundingClientRect().top;
    const durationMinutes = Math.max(5, (new Date(draggingAppointment.endsAt || draggingAppointment.startsAt).getTime() - new Date(draggingAppointment.startsAt).getTime()) / 60000);
    const time = calendarDragTimeKey({ clientY: event.clientY, gridTop, grabOffset: draggingAppointment.grabOffset, durationMinutes }) || draggingAppointment.time || "09:00";
    setDragPreview((current) => current?.date === date && current?.time === time ? current : { date, time });
  }
  return (
    <Panel
      title="Appointments"
      icon={CalendarDays}
      action={
        <button
          className={`${button} border-[#D1B064] bg-[#D1B064]`}
          onClick={openCreate}
        >
          <Plus className="h-4 w-4" />
          Add appointment
        </button>
      }
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-lg font-semibold text-slate-950">
            {new Date().toLocaleDateString(undefined, { month: "long", year: "numeric" })}
          </p>
          <p className="text-xs text-slate-500">Calendar and business hours are shown in Pacific Time. Drag an event to reschedule it.</p>
        </div>
        <div className="flex rounded-lg border border-slate-200 bg-white p-1 text-xs font-semibold" role="tablist" aria-label="Appointment calendar view">
          <button type="button" role="tab" aria-selected={calendarView === "week"} onClick={() => setCalendarView("week")} className={`rounded-md px-3 py-1.5 ${calendarView === "week" ? "bg-[#FFF8E5] text-[#765513]" : "text-slate-500 hover:bg-slate-50"}`}>Week</button>
          <button type="button" role="tab" aria-selected={calendarView === "calendar"} onClick={() => setCalendarView("calendar")} className={`rounded-md px-3 py-1.5 ${calendarView === "calendar" ? "bg-[#FFF8E5] text-[#765513]" : "text-slate-500 hover:bg-slate-50"}`}>Calendar</button>
        </div>
      </div>
      {calendarView === "week" ? (
      <div ref={appointmentWeekGridRef} className="max-h-[72vh] overflow-auto rounded-xl border border-slate-200 bg-white">
      <div className="flex min-w-[964px]">
      <div className="w-16 shrink-0 border-r border-slate-200 bg-slate-50">
        <div className="sticky top-0 z-30 h-[65px] border-b border-slate-200 bg-slate-50 px-2 pt-4 text-center text-[10px] font-bold uppercase tracking-wide text-slate-400">Time</div>
        <div className="relative h-[1440px]">
          {Array.from({ length: 24 }, (_, hour) => hour).map((hour) => <span key={hour} className="absolute right-2 -translate-y-1/2 text-[10px] font-semibold text-slate-500" style={{ top: `${hour * 60}px` }}>{new Date(2026, 0, 1, hour).toLocaleTimeString([], { hour: "numeric" })}</span>)}
        </div>
      </div>
      <div className="grid min-w-[900px] flex-1 grid-cols-7 divide-x divide-slate-200">
        {days.map((date) => {
          const hours = businessHoursForDate(date);
          return (
          <div
            key={date}
            onDragOver={(e) => previewDrop(e, date)}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragPreview(null); }}
            onDrop={(e) => drop(e, date)}
            className="min-h-[1505px] bg-[linear-gradient(to_bottom,transparent_59px,#e2e8f0_60px)] bg-[length:100%_60px]"
          >
            <div className={`sticky top-0 z-10 border-b border-slate-200 bg-white px-2 py-3 text-center ${date === today ? "text-[#765513]" : "text-slate-500"}`}>
              <p className="text-[10px] font-bold uppercase">{new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" })}</p>
              <p className={`mx-auto mt-1 flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold ${date === today ? "bg-[#D1B064] text-slate-950" : ""}`}>{new Date(`${date}T12:00:00`).getDate()}</p>
            </div>
            <div data-appointment-time-grid className="relative h-[1440px] p-2">
              {closedCalendarBlocks(date, 0, 24).map((block, index) => <div key={`${block.top}-${index}`} className="pointer-events-none absolute inset-x-0 z-[1] border-y border-slate-300/70 bg-slate-200/75" style={{top:block.top,height:block.height}}><span className="absolute right-1.5 top-1 text-[9px] font-bold uppercase tracking-wide text-slate-500">{hours.appointmentOnly ? "Closed · Saturday by appointment" : block.label}</span></div>)}
              {date === today ? <div aria-label="Current time" className="pointer-events-none absolute inset-x-0 z-20 flex items-center" style={{ top: `${Number(calendarClock.slice(11, 13)) * 60 + Number(calendarClock.slice(14, 16))}px` }}><span className="h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-rose-600"/><span className="h-0.5 flex-1 bg-rose-600"/></div> : null}
              {dragPreview?.date === date && draggingAppointment ? <div className="pointer-events-none absolute left-2 right-2 z-20 rounded-md border-2 border-dashed border-blue-600 bg-blue-100/90 p-2 text-blue-950 shadow-lg" style={{ top: `${Number(dragPreview.time.slice(0, 2)) * 60 + Number(dragPreview.time.slice(3, 5))}px`, minHeight: "42px" }}><b className="block truncate text-xs">{draggingAppointment.title}</b><span className="text-[11px] font-semibold">Move to {new Date(`2026-01-01T${dragPreview.time}:00`).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span></div> : null}
              {occupied
                .map((item) => ({ ...item, ...appointmentParts(item.startsAt, APPOINTMENT_TIMEZONE) }))
                .filter((a) => a.date === date)
                .map((a) => (
                  <div
                    draggable={a.customerId === customer.id && !a.isRecurringOccurrence}
                    role="button"
                    tabIndex={0}
                    onClick={() => { if (a.customerId === customer.id && !a.isRecurringOccurrence) openEdit(a); }}
                    onKeyDown={(e) => { if (a.customerId === customer.id && !a.isRecurringOccurrence && (e.key === "Enter" || e.key === " ")) openEdit(a); }}
                    onDragStart={(e) =>
                      { e.dataTransfer.setData("text/appointment-id", a.id); setDraggingAppointment({ ...a, grabOffset: Math.max(0, e.clientY - e.currentTarget.getBoundingClientRect().top) }); }
                    }
                    onDragEnd={() => { setDraggingAppointment(null); setDragPreview(null); }}
                    className={`${a.customerId === customer.id && !a.isRecurringOccurrence ? "cursor-grab active:cursor-grabbing" : "cursor-not-allowed opacity-80"} absolute left-2 right-2 rounded-md border-l-4 p-2 shadow-sm transition-opacity ${draggingAppointment?.id === a.id ? "opacity-25" : ""} ${appointmentColor(a.metadata?.calendarColor)}`}
                    style={{ top: `${Math.max(0, Math.min(1435, Number(a.time.slice(0, 2)) * 60 + Number(a.time.slice(3, 5))))}px` }}
                    key={a.occurrenceId || a.id}
                  >
                    <b className="block text-xs">{a.title}</b>
                    <span className="text-[11px] text-slate-500">
                      {a.time} · {a.assignee}
                    </span>
                    {a.customerId !== customer.id ? <span className="mt-1 block text-[10px] font-semibold uppercase tracking-wide text-slate-500">Occupied · another customer</span> : null}
                    {a.isRecurringOccurrence ? <span className="mt-1 block text-[10px] font-semibold text-slate-500">Recurring occurrence</span> : null}
                    {a.customerId === customer.id && a.metadata?.meetingType === "phone_call" ? <span className="mt-1 block truncate text-[10px] text-slate-500">Call {a.metadata.phoneNumber || customer.phone}</span> : null}
                    {a.customerId === customer.id && a.metadata?.meetingType === "google_meet" ? <span className="mt-1 block truncate text-[10px] text-blue-700">Google Meet</span> : null}
                    {a.customerId === customer.id && a.metadata?.meetingType === "in_office" ? <span className="mt-1 block truncate text-[10px] text-slate-500">In office · {a.metadata.location}</span> : null}
                    {a.metadata?.deliveryStatus === "failed" ? <span className="mt-1 block text-[10px] font-semibold text-rose-700">Invitation delivery failed</span> : null}
                  </div>
                ))}
            </div>
          </div>
        )})}
      </div>
      </div>
      </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <button type="button" onClick={() => setCalendarMonth((current) => new Date(current.getFullYear(), current.getMonth() - 1, 1, 12))} className="rounded-lg border border-slate-200 p-2" aria-label="Previous month"><ChevronLeft className="h-4 w-4" /></button>
            <h3 className="font-semibold text-slate-950">{calendarMonth.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h3>
            <button type="button" onClick={() => setCalendarMonth((current) => new Date(current.getFullYear(), current.getMonth() + 1, 1, 12))} className="rounded-lg border border-slate-200 p-2" aria-label="Next month"><ChevronRight className="h-4 w-4" /></button>
          </div>
          <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-[10px] font-bold uppercase tracking-wide text-slate-500">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => <div key={day} className="py-2">{day}</div>)}</div>
          <div className="grid grid-cols-7">
            {monthGridDates.map((date) => {
              const dateKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
              const items = occupied.map((item) => ({ ...item, ...appointmentParts(item.startsAt, APPOINTMENT_TIMEZONE) })).filter((item) => item.date === dateKey);
              const inMonth = date.getMonth() === calendarMonth.getMonth();
              const hours = businessHoursForDate(date);
              return <div key={dateKey} className={`min-h-28 border-b border-r border-slate-200 p-1.5 ${hours.closed ? "bg-slate-200/80" : inMonth ? "bg-white" : "bg-slate-50"}`}><div className="mb-1 flex items-center justify-between gap-1"><p className={`text-xs font-semibold ${inMonth ? "text-slate-700" : "text-slate-400"}`}>{date.getDate()}</p>{hours.closed?<span className="text-[9px] font-bold uppercase text-slate-500">Closed</span>:hours.appointmentOnly?<span className="text-[8px] font-bold uppercase text-slate-400">Appt. only</span>:null}</div><div className="space-y-1">{items.map((item) => <button key={item.occurrenceId || item.id} type="button" disabled={item.customerId !== customer.id || item.isRecurringOccurrence} onClick={() => openEdit(item)} className={`w-full truncate rounded border-l-2 px-1.5 py-1 text-left text-[10px] font-semibold ${item.customerId === customer.id ? "border-[#D1B064] bg-[#FFF8E5] text-[#765513] hover:bg-[#F7EAC2]" : "cursor-default border-slate-400 bg-slate-100 text-slate-500"}`} title={`${item.title} · ${item.time}`}>{item.time} {item.customerId === customer.id ? item.title : "Occupied"}</button>)}</div></div>;
            })}
          </div>
        </div>
      )}
      {!customer.appointments?.length && (
        <p className="mt-4 text-center text-sm text-slate-500">
          No appointments yet. Add one to place it on the board.
        </p>
      )}
      {open && (
        <Modal onClose={() => setOpen(false)}>
          <form className="max-h-[90vh] overflow-y-auto p-6" onSubmit={save}>
            <h2 className="text-xl font-semibold">{draft.id ? "Edit appointment" : "Schedule appointment"}</h2>
            <div className="mt-4 flex gap-5 border-b border-slate-200 text-sm font-semibold"><button type="button" onClick={() => setEditorTab("details")} className={`border-b-2 px-1 pb-2 ${editorTab === "details" ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500"}`}>Event details</button><button type="button" onClick={() => setEditorTab("availability")} className={`border-b-2 px-1 pb-2 ${editorTab === "availability" ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500"}`}>Find a time</button></div>
            {editorTab === "availability" ? <div className="mt-5 overflow-x-auto"><p className="mb-2 text-xs text-slate-600">Available slots are shown in Pacific Time.</p><div className="grid min-w-[760px] grid-cols-7 gap-2">{days.map((date) => <div key={date}><p className="mb-2 text-center text-xs font-semibold text-slate-600">{new Date(`${date}T12:00:00`).toLocaleDateString(undefined,{weekday:"short",month:"short",day:"numeric"})}</p><div className="space-y-1">{Array.from({length:10},(_,i)=>`${String(i+8).padStart(2,"0")}:00`).map((time) => { const busy=slotBusy(date,time); return <button key={time} type="button" disabled={busy} onClick={() => { const instant = zonedDateTimeToUtc({ dateString: date, timeKey: time, timeZone: APPOINTMENT_TIMEZONE });
              if (!instant) return;
              setDraft((d) => {
                const start = appointmentParts(instant, d.timezone);
                const end = appointmentParts(new Date(+instant + 3600000), d.timezone);
                return { ...d, date: start.date, startTime: start.time, endDate: end.date, endTime: end.time };
              }); setEditorTab("details"); }} className={`w-full rounded-md border px-2 py-1.5 text-xs ${busy?"cursor-not-allowed border-slate-100 bg-slate-100 text-slate-400":"border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"}`}>{time} {busy?"Busy":"Available"}</button>})}</div></div>)}</div></div> : <div className="mt-5 grid gap-4 md:grid-cols-2">
              <div className="md:col-span-2"><Field required label="Title" value={draft.title} onChange={(v) => setDraft((d) => ({ ...d, title: v }))} /></div>
              <Field type="date" required label="Start date" value={draft.date} onChange={(v) => setDraft((d) => ({ ...d, date: v, endDate: d.endDate || v }))} />
              <Field type="time" label="Start time" value={draft.startTime} onChange={(v) => setDraft((d) => ({ ...d, startTime: v }))} />
              <Field type="date" required label="End date" value={draft.endDate} onChange={(v) => setDraft((d) => ({ ...d, endDate: v }))} />
              <Field type="time" label="End time" value={draft.endTime} onChange={(v) => setDraft((d) => ({ ...d, endTime: v }))} />
              <label className="flex items-center gap-2 text-sm font-medium text-slate-700"><input type="checkbox" checked={draft.allDay} onChange={(e) => setDraft((d) => ({ ...d, allDay: e.target.checked }))} />All day</label>
              <div className="text-sm font-medium text-slate-700">
                <span>Appointment time zone</span>
                <WorkSelect label="Appointment time zone" value={draft.timezone} options={zoneOptions(draft.timezone)} onChange={(timezone) => setDraft((d) => ({ ...d, timezone }))}/>
                <p className="mt-1 text-xs text-slate-500">Start and end times use {zoneLabel(draft.timezone)}.</p>
              </div>
              <Select label="Repeats" value={draft.recurrence} onChange={(v) => setDraft((d) => ({ ...d, recurrence: v }))} options={["none", "daily", "weekly", "monthly", "yearly"]} />
              {draft.recurrence !== "none" ? <Field required type="date" label="Repeat until (within 30 days)" value={draft.recurrenceEnd} onChange={(v) => setDraft((d) => ({ ...d, recurrenceEnd: v }))} /> : null}
              <Select label="Appointment type" value={draft.meetingType} onChange={(v) => setDraft((d) => ({ ...d, meetingType: v }))} options={["customer_site", "phone_call", "in_office", "custom_location"]} />
              {draft.meetingType === "phone_call" ? <Field required label="Phone number to call" value={draft.phoneNumber} onChange={(v) => setDraft((d) => ({ ...d, phoneNumber: v }))} /> : null}
              {["customer_site", "in_office", "custom_location"].includes(draft.meetingType) ? <Field required label="Location" value={draft.location} onChange={(v) => setDraft((d) => ({ ...d, location: v }))} /> : null}
              <Field label="Organizer / assigned to" value={draft.assignee} onChange={(v) => setDraft((d) => ({ ...d, assignee: v }))} />
              <Select label="Calendar color" value={draft.calendarColor} onChange={(v) => setDraft((d) => ({ ...d, calendarColor: v }))} options={["gold", "blue", "green", "violet", "red"]} />
              <Select label="Availability" value={draft.availability} onChange={(v) => setDraft((d) => ({ ...d, availability: v }))} options={["busy", "free"]} />
              <Select label="Visibility" value={draft.visibility} onChange={(v) => setDraft((d) => ({ ...d, visibility: v }))} options={["default", "public", "private"]} />
              <Field label="Guests (comma-separated emails)" value={draft.guests.join(", ")} onChange={(v) => setDraft((d) => ({ ...d, guests: v.split(",").map((x) => x.trim()).filter(Boolean) }))} />
              <div className="rounded-xl border border-slate-200 p-3"><label className="flex items-start gap-2 text-sm font-semibold text-slate-800"><input type="checkbox" className="mt-0.5" checked={draft.smsNotifications===true} onChange={(e)=>setDraft((d)=>({...d,smsNotifications:e.target.checked}))}/><span>Text appointment updates via Alicia&apos;s Communications inbox<span className="mt-1 block text-xs font-normal text-slate-500">Sends scheduled, updated, canceled, and selected reminder texts from Alicia Texts.</span></span></label>{draft.smsNotifications?<div className="mt-3"><Field required label="Customer mobile number" value={draft.smsPhoneNumber} onChange={(v)=>setDraft((d)=>({...d,smsPhoneNumber:v}))}/></div>:null}</div>
              <div className="rounded-xl border border-slate-200 p-3">
                <div className="flex items-center justify-between gap-2"><p className="text-sm font-semibold text-slate-800">Reminders</p><button type="button" className="text-xs font-semibold text-blue-700" onClick={() => setDraft((d) => ({ ...d, reminders: [...d.reminders, { method: d.smsNotifications?"sms":"email", amount: 30, unit: "minutes" }] }))}>Add reminder</button></div>
                <div className="mt-2 space-y-2">{draft.reminders.map((reminder, index) => <div key={index} className="grid grid-cols-[1fr_80px_1fr_auto] gap-2">
                  <SiteSelect className={input} value={reminder.method||"email"} onChange={(e)=>setDraft((d)=>({...d,reminders:d.reminders.map((r,i)=>i===index?{...r,method:e.target.value}:r)}))}><option value="email">Email</option>{draft.smsNotifications?<option value="sms">Text</option>:null}</SiteSelect>
                  <input className={input} type="number" min="0" value={reminder.amount} onChange={(e) => setDraft((d) => ({ ...d, reminders: d.reminders.map((r, i) => i === index ? { ...r, amount: Number(e.target.value) } : r) }))} />
                  <SiteSelect className={input} value={reminder.unit} onChange={(e) => setDraft((d) => ({ ...d, reminders: d.reminders.map((r, i) => i === index ? { ...r, unit: e.target.value } : r) }))}><option value="minutes">Minutes</option><option value="hours">Hours</option><option value="days">Days</option></SiteSelect>
                  <button type="button" aria-label="Remove notification" className="text-slate-400 hover:text-rose-600" onClick={() => setDraft((d) => ({ ...d, reminders: d.reminders.filter((_, i) => i !== index) }))}><X className="h-4 w-4" /></button>
                </div>)}</div>
              </div>
              <label className="md:col-span-2 text-sm font-medium text-slate-700">Description<textarea className={`${input} mt-1 min-h-32`} value={draft.description} onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))} placeholder="Agenda, preparation notes, links, and appointment details" /></label>
            </div>}
            <div className="mt-6 flex justify-end gap-2">
              {draft.id ? <button type="button" className={`${button} mr-auto border-rose-300 text-rose-700`} onClick={async () => { if (window.confirm("Cancel and remove this appointment?")) { const removed = await onUpdate({ appointmentDelete: draft.id }); if (removed !== false) setOpen(false); } }}><Trash2 className="h-4 w-4" />Cancel appointment</button> : null}
              <button
                type="button"
                className={`${button} border-slate-300`}
                onClick={() => setOpen(false)}
              >
                Cancel
              </button>
              <button className={`${button} border-[#D1B064] bg-[#D1B064]`}>
                {draft.id ? "Save changes" : "Schedule"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </Panel>
  );
}
function Notes({ customer, onUpdate }) {
  const [text, setText] = useState("");
  const [openMenuId, setOpenMenuId] = useState("");
  const [pendingDelete, setPendingDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const menuRef = useRef(null);
  useEffect(() => {
    if (!openMenuId) return undefined;
    function dismiss(event) {
      if (event.key === "Escape" || (event.type === "pointerdown" && !menuRef.current?.contains(event.target))) setOpenMenuId("");
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", dismiss);
    };
  }, [openMenuId]);
  function add() {
    if (!text.trim()) return;
    onUpdate({
      notes: [
        {
          id: Date.now(),
          text: text.trim(),
          createdAt: new Date().toISOString(),
        },
        ...(customer.notes || []),
      ],
    });
    setText("");
  }
  async function removeNote() {
    if (!pendingDelete) return;
    setDeleting(true);
    setDeleteError("");
    try {
      const removed = await onUpdate({ noteDelete: pendingDelete.id });
      if (!removed) throw new Error("Unable to delete note.");
      setPendingDelete(null);
    } catch (error) {
      setDeleteError(error.message || "Unable to delete note.");
    } finally {
      setDeleting(false);
    }
  }
  return (
    <Panel title="Job notes" icon={NotebookPen}>
      <div className="flex gap-2">
        <textarea
          className={`${input} h-24 py-3`}
          placeholder="Add a customer or job note…"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button
          className={`${button} self-end border-[#D1B064] bg-[#D1B064]`}
          onClick={add}
        >
          Add
        </button>
      </div>
      <div className="mt-5 space-y-3">
        {customer.notes?.map((n) => {
          const canDelete = Boolean(customer.viewerUserId) && String(n.createdByUserId || "") === String(customer.viewerUserId);
          return (
            <div key={n.id} className="relative rounded-xl border border-slate-200 p-4 pr-12">
              <p className="whitespace-pre-wrap text-sm leading-6 text-slate-800">{n.text}</p>
              {n.salesRecordingId && <div className="mt-3 space-y-2">
                <a className={button} target="_blank" rel="noreferrer" href={`/api/dashboard/customers/${customer.id}?salesMeeting=${encodeURIComponent(n.salesRecordingId)}`}>Read meeting transcript</a>
                {n.hasMeetingAudio && <audio controls preload="none" aria-label="Sales meeting recording" src={`/api/dashboard/customers/${customer.id}?salesMeeting=${encodeURIComponent(n.salesRecordingId)}&format=audio`}/>}
              </div>}
              {canDelete ? (
                <div ref={openMenuId === String(n.id) ? menuRef : null} className="absolute right-2 top-2">
                  <button type="button" onClick={() => setOpenMenuId((current) => current === String(n.id) ? "" : String(n.id))} aria-label="More options for your note" aria-expanded={openMenuId === String(n.id)} className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-900">
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                  {<AnimatePresence>{openMenuId === String(n.id) ? (
                    <AnimatedMenu className="absolute right-0 top-9 z-20 w-36 rounded-xl border border-slate-200 bg-white p-1 shadow-lg" role="menu">
                      <button type="button" role="menuitem" onClick={() => { setOpenMenuId(""); setDeleteError(""); setPendingDelete(n); }} className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-sm font-semibold text-rose-700 transition hover:bg-rose-50">
                        <Trash2 className="h-4 w-4" /> Delete note
                      </button>
                    </AnimatedMenu>
                  ) : null}</AnimatePresence>}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      {pendingDelete ? <CustomerActionModal title="Delete this note?" description="This permanently removes the note from the customer record. This action cannot be undone." confirmLabel="Delete note" destructive busy={deleting} error={deleteError} onClose={() => { setPendingDelete(null); setDeleteError(""); }} onConfirm={removeNote} /> : null}
    </Panel>
  );
}
const CUSTOMER_FILE_SECTIONS = {
  documents: { title: "Documents", icon: FileText, kind: "job_document", accept: ".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.rtf,.odt,.ods,.xml,.json,.zip,.dxf,.dwg,.skp,.ifc" },
  presentations: { title: "Presentations", icon: Presentation, kind: "presentation", accept: ".ppt,.pptx,.pps,.ppsx,.odp,.pdf,.key" },
  proposal: { title: "Proposal", icon: FileText, kind: "proposal", accept: ".pdf,.doc,.docx,.xls,.xlsx" },
  agreement: { title: "Agreement", icon: FileSignature, kind: "agreement", accept: ".pdf,.doc,.docx" },
  inspection: { title: "Inspection", icon: ClipboardCheck, kind: "inspection", accept: ".pdf,.doc,.docx,.xls,.xlsx,.csv,.jpg,.jpeg,.png" },
  signatures: { title: "Signatures", icon: FileSignature, kind: "signatures", accept: ".pdf,.doc,.docx,.jpg,.jpeg,.png" },
};

function CustomerDocumentSection({ customer, section, onUpdate }) {
  const [handoff,setHandoff]=useState(null);
  const config = CUSTOMER_FILE_SECTIONS[section];
  const initial = useMemo(() => (customer.entries || []).filter((entry) => (entry.type === "file" || (section === "inspection" && entry.metadata?.source === "signed_agreement")) && entry.status !== "Archived" && entry.metadata?.archived !== true && !(section === "proposal" && ["estimate_attachment","estimate_line_attachment"].includes(entry.metadata?.source)) && (entry.metadata?.customerSection === section || entry.kind === config.kind || (section === "documents" && ["job_document", "resource"].includes(entry.kind)) || (section === "signatures" && Number(entry.metadata?.signatureCount||0)>0))), [config.kind, customer.entries, section]);
  const [items, setItems] = useState(initial);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [convertingId, setConvertingId] = useState("");
  const [pendingRemove, setPendingRemove] = useState(null);
  const [removing, setRemoving] = useState(false);
  useEffect(() => { setItems(initial); }, [initial]);
  useEffect(()=>{const uploaded=event=>{const entry=event.detail?.result;if(event.detail?.target?.kind==="customer"&&event.detail.target.id===String(customer.id)&&entry?.kind===config.kind)setItems(current=>[entry,...current.filter(item=>item.id!==entry.id)]);};window.addEventListener("files:uploaded",uploaded);return()=>window.removeEventListener("files:uploaded",uploaded);},[customer.id,config.kind]);
  async function upload(event) { const files = [...event.target.files]; setUploading(true); setError(""); try { for (const file of files) { const entry = await customerR2Upload(file, { customerId: customer.id, kind: config.kind, metadata: { customerSection: section, source: "custom_upload" } }); setItems((current) => [entry, ...current.filter(item=>item.id!==entry.id)]); } } catch (uploadError) { setError(uploadError.message); } finally { setUploading(false); event.target.value = ""; } }
  async function remove() { const item=pendingRemove;if(!item)return;setRemoving(true);setError("");try{const response=await fetch(`/api/dashboard/customers/${customer.id}/entries/${item.id}`,{method:"DELETE"});const payload=await response.json().catch(()=>({}));if(!response.ok)throw new Error(payload.error||"Unable to remove file.");setItems(current=>current.filter(entry=>String(entry.id)!==String(item.id)));await onUpdate?.({fileDelete:item.id});setPendingRemove(null);}catch(removeError){setError(removeError.message||"Unable to remove file.");}finally{setRemoving(false);}}
  async function refreshProposal(item) { setConvertingId(item.id);setError("");try { const response=await fetch(`/api/dashboard/customers/${customer.id}/entries/${item.metadata.sourceEstimateId}/proposal?refresh=1`,{method:'POST'}); const data=await response.json(); if(!response.ok)throw new Error(data.error); setItems(current=>current.map(entry=>entry.id===item.id?data.entry:entry)); await onUpdate?.({fileEntry:data.entry}); }catch(e){setError(e.message);}finally{setConvertingId('');} }
  async function retryDigest(item) { setConvertingId(item.id);setError('');try {const response=await fetch(`/api/dashboard/customers/${customer.id}/entries/${item.id}/inspection-digest`,{method:'POST'});const data=await response.json();if(!response.ok)throw new Error(data.error);setItems(current=>current.map(entry=>entry.id===item.id?data.entry:entry));await onUpdate?.({fileEntry:data.entry});}catch(e){setError(e.message);}finally{setConvertingId('');} }
  async function proceedToAgreement(item) { setConvertingId(item.id); setError(""); try { const response = await fetch(`/api/dashboard/customers/${customer.id}/entries/${item.id}/agreement`, { method: "POST" }); const payload = await response.json(); if (!response.ok) throw new Error(payload.error || "Unable to prepare the Agreement."); await onUpdate?.({ fileEntry: payload.entry }); window.location.href = `/dashboard/customer-pdf/${encodeURIComponent(customer.id)}/${encodeURIComponent(payload.entry.id)}?guided=1`; } catch (conversionError) { setError(conversionError.message); setConvertingId(""); } }
  function sourceEstimate(item) { return item.metadata?.estimateSnapshot || (customer.entries || []).find((entry) => String(entry.id) === String(item.metadata?.sourceEstimateId)); }
  return <Panel title={config.title} icon={config.icon} action={<div className="flex flex-wrap gap-2"><button type="button" onClick={() => setPickerOpen(true)} className={`${button} border-slate-300 bg-white`}>Attach existing file</button><label className={`${button} cursor-pointer border-[#D1B064] bg-[#D1B064]`}>{uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}{uploading ? "Uploading…" : "Upload custom"}<input type="file" multiple accept={config.accept} className="hidden" disabled={uploading} onChange={upload} /></label></div>}>
    <p className="mb-4 text-sm text-slate-600">{section === "proposal" ? "Review the proposed work and price. Convert your chosen Proposal to an Agreement when ready to sign." : section === "agreement" ? "Complete every required homeowner field, then submit the Agreement." : section === "inspection" ? "Review potential inspection TODOs from the signed Agreement and add inspection documents here." : section === "signatures" ? "Download the completed Agreement pack, including its signed paperwork." : "Choose reusable company files from Library or upload documents specific to this customer."}</p>{error ? <p role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
    {items.length ? <div className="divide-y rounded-xl border border-slate-200">{items.map((item) => { const estimate = sourceEstimate(item); if(item.metadata?.source==='signed_agreement') return <section key={item.id} className="px-4 py-3"><h3 className="text-sm font-semibold">Suggested inspection tasks</h3><p className="mt-3 whitespace-pre-wrap text-sm leading-6">{item.body}</p>{item.metadata.inspectionDigest?.status!=='ready'?<button className="mt-3 rounded-md border px-3 py-1 text-xs" disabled={Boolean(convertingId)} onClick={()=>retryDigest(item)}>{convertingId===item.id?'Generating…':'Retry AI suggestions'}</button>:null}</section>; return <div key={item.id} className="flex flex-wrap items-center gap-3 p-4"><FileText className="h-5 w-5 text-[#A77A21]" /><div className="min-w-0 flex-1"><SharedFile file={{ref:`customer:${customer.id}:${item.id}`,name:item.title || item.name,mimeType:item.mimeType,sizeBytes:item.sizeBytes,createdAt:item.createdAt,author:item.author?.name || "Staff"}} onRemove={()=>setPendingRemove(item)}/><p className="text-xs text-slate-500">{item.metadata?.source === "generated_from_estimate" ? "Generated Proposal" : item.metadata?.source === "generated_from_proposal" ? "Prepared from Proposal" : item.metadata?.source === "library" ? "From Library" : "Custom upload"}{estimate ? ` · Estimate #${estimate.id} · $${Number(estimate.metadata?.total || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : ""}{item.metadata?.status ? ` · ${item.metadata.status}` : ""}{item.sizeBytes ? ` · ${Math.ceil(item.sizeBytes / 1024)} KB` : ""}</p></div>{section === "proposal" && item.metadata?.sourceEstimateId && !item.metadata?.estimateSnapshot ? <button type="button" onClick={()=>refreshProposal(item)} disabled={Boolean(convertingId)} className={`${button} border-stone-200 bg-white`}>Refresh Proposal</button> : null}{section === "proposal" && item.metadata?.sourceEstimateId && item.metadata?.estimateSnapshot ? <button type="button" onClick={() => proceedToAgreement(item)} disabled={Boolean(convertingId)} className={`${button} border-[#D1B064] bg-[#D1B064] disabled:opacity-50`}>{convertingId === item.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSignature className="h-4 w-4" />}{convertingId === item.id ? "Preparing…" : "Proceed to Agreement"}</button> : null}{item.kind==="job_document" && item.metadata?.salesRecordingId ? <button type="button" onClick={()=>setHandoff(item)} className="rounded border px-2 py-1 text-sm">Open handoff</button> : <a href={`/dashboard/customer-pdf/${customer.id}/${item.id}`} className="rounded p-2 hover:bg-slate-100" aria-label={`Preview ${item.title || item.name}`}><ExternalLink className="h-4 w-4" /></a>}<a href={`/api/dashboard/customers/${customer.id}/files/${item.id}?download=1`} className="rounded p-2 hover:bg-slate-100" aria-label={`Download ${item.title || item.name}`}><Download className="h-4 w-4" /></a>{item.kind!=="agreement" && !item.metadata?.agreementSubmission && <button onClick={() => {setError("");setPendingRemove(item);}} className="rounded p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-700" aria-label={`Remove ${item.title || item.name}`}><Trash2 className="h-4 w-4" /></button>}</div>; })}</div> : <Empty icon={config.icon} title={`No ${config.title.toLowerCase()} files yet`} text="Select reusable documents from Library or upload a custom file for this customer." />}
    {handoff && <CustomerHandoffEditor customerId={customer.id} item={handoff} onClose={()=>setHandoff(null)}/>}
    {pickerOpen ? <FilePicker target={{target:"customer",customerId:String(customer.id),kind:config.kind || ({documents:"job_document",presentations:"presentation"})[section] || section}} onClose={()=>setPickerOpen(false)} onChoose={result=>{if(result.entry)setItems(current=>[result.entry,...current.filter(entry=>entry.id!==result.entry.id)]);}}/> : null}{pendingRemove?<CustomerActionModal title={`Remove ${pendingRemove.title||pendingRemove.name}?`} description={`This permanently removes the file from this Customer’s ${config.title} section.`} confirmLabel="Remove file" destructive busy={removing} error={error} onClose={()=>{setPendingRemove(null);setError("");}} onConfirm={remove}/>:null}
  </Panel>;
}

function FileArea({ customer, onUpdate, photos = false }) {
  const [pickingFile,setPickingFile]=useState(false);
  const key = photos ? "folders" : "documents";
  const [uploadedItems, setUploadedItems] = useState([]);
  const [deletedFolderIds, setDeletedFolderIds] = useState([]);
  const allItems = [...(customer[key] || []), ...uploadedItems];
  const [documentKind, setDocumentKind] = useState("job_document");
  const items = photos
    ? allItems
    : allItems.filter((x) => x.kind === documentKind);
  const folders = (customer.entries || []).filter(
    (e) => e.type === "folder" && e.kind === (photos ? "photo" : documentKind) && !deletedFolderIds.includes(e.id),
  );
  const [uploading, setUploading] = useState(false),
    [folderId, setFolderId] = useState("");
  async function upload(e) {
    const files = [...e.target.files];
    setUploading(true);
    try {
      for (const file of files) {
        const entry = await customerR2Upload(file, {
          customerId: customer.id,
          kind: photos ? "photo" : documentKind,
          folderId: folderId || null,
        });
        setUploadedItems((current) => [...current, entry]);
      }
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  }
  async function addFolder() {
    const name = prompt("Folder name");
    if (name?.trim())
      await onUpdate({
        newFolder: name.trim(),
        folderKind: photos ? "photo" : documentKind,
      });
  }
  async function deleteFolder(folder) {
    if (!confirm(`Delete “${folder.name || folder.title}”? Its files will be moved to All files.`)) return;
    const response = await fetch(`/api/dashboard/customers/${customer.id}/entries/${folder.id}`, { method: "DELETE" });
    if (!response.ok) {
      alert("Unable to delete this folder.");
      return;
    }
    setDeletedFolderIds((current) => [...current, folder.id]);
    if (folderId === folder.id) setFolderId("");
  }
  async function invite() {
    const token = crypto.randomUUID() + crypto.randomUUID().replaceAll("-", "");
    const expiresAt = new Date(Date.now() + 7 * 86400000).toISOString();
    await onUpdate({
      invite: {
        token,
        expiresAt,
        folderId: folderId || null,
        title: "Guest photo upload",
      },
    });
    const url = `${window.location.origin}/customer-photo-upload/${token}`;
    await navigator.clipboard.writeText(url);
    alert("A secure 7-day upload link was copied to your clipboard.");
  }
  return (
    <>
    {pickingFile&&<FilePicker target={{target:"customer",customerId:String(customer.id),kind:photos?"photo":documentKind,folderId:folderId||null}} onClose={()=>setPickingFile(false)} onChoose={result=>{if(result.entry)setUploadedItems(current=>[...current.filter(item=>item.id!==result.entry.id),result.entry]);}}/>}
    <Panel
      title={photos ? "Photo folders" : "Documents"}
      icon={photos ? Image : FileText}
      action={
        <div className="flex flex-wrap gap-2">
          <button
            className={`${button} border-slate-300 bg-white`}
            onClick={addFolder}
          >
            <Folder className="h-4 w-4" />
            New folder
          </button>
          <button type="button" className={`${button} border-slate-300 bg-white`} onClick={()=>setPickingFile(true)}>Attach existing file</button>
          {photos && (
            <button
              className={`${button} border-slate-300 bg-white`}
              onClick={invite}
            >
              <Users className="h-4 w-4" />
              Invite upload
            </button>
          )}
          <label
            className={`${button} cursor-pointer border-[#D1B064] bg-[#D1B064]`}
          >
            <Upload className="h-4 w-4" />
            {uploading ? "Uploading…" : "Upload"}
            <input
              disabled={uploading}
              className="hidden"
              type="file"
              multiple
              accept={
                photos
                  ? "image/*"
                  : ".pdf,.xls,.xlsx,.csv,.xml,.json,.zip,.window,.dxf,.skp,.dwg,.gltf,.doc,.docx,.odt,.ods,.txt,.rtf,.ifc"
              }
              onChange={upload}
            />
          </label>
        </div>
      }
    >
      {!photos && (
        <div className="mb-4 flex gap-1 border-b border-slate-200">
          <button
            onClick={() => {
              setDocumentKind("job_document");
              setFolderId("");
            }}
            className={`border-b-2 px-4 py-2 text-sm font-semibold ${documentKind === "job_document" ? "border-[#D1B064] text-slate-950" : "border-transparent text-slate-500"}`}
          >
            Job Documents
          </button>
          <button
            onClick={() => {
              setDocumentKind("resource");
              setFolderId("");
            }}
            className={`border-b-2 px-4 py-2 text-sm font-semibold ${documentKind === "resource" ? "border-[#D1B064] text-slate-950" : "border-transparent text-slate-500"}`}
          >
            Resources
          </button>
        </div>
      )}
      <p className="mb-4 text-xs text-slate-500">
        {photos
          ? "Supported: JPG, JPEG, PNG, WebP, GIF, HEIC, HEIF, TIFF, BMP, and AVIF."
          : "Supported: PDF, DOC/DOCX, XLS/XLSX, CSV, XML, JSON, ZIP, TXT, RTF, ODT/ODS, WINDOW, DXF, DWG, SKP, GLTF, IFC, and common image formats."}
      </p>
      {folders.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          <button
            onClick={() => setFolderId("")}
            className={`${button} min-h-9 ${!folderId ? "border-[#D1B064] bg-[#FFF8E5]" : "border-slate-200 bg-white"}`}
          >
            All files
          </button>
          {folders.map((f) => (
            <div key={f.id} className={`inline-flex overflow-hidden rounded-lg border ${folderId === f.id ? "border-[#D1B064] bg-[#FFF8E5]" : "border-slate-200 bg-white"}`}>
              <button type="button" onClick={() => setFolderId(f.id)} className="inline-flex min-h-9 items-center gap-2 px-3 text-sm font-semibold">
                <Folder className="h-4 w-4" />
                {f.name || f.title}
              </button>
              <button type="button" onClick={() => deleteFolder(f)} className="border-l border-inherit px-2 text-slate-400 hover:bg-rose-50 hover:text-rose-700" aria-label={`Delete ${f.name || f.title}`} title="Delete folder">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      )}
      {items.filter((f) => !folderId || f.folderId === folderId).length ? (
        <div className="divide-y rounded-xl border">
          {items
            .filter((f) => !folderId || f.folderId === folderId)
            .map((f) => (
              <div className="flex items-center gap-3 p-4" key={f.id}>
                {photos && f.storageKey ? (
                  <img
                    src={`/api/dashboard/customers/${customer.id}/files/${f.id}`}
                    alt=""
                    className="h-12 w-12 rounded object-cover"
                  />
                ) : (
                  <FileText className="h-5 w-5 text-[#A77A21]" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{f.name}</p>
                  <p className="text-xs text-slate-500">
                    {f.sizeBytes
                      ? `${Math.ceil(f.sizeBytes / 1024)} KB · `
                      : ""}
                    {new Date(f.createdAt).toLocaleDateString()}
                  </p>
                </div>
                {f.storageKey && (
                  <>
                    <a
                      href={`/api/dashboard/customers/${customer.id}/files/${f.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded p-2 hover:bg-slate-100"
                      aria-label="Visualize"
                    >
                      <ExternalLink className="h-4 w-4" />
                    </a>
                    <a
                      href={`/api/dashboard/customers/${customer.id}/files/${f.id}?download=1`}
                      download
                      className="rounded p-2 hover:bg-slate-100"
                      aria-label="Download"
                    >
                      <Download className="h-4 w-4" />
                    </a>
                  </>
                )}
              </div>
            ))}
        </div>
      ) : (
        <Empty
          icon={photos ? Image : Folder}
          title={
            photos
              ? "No photos uploaded"
              : documentKind === "resource"
                ? "No resources"
                : "No job documents"
          }
          text={
            photos
              ? "Create a visual record of the property and completed work."
              : documentKind === "resource"
                ? "Store addendums, legal references, manufacturer resources, and reusable project files."
                : "Upload plans, PDFs, spreadsheets, CAD files, contracts, and project resources."
          }
        />
      )}
    </Panel>
    </>
  );
}
function Measurements({ customer, onUpdate }) {
  const [measurementSettings, setMeasurementSettings] = useState(null);
  const [level, setLevel] = useState("");
  const [location, setLocation] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/dashboard/catalog/presets", { cache: "no-store", signal: controller.signal })
      .then((response) => response.json())
      .then((payload) => setMeasurementSettings(payload.settings?.measurements ?? null))
      .catch(() => {});
    return () => controller.abort();
  }, []);
  const [records, setRecords] = useState([]),
    [loading, setLoading] = useState(true),
    [importOpen, setImportOpen] = useState(false),
    [query, setQuery] = useState(""),
    [busyId, setBusyId] = useState(""),
    [exportingId, setExportingId] = useState(""),
    [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    fetch("/api/dashboard/measurements?scope=all", { cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || "Unable to load measurements.");
        return payload;
      })
      .then((d) => {
        if (live) { setRecords(d.items || []); setError(""); }
      })
      .catch((reason) => {
        if (live) setError(reason instanceof Error ? reason.message : "Unable to load measurements.");
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, []);
  const links = (customer.entries || []).filter((e) => e.type === "measurement_link");
  const linkedIds = new Set(links.map((e) => e.metadata?.measurementId).filter(Boolean));
  const imported = Array.from(new Map(links.map((entry) => {
    const measurementId = entry.metadata?.measurementId;
    const record = records.find((item) => String(item.id) === String(measurementId));
    return [String(measurementId || entry.id), { entry, record, measurementId }];
  })).values()).filter(({ entry, record }) => !measurementSettings ||
    measurementSettings.customerCategories.includes(entry.metadata?.category || classifyEstimateMeasurement(record?.captureType || entry.kind)));
  const selectable = records.filter((record) => {
    const haystack = `${record.propertyLabel || ""} ${record.captureType || ""} ${record.customer?.name || ""} ${record.job?.title || ""} ${record.job?.address || ""} ${record.createdByName || ""}`.toLowerCase();
    const category = classifyEstimateMeasurement(`${record.captureType || ""} ${record.propertyLabel || ""}`);
    return (!measurementSettings || measurementSettings.customerCategories.includes(category)) &&
      (!query.trim() || haystack.includes(query.trim().toLowerCase()));
  });
  async function importMeasurement(record) {
    setBusyId(record.id);
    setError("");
    const classification = `${record.captureType || ""} ${record.propertyLabel || ""}`.toLowerCase();
    const kind = ["roof", "siding", "windows", "doors"].find((value) => classification.includes(value)) || "general";
    const saved = await onUpdate({
      measurementLink: {
        kind,
        title: record.propertyLabel || record.job?.title || "Imported measurement",
        measurementId: record.id,
        propertyLabel: record.propertyLabel || "",
        captureType: record.captureType || "",
        status: record.status || "",
        importMode: "append",
        category: classifyEstimateMeasurement(classification),
        level,
        location,
      },
    });
    setBusyId("");
    if (saved === false) {
      setError("Unable to import that measurement.");
      return;
    }
    setImportOpen(false);
    setQuery("");
    setLevel("");
    setLocation("");
  }
  async function downloadPdf(measurementId) {
    setExportingId(measurementId); setError("");
    try {
      const response = await fetch(`/api/dashboard/measurements/${encodeURIComponent(measurementId)}/exports`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "measurement_report" }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Unable to create the measurement PDF.");
      window.open(payload.downloadURL, "_blank", "noopener,noreferrer");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to create the measurement PDF."); }
    finally { setExportingId(""); }
  }
  return (
    <Panel title={`Measurements${imported.length ? ` (${imported.length})` : ""}`} icon={Ruler} action={<button type="button" onClick={() => { setImportOpen(true); setQuery(""); setError(""); }} className={`${button} border-[#D1B064] bg-[#FFF8E5] text-[#765513]`}><Plus className="h-4 w-4" />Import from Measure</button>}>
      {loading ? (
        <p className="py-10 text-center text-sm text-slate-500">Loading measurements…</p>
      ) : imported.length ? (
        <div className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200">
          {imported.map(({ entry, record, measurementId }) => {
            const title = record?.propertyLabel || record?.job?.title || entry.title || "Imported measurement";
            const detail = [record?.captureType || entry.metadata?.captureType, record?.status || entry.status, record?.createdByName, entry.metadata?.level, entry.metadata?.location].filter(Boolean).join(" · ");
            return <article key={entry.id} className="flex flex-col gap-3 bg-white px-4 py-3 sm:flex-row sm:items-center">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-amber-50 text-[#9b7a2f]"><Ruler className="h-5 w-5" /></span>
              <div className="min-w-0 flex-1"><h3 className="truncate font-semibold text-slate-950">{title}</h3><p className="mt-0.5 truncate text-xs text-slate-500">{detail || "Measure project"}</p></div>
              <div className="flex shrink-0 gap-2"><a href={`/dashboard?tab=measure&measurement=${encodeURIComponent(measurementId)}`} className={`${button} border-slate-200 bg-white`}><ExternalLink className="h-4 w-4" />View</a><button type="button" onClick={() => downloadPdf(measurementId)} disabled={exportingId === measurementId} className={`${button} border-slate-200 bg-white disabled:opacity-50`}>{exportingId === measurementId ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}PDF</button></div>
            </article>;
          })}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-5 py-10 text-center"><Ruler className="mx-auto h-7 w-7 text-slate-300" /><h3 className="mt-3 font-semibold text-slate-800">No measurements imported</h3><p className="mt-1 text-sm text-slate-500">Choose a project from Measure to attach it to this customer.</p><button type="button" onClick={() => setImportOpen(true)} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white"><Plus className="h-4 w-4" />Import measurement</button></div>
      )}
      {error && <p className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      {importOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/55 p-4" role="dialog" aria-modal="true" aria-label="Import measurement">
          <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <header className="flex items-start justify-between gap-4 border-b p-5">
              <div><h3 className="text-xl font-bold text-slate-950">Import from Measure</h3><p className="mt-1 text-sm text-slate-500">Select a project to add it to this customer’s measurements.</p></div>
              <button type="button" onClick={() => setImportOpen(false)} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Close measurement selector"><X className="h-5 w-5" /></button>
            </header>
            <div className="border-b p-4"><label className="relative block"><Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" /><input value={query} onChange={(event) => setQuery(event.target.value)} className={`${input} pl-9`} placeholder="Search property, customer, address, capture, or employee…" autoFocus /></label></div>
            {measurementSettings && <div className="grid gap-2 px-4 pb-3 sm:grid-cols-2">
              {[["Level", measurementSettings.levels, level, setLevel], ["Location", measurementSettings.locations, location, setLocation]].map(([label, values, value, change]) =>
                values.length > 0 && <label key={label} className="text-sm">{label}
                  <select className={input} value={value} onChange={(event) => change(event.target.value)}>
                    <option value="">Unspecified</option>
                    {values.map((name) => <option key={name}>{name}</option>)}
                  </select>
                </label>
              )}
            </div>}
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {error && <p className="mb-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
              {selectable.length ? <div className="space-y-2">{selectable.map((record) => {
                const isLinked = linkedIds.has(record.id);
                return <article key={record.id} className="flex flex-col gap-3 rounded-xl border border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><p className="truncate font-bold text-slate-950">{record.propertyLabel || record.job?.title || "Untitled measurement"}</p><p className="mt-1 text-sm text-slate-500">{record.customer?.name || record.job?.address || "Unassigned"} · {record.captureType || "General"} · {record.status || "Unknown status"}</p><p className="mt-1 text-xs text-slate-400">{record.createdByName || "Unknown employee"}</p></div><div className="flex shrink-0 items-center gap-2"><a href={`/dashboard?tab=measure&measurement=${encodeURIComponent(record.id)}`} className={`${button} border-slate-200`} onClick={(event) => event.stopPropagation()}>View</a><button type="button" disabled={Boolean(busyId) || isLinked} onClick={() => importMeasurement(record)} className={`${button} border-[#D1B064] bg-[#FFF8E5] text-[#765513] disabled:opacity-50`}>{busyId === record.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}{isLinked ? "Imported" : "Import"}</button></div></article>;
              })}</div> : <Empty icon={Ruler} title="No measurements found" text="Try another search or create a measurement in Measure first." />}
            </div>
            <footer className="flex justify-between gap-3 border-t p-4"><a href={`/dashboard?tab=measure&customerId=${customer.id}&customerName=${encodeURIComponent(customer.name)}&address=${encodeURIComponent(address(customer))}`} className={`${button} border-slate-200`}><Plus className="h-4 w-4" />Create in Measure</a><button type="button" onClick={() => setImportOpen(false)} className={`${button} border-slate-200`}>Cancel</button></footer>
          </div>
        </div>
      )}
    </Panel>
  );
}
function HistoryTab({ customer }) {
  return (
    <Panel title="History and audit log" icon={History}>
      <div className="relative ml-2 border-l border-slate-200 pl-6">
        <HistoryItem title="Customer job created" date={customer.createdAt} />
        {customer.updatedAt && (
          <HistoryItem
            title="Customer record updated"
            date={customer.updatedAt}
          />
        )}
        <HistoryItem
          title={`Status set to ${customer.status}`}
          date={customer.updatedAt || customer.createdAt}
        />
      </div>
    </Panel>
  );
}

function ProductionHandoff({customer}){
  const records=(customer.entries||[]).filter((entry)=>entry.type==="production_handoff"&&entry.metadata?.archived!==true);
  return <Panel title="Production handoff" icon={ClipboardCheck}>
    {!records.length?<div className="p-6 text-sm text-slate-500">No production handoff has been approved yet.</div>:<div className="grid gap-4 p-5">{records.map((entry)=>{
      const deposit=entry.metadata?.deposit||{},handoff=entry.metadata?.handoff||{};
      const confirmations=[["Scope",handoff.scopeConfirmed],["Selections",handoff.selectionsConfirmed],["Schedule",handoff.scheduleConfirmed],["Permit plan",handoff.permitPlanConfirmed]];
      return <article key={entry.id} className="rounded-xl border border-slate-200 p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-bold text-slate-950">{entry.title||"Production handoff"}</h3><p className="mt-1 text-xs text-slate-500">Owner: {handoff.owner||entry.assignee||"Unassigned"}</p></div><span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700">{entry.status||"Recorded"}</span></div><div className="mt-4 grid gap-2 sm:grid-cols-2"><div className="rounded-lg bg-slate-50 p-3"><p className="text-[10px] font-bold uppercase text-slate-400">External deposit disposition</p><p className="mt-1 text-sm font-semibold capitalize">{String(deposit.status||"pending").replaceAll("_"," ")}</p>{deposit.amount!=null?<p className="text-xs text-slate-500">${Number(deposit.amount).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}</p>:null}{deposit.reference?<p className="text-xs text-slate-500">Reference: {deposit.reference}</p>:null}</div><div className="rounded-lg bg-slate-50 p-3"><p className="text-[10px] font-bold uppercase text-slate-400">Next action</p><p className="mt-1 text-sm">{entry.metadata?.nextAction||"Not specified"}</p></div></div><div className="mt-3 flex flex-wrap gap-2">{confirmations.map(([label,confirmed])=><span key={label} className={`rounded-full px-2.5 py-1 text-xs font-bold ${confirmed?"bg-emerald-50 text-emerald-700":"bg-amber-50 text-amber-800"}`}>{label}: {confirmed?"confirmed":"not confirmed"}</span>)}</div>{handoff.nextAppointment?<p className="mt-3 text-sm text-slate-600">Next appointment: {handoff.nextAppointment}</p>:null}{handoff.notes?<p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">{handoff.notes}</p>:null}<p className="mt-3 text-[11px] text-slate-400">This records an external payment attestation; it does not process or independently verify funds.</p></article>;
    })}</div>}
  </Panel>;
}
function HistoryItem({ title, date }) {
  return (
    <div className="relative pb-6">
      <span className="absolute -left-[31px] top-1 h-2.5 w-2.5 rounded-full bg-[#D1B064] ring-4 ring-white" />
      <p className="font-medium">{title}</p>
      <p className="text-xs text-slate-500">
        {new Date(date).toLocaleString()}
      </p>
    </div>
  );
}
function PresentationUploads({ customer }) {
  const [items, setItems] = useState(() =>
    (customer.entries || []).filter((entry) => entry.kind === "presentation"),
  );
  const [uploading, setUploading] = useState(false);
  async function upload(event) {
    const files = [...event.target.files];
    setUploading(true);
    try {
      for (const file of files) {
        const entry = await customerR2Upload(file, {
          customerId: customer.id,
          kind: "presentation",
        });
        setItems((current) => [entry, ...current]);
      }
    } finally {
      setUploading(false);
      event.target.value = "";
    }
  }
  return (
    <Panel
      title="Presentations"
      icon={Presentation}
      action={
        <label className={`${button} cursor-pointer border-[#D1B064] bg-[#D1B064]`}>
          <Upload className="h-4 w-4" />
          {uploading ? "Uploading…" : "Upload presentation"}
          <input
            type="file"
            multiple
            disabled={uploading}
            className="hidden"
            accept=".ppt,.pptx,.pps,.ppsx,.odp,.pdf,.key,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation"
            onChange={upload}
          />
        </label>
      }
    >
      <p className="mb-4 text-xs text-slate-500">
        Supported: PPT, PPTX, PPS, PPSX, ODP, PDF, and Keynote (.key).
      </p>
      {items.length ? (
        <div className="divide-y rounded-xl border border-slate-200">
          {items.map((item) => (
            <div key={item.id} className="flex items-center gap-3 p-4">
              <Presentation className="h-5 w-5 text-[#A77A21]" />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{item.name || item.title}</p>
                <p className="text-xs text-slate-500">
                  {item.sizeBytes ? `${Math.ceil(item.sizeBytes / 1024)} KB · ` : ""}
                  {new Date(item.createdAt).toLocaleDateString()}
                </p>
              </div>
              <a href={`/api/dashboard/customers/${customer.id}/files/${item.id}`} target="_blank" rel="noreferrer" className="rounded p-2 hover:bg-slate-100" aria-label="Open presentation"><ExternalLink className="h-4 w-4" /></a>
              <a href={`/api/dashboard/customers/${customer.id}/files/${item.id}?download=1`} download className="rounded p-2 hover:bg-slate-100" aria-label="Download presentation"><Download className="h-4 w-4" /></a>
            </div>
          ))}
        </div>
      ) : (
        <Empty icon={Presentation} title="No presentations uploaded" text="Upload the homeowner's PowerPoint, Keynote, OpenDocument, or PDF presentation." />
      )}
    </Panel>
  );
}
function PresentationCenter({ customer }) {
  const [mode, setMode] = useState("dynamic");
  return (
    <div className="rounded-2xl border border-slate-200 bg-white">
      <div className="flex border-b border-slate-200 p-1">
        <button
          onClick={() => setMode("dynamic")}
          className={`flex-1 rounded-lg border px-3 py-2 text-xs font-semibold ${mode === "dynamic" ? "border-[#D1B064] bg-[#FFF8E5] text-[#765513]" : "border-transparent text-slate-500 hover:bg-slate-100"}`}
        >
          Dynamic
        </button>
        <button
          onClick={() => setMode("existing")}
          className={`flex-1 rounded-lg border px-3 py-2 text-xs font-semibold ${mode === "existing" ? "border-[#D1B064] bg-[#FFF8E5] text-[#765513]" : "border-transparent text-slate-500 hover:bg-slate-100"}`}
        >
          Existing
        </button>
        <button
          onClick={() => setMode("templates")}
          className={`flex-1 rounded-lg border px-3 py-2 text-xs font-semibold ${mode === "templates" ? "border-[#D1B064] bg-[#FFF8E5] text-[#765513]" : "border-transparent text-slate-500 hover:bg-slate-100"}`}
        >
          Templates
        </button>
      </div>
      {mode === "dynamic" ? (
        <div className="[&>div]:border-0 [&>div]:shadow-none">
          <Presentations customer={customer} />
        </div>
      ) : mode === "existing" ? (
        <ExistingPresentations customer={customer} />
      ) : (
        <TemplateManager customer={customer} />
      )}
    </div>
  );
}
function ExistingPresentations({ customer }) {
  const saved = (customer.entries || []).filter(
    (e) => e.metadata?.presentation && !e.metadata?.presentationTemplate,
  );
  const [selected, setSelected] = useState(saved[0]?.id || "");
  const entry = saved.find((e) => e.id === selected);
  return (
    <div className="p-5">
      <h3 className="font-semibold">Saved presentations</h3>
      {saved.length ? (
        <>
          <SiteSelect
            className={`${input} mt-3`}
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
          >
            {saved.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
              </option>
            ))}
          </SiteSelect>
          <ol className="mt-4 space-y-1">
            {(entry?.metadata?.slides || []).map((slide, index) => (
              <li
                key={`${slide}-${index}`}
                className="rounded border border-slate-200 px-3 py-2 text-xs"
              >
                <span className="mr-2 text-slate-400">{index + 1}.</span>
                {slide}
              </li>
            ))}
          </ol>
          <button
            onClick={() => window.print()}
            className={`${button} mt-4 min-h-9 border-[#D1B064] bg-[#D1B064] text-xs`}
          >
            Present selected
          </button>
        </>
      ) : (
        <p className="mt-3 text-sm text-slate-500">
          No saved presentations yet.
        </p>
      )}
    </div>
  );
}
function TemplateManager({ customer }) {
  const saved = (customer.entries || []).filter(
    (e) => e.metadata?.presentationTemplate,
  );
  const [saving, setSaving] = useState(false);
  async function add() {
    const title = prompt("Template name");
    if (!title) return;
    const slideText = prompt(
      "Slide names, separated by commas",
      "Welcome, Goals, Existing conditions, Options, Investment, Next steps",
    );
    const slides = String(slideText || "")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    if (!slides.length) return;
    setSaving(true);
    try {
      const response = await fetch(
        `/api/dashboard/customers/${customer.id}/entries`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "note",
            title,
            body: "Saved presentation template",
            metadata: {
              presentation: true,
              presentationTemplate: true,
              template: title,
              slides,
            },
          }),
        },
      );
      if (!response.ok) throw new Error("Unable to save template.");
      window.location.reload();
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="p-5">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Manage templates</h3>
        <button
          disabled={saving}
          onClick={add}
          className="text-xs font-semibold text-[#765513] underline"
        >
          Add template
        </button>
      </div>
      <div className="mt-3 space-y-2">
        {saved.length ? (
          saved.map((e) => (
            <div key={e.id} className="rounded-lg border border-slate-200 p-3">
              <b className="text-xs">{e.title}</b>
              <p className="mt-1 text-[11px] text-slate-500">
                {e.metadata?.slides?.length || 0} slides
              </p>
            </div>
          ))
        ) : (
          <p className="text-sm text-slate-500">
            No custom templates. Add one for this homeowner workflow.
          </p>
        )}
      </div>
    </div>
  );
}
function Presentations({ customer }) {
  const templates = {
    "Roofing consultation": [
      "Welcome",
      "Homeowner goals",
      "Roof inspection",
      "Material options",
      "Warranty",
      "Investment",
      "Next steps",
    ],
    "Window replacement": [
      "Welcome",
      "Project goals",
      "Existing windows",
      "Product options",
      "Energy performance",
      "Investment",
      "Next steps",
    ],
    "Remodeling vision": [
      "Welcome",
      "Vision",
      "Existing conditions",
      "Design direction",
      "Scope",
      "Investment",
      "Next steps",
    ],
  };
  const existing = (customer.entries || []).filter(
    (e) => e.metadata?.presentation,
  );
  const [template, setTemplate] = useState(Object.keys(templates)[0]),
    [slides, setSlides] = useState(templates[Object.keys(templates)[0]]),
    [saving, setSaving] = useState(false);
  function choose(value) {
    setTemplate(value);
    setSlides([...templates[value]]);
  }
  function move(index, delta) {
    const target = index + delta;
    if (target < 0 || target >= slides.length) return;
    setSlides((list) => {
      const next = [...list];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }
  async function save() {
    setSaving(true);
    try {
      const response = await fetch(
        `/api/dashboard/customers/${customer.id}/entries`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "note",
            title: `${template} · ${new Date().toLocaleDateString()}`,
            body: "Saved customer presentation",
            metadata: { presentation: true, template, slides },
          }),
        },
      );
      if (!response.ok) throw new Error("Unable to save presentation.");
      window.location.reload();
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5">
      <span className="inline-flex rounded-xl bg-[#FFF8E5] p-3 text-[#A77A21]">
        <Presentation className="h-5 w-5" />
      </span>
      <h3 className="mt-4 font-semibold">Presentations</h3>
      <SiteSelect
        className={`${input} mt-3`}
        value={template}
        onChange={(e) => choose(e.target.value)}
      >
        {Object.keys(templates).map((x) => (
          <option key={x}>{x}</option>
        ))}
      </SiteSelect>
      <div className="mt-3 max-h-40 space-y-1 overflow-auto">
        {slides.map((slide, i) => (
          <div
            key={`${slide}-${i}`}
            className="flex items-center gap-2 rounded border border-slate-200 px-2 py-1.5 text-xs"
          >
            <span className="w-5 text-slate-400">{i + 1}</span>
            <span className="flex-1">{slide}</span>
            <button onClick={() => move(i, -1)} aria-label="Move slide up">
              ↑
            </button>
            <button onClick={() => move(i, 1)} aria-label="Move slide down">
              ↓
            </button>
          </div>
        ))}
      </div>
      <div className="mt-4 flex gap-2">
        <button
          onClick={save}
          disabled={saving}
          className={`${button} min-h-9 border-[#D1B064] bg-[#D1B064] text-xs`}
        >
          {saving ? "Saving…" : "Save presentation"}
        </button>
        <button
          onClick={() => window.print()}
          className={`${button} min-h-9 border-slate-200 bg-white text-xs`}
        >
          Present
        </button>
      </div>
      <p className="mt-3 text-xs text-slate-500">
        {existing.length} saved presentation{existing.length === 1 ? "" : "s"}
      </p>
    </div>
  );
}
function Estimates({ customer, onUpdate }) {
  const existing = (customer.entries || []).filter(
    (entry) => entry.metadata?.estimate,
  );
  const isGovernmentProject = (customer.labels || []).includes("Government project");
  const [editing, setEditing] = useState(null);
  const [comparingEstimates, setComparingEstimates] = useState(false);
  const [selectedEstimateIds, setSelectedEstimateIds] = useState([]);
  const [generatingProposals, setGeneratingProposals] = useState(false);
  const proposalGenerationLock = useRef(false);
  const [proposalError, setProposalError] = useState("");
  const [pendingRemove, setPendingRemove] = useState(null);
  const [removing, setRemoving] = useState(false);
  const [notice, setNotice] = useState(null);
  const [canManageSettings, setCanManageSettings] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(()=>{let cancelled=false;fetch("/api/dashboard/estimate-settings",{cache:"no-store"}).then(async response=>({ok:response.ok,payload:await response.json()})).then(({ok,payload})=>{if(!cancelled)setCanManageSettings(ok&&Boolean(payload.canManage))}).catch(()=>{});return()=>{cancelled=true}},[]);

  async function generateProposals() {
    if (!selectedEstimateIds.length || proposalGenerationLock.current) return;
    proposalGenerationLock.current = true;
    setGeneratingProposals(true);
    setProposalError("");
    try {
      for (const estimateId of selectedEstimateIds) {
        const response = await fetch(`/api/dashboard/customers/${customer.id}/entries/${estimateId}/proposal`, { method: "POST" });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || "Unable to generate a proposal.");
        await onUpdate({ fileEntry: payload.entry });
      }
      setSelectedEstimateIds([]);
      const generatedCount=selectedEstimateIds.length;
      setNotice({title:`${generatedCount} proposal${generatedCount===1?"":"s"} generated`,description:`The new file${generatedCount===1?" is":"s are"} available in this Customer’s Proposal section.`});
    } catch (error) {
      setProposalError(error.message || "Unable to generate the proposals.");
    } finally {
      proposalGenerationLock.current = false;
      setGeneratingProposals(false);
    }
  }

  async function remove(){const entry=pendingRemove;if(!entry)return;setRemoving(true);setProposalError("");try{const response=await fetch(`/api/dashboard/customers/${customer.id}/entries/${entry.id}`,{method:"DELETE"});const payload=await response.json().catch(()=>({}));if(!response.ok)throw new Error(payload.error||"Unable to delete estimate.");await onUpdate({estimateDelete:entry.id});setSelectedEstimateIds(current=>current.filter(id=>String(id)!==String(entry.id)));setPendingRemove(null);}catch(removeError){setProposalError(removeError.message||"Unable to delete estimate.");}finally{setRemoving(false);}}

  function download(entry, kind = "json") {
    const metadata = entry.metadata || {};
    const rows = metadata.lineItems || [];
    let content;
    let extension;
    if (kind === "lines") {
      content = `Description,Quantity,Unit,Unit Price,Total\n${rows.map((row) => `"${String(row.description || "").replaceAll('"', '""')}",${row.quantity},"${row.unit || "each"}",${Number(row.unitPrice || 0).toFixed(2)},${(Number(row.quantity || 0) * Number(row.unitPrice || 0)).toFixed(2)}`).join("\n")}`;
      extension = "-line-items.csv";
    } else if (kind === "financial") {
      content = buildEstimateFinancialCsv({customer,entry});
      extension = "-financial.csv";
    } else {
      content = JSON.stringify(
        {
          customer: {
            id: customer.id,
            name: customer.name,
            job: customer.jobName,
          },
          estimate: { id: entry.id, title: entry.title, ...metadata },
        },
        null,
        2,
      );
      extension = ".json";
    }
    const blob = new Blob([content], {
      type: kind === "json" ? "application/json" : "text/csv",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${entry.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}${extension}`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  const comparison = existing.filter((estimate) => selectedEstimateIds.includes(estimate.id));
  const showEstimateAmount = (entry) => showsEstimateField(entry.metadata?.pricingVisibility, "estimateList", "edit");
  const showEstimateAmountColumn = existing.some(showEstimateAmount);

  if (editing) return <EstimateEditor customer={customer} entry={editing} onDocumentAttached={(fileEntry) => onUpdate({ fileEntry })} onClose={()=>setEditing(null)} onSaved={async entry=>{await onUpdate({estimateEntry:entry});setEditing(null);}}/>;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5">
      <span className="inline-flex rounded-xl bg-[#FFF8E5] p-3 text-[#A77A21]">
        <FileText className="h-5 w-5" />
      </span>
      <div className="mt-4 flex items-center justify-between gap-2">
        <h3 className="font-semibold">Estimates</h3>
        <div className="flex items-center gap-2">{canManageSettings?<button type="button" onClick={()=>setSettingsOpen(current=>!current)} aria-expanded={settingsOpen} aria-controls="global-estimate-settings" className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold"><Settings2 className="h-3.5 w-3.5"/>{settingsOpen?"Hide settings":"Settings"}</button>:null}{isGovernmentProject ? <a
          href={`/dashboard?tab=bidops&bidCaseCustomerId=${encodeURIComponent(customer.id)}`}
          className="rounded-lg bg-[#171717] px-3 py-2 text-xs font-semibold text-white"
        >Open BidCase</a> : <button
          onClick={() =>
            setEditing({
              title: "Primary estimate",
              metadata: {
                estimate: true,
                status: "Draft",
                taxRate: 0,
                lineItems: [],
              },
            })
          }
          className="text-xs font-semibold text-[#765513] underline"
        >
          Add estimate
        </button>}</div>
      </div>
      {settingsOpen?<div id="global-estimate-settings" role="region" aria-label="Global estimate settings" className="mt-4"><EstimateGlobalSettings/></div>:null}
      {existing.length ? <div className="mt-4 flex flex-col gap-3 rounded-xl border border-[#E7D39D] bg-[#FFFBF0] p-4 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-sm font-bold text-[#765513]">Choose one or more estimates</p><p className="mt-1 text-xs text-[#765513]">A separate homeowner Proposal will be generated for every selected estimate and saved in the Proposal section.</p></div><button type="button" onClick={generateProposals} disabled={!selectedEstimateIds.length || generatingProposals} className={`${button} shrink-0 border-[#D1B064] bg-[#D1B064] disabled:cursor-not-allowed disabled:opacity-50`}>{generatingProposals ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}{generatingProposals ? "Building proposals…" : `Generate Proposal${selectedEstimateIds.length === 1 ? "" : "s"}`}</button></div> : null}
      {comparison.length >= 2 && comparison.length <= 3 && (
        <button type="button" className={`${button} mt-3`} onClick={() => setComparingEstimates(true)}>Compare prices</button>
      )}
      {comparingEstimates && (
        <WorkWindow title="Estimate price comparison" onClose={() => setComparingEstimates(false)} wide>
          <div className="overflow-x-auto p-5">
            <table className="w-full text-sm">
              <thead><tr><th className="text-left">Pricing</th>{comparison.map((estimate) =>
                <th className="px-3 text-right" key={estimate.id}>{estimate.title}</th>
              )}</tr></thead>
              <tbody>{[["subtotal", "Subtotal"], ["optionsSubtotal", "Options"], ["discount", "Discount"], ["tax", "Sales tax"], ["total", "Total"]].map(([key, label]) =>
                <tr key={key} className="border-t">
                  <th scope="row" className="py-2 text-left">{label}</th>
                  {comparison.map((estimate) => {
                    const metadata = estimate.metadata;
                    const field = { optionsSubtotal: "optionTotal", discount: "discounts" }[key] ?? "totalSection";
                    const show = showsEstimateField(metadata.pricingVisibility, field, "presentation") &&
                      showsEstimateField(metadata.pricingVisibility, "totalSection", "presentation");
                    return <td key={estimate.id} className="px-3 text-right">{show
                      ? Number(metadata[key] || 0).toLocaleString("en-US", { style: "currency", currency: "USD" })
                      : null}</td>;
                  })}
                </tr>
              )}</tbody>
            </table>
          </div>
        </WorkWindow>
      )}
      {proposalError&&!pendingRemove ? <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{proposalError}</p> : null}
      {isGovernmentProject ? <div className="relative mt-4 overflow-hidden rounded-xl border border-[#E7D39D] bg-[#FFFBF0] p-4">
        <div className="absolute inset-0 bg-white/20 backdrop-blur-[1px]" aria-hidden="true" />
        <div className="relative">
          <p className="text-sm font-bold text-[#765513]">Government estimate creation is managed by BidOps</p>
          <p className="mt-1 text-xs leading-5 text-[#765513]">Open the linked BidCase to qualify the opportunity, resolve compliance requirements, and create its Customer estimate. Existing estimates remain available below.</p>
        </div>
      </div> : null}
      <div className="mt-4 overflow-x-auto rounded-xl border">
        {<AnimatePresence>{existing.length ? (
          <table className="min-w-[940px] w-full text-left text-sm"><thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-400"><tr><th className="px-4 py-3">Select</th><th className="px-4 py-3">Name</th><th className="px-4 py-3">Last updated</th><th className="px-4 py-3">Products</th><th className="px-4 py-3">Status</th>{showEstimateAmountColumn && <th className="px-4 py-3">Amount</th>}<th className="px-4 py-3">Actions</th></tr></thead><tbody className="divide-y">{existing.map(entry=><tr key={entry.id} className={selectedEstimateIds.includes(entry.id)?"bg-[#FFF8E5]":"hover:bg-slate-50"}><td className="px-4 py-4"><button type="button" onClick={()=>setSelectedEstimateIds(current=>current.includes(entry.id)?current.filter(id=>id!==entry.id):[...current,entry.id])} aria-label={`Select ${entry.title} for proposal`} aria-pressed={selectedEstimateIds.includes(entry.id)} className={`grid h-8 w-8 place-items-center rounded-lg border-2 ${selectedEstimateIds.includes(entry.id)?"border-[#A77A21] bg-[#D1B064] text-slate-950":"border-slate-300 bg-white text-transparent"}`}><Check className="h-4 w-4"/></button></td><td className="px-4 py-4"><button onClick={()=>setEditing(entry)} className="font-bold text-slate-950 hover:underline">{entry.title}</button><p className="mt-1 text-xs text-slate-400">#{entry.id}</p></td><td className="px-4 py-4 text-slate-600">{new Date(entry.metadata?.updatedAt||entry.updatedAt||entry.createdAt).toLocaleString()}</td><td className="px-4 py-4 font-bold">{entry.metadata?.lineItems?.length||0}</td><td className="px-4 py-4"><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold">{entry.metadata?.status||"Draft"}</span></td>{showEstimateAmountColumn && <td className="px-4 py-4 font-black">{showEstimateAmount(entry) ? `$${Number(entry.metadata?.total || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : null}</td>}<td className="px-4 py-4"><div className="flex flex-wrap gap-1"><button onClick={()=>setEditing(entry)} title="Edit estimate" className="rounded-lg border p-2"><Settings2 className="h-4 w-4"/></button><MenuDisclosure className="relative"><summary title="Download estimate PDF" aria-label={`Download ${entry.title} PDF`} className="flex cursor-pointer list-none items-center rounded-lg border p-2"><FileText className="h-4 w-4"/><ChevronDown className="ml-1 h-3 w-3"/></summary><AnimatedMenu className="absolute right-0 z-20 mt-1 w-40 rounded-lg border bg-white p-1 shadow-xl"><a href={`/api/dashboard/customers/${customer.id}/entries/${entry.id}/estimate-pdf?audience=customer`} className="block rounded px-3 py-2 text-xs font-semibold hover:bg-slate-50">Customer PDF</a><a href={`/api/dashboard/customers/${customer.id}/entries/${entry.id}/estimate-pdf?audience=sales`} className="block rounded px-3 py-2 text-xs font-semibold hover:bg-slate-50">Sales PDF</a></AnimatedMenu></MenuDisclosure>{!isGovernmentProject&&<button onClick={()=>setEditing({title:`${entry.title} (copy)`,metadata:{...entry.metadata,sourceEstimateId:entry.id},duplicate:true})} title="Duplicate" className="rounded-lg border p-2"><Copy className="h-4 w-4"/></button>}<button onClick={()=>download(entry,"lines")} title="Line items CSV" className="rounded-lg border p-2"><Download className="h-4 w-4"/></button><button onClick={()=>download(entry,"financial")} title="Financial CSV" className="rounded-lg border p-2"><ClipboardCheck className="h-4 w-4"/></button><button onClick={()=>{setProposalError("");setPendingRemove(entry);}} title="Delete estimate" className="rounded-lg border border-red-200 p-2 text-red-600"><Trash2 className="h-4 w-4"/></button></div></td></tr>)}</tbody></table>
        ) : (
          <p className="p-8 text-center text-sm text-slate-500">
            No estimates saved for this job.
          </p>
        )}</AnimatePresence>}
      </div>
      <p className="mt-3 text-xs text-slate-500">
        Estimate records, editable line-item spreadsheets, duplication, and
        exports are live.
      </p>
      {pendingRemove?<CustomerActionModal title={`Delete ${pendingRemove.title}?`} description="This permanently deletes the estimate and cannot be undone. Existing generated documents are preserved as separate Customer files." confirmLabel="Delete estimate" destructive busy={removing} error={proposalError} onClose={()=>{setPendingRemove(null);setProposalError("");}} onConfirm={remove}/>:null}{notice?<CustomerNoticeModal title={notice.title} description={notice.description} onClose={()=>setNotice(null)}/>:null}
    </div>
  );
}

export function EstimateEditor({ customer, entry, onClose, onSaved, onDocumentAttached }) {
  const [title, setTitle] = useState(entry.title || "Estimate");
  const [status, setStatus] = useState(entry.metadata?.status || "Draft");
  const [lines, setLines] = useState(() =>
    (entry.metadata?.lineItems || []).map((line) => ({ ...line })),
  );
  const [saving, setSaving] = useState(false);
  const [catalog, setCatalog] = useState([]);
  const [catalogCategories, setCatalogCategories] = useState([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogTotal, setCatalogTotal] = useState(0);
  const [catalogOffset, setCatalogOffset] = useState(0);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [lineEditorOpen,setLineEditorOpen]=useState(false);
  const [lineDraft,setLineDraft]=useState(null);
  const [lineDraftError,setLineDraftError]=useState("");
  const [showLinePrice,setShowLinePrice]=useState(false);
  const [catalogQuery, setCatalogQuery] = useState("");
  const [catalogCategory, setCatalogCategory] = useState("");
  const [catalogSubcategory,setCatalogSubcategory]=useState("");
  const [catalogSubcategories,setCatalogSubcategories]=useState([]);
  const [configuring, setConfiguring] = useState(null);
  const [presets, setPresets] = useState([]);
  const [presetId, setPresetId] = useState("");
  const [pendingPreset, setPendingPreset] = useState(null);
  const [canManagePresets, setCanManagePresets] = useState(false);
  const [estimateSettings,setEstimateSettings]=useState(null);
  const [startDate, setStartDate] = useState(entry.metadata?.startDate || "");
  const [endDate, setEndDate] = useState(entry.metadata?.endDate || "");
  const [selectedDiscounts, setSelectedDiscounts] = useState(entry.metadata?.discountOptions ?? []);
  const [discountRate, setDiscountRate] = useState(Number(entry.metadata?.discountRate || 0));
  const [markupRate, setMarkupRate] = useState(Number(entry.metadata?.markupRate || 0));
  const [notes, setNotes] = useState(entry.metadata?.notes || "");
  const [estimateFiles,setEstimateFiles]=useState(entry.metadata?.files||[]);
  const [availableFiles,setAvailableFiles]=useState(()=>(customer.entries||[]).filter(item=>item.type==="file"));
  const [uploadingEstimateFile,setUploadingEstimateFile]=useState(false);
  const [presentationMode, setPresentationMode] = useState("");
  const [paymentOpen,setPaymentOpen]=useState(false);
  const [downPayment,setDownPayment]=useState(Number(entry.metadata?.downPaymentRate||10));
  const [apr,setApr]=useState(Number(entry.metadata?.apr||8.99));
  const [termMonths,setTermMonths]=useState(Number(entry.metadata?.termMonths||120));
  const [paymentScheduleId,setPaymentScheduleId]=useState(entry.metadata?.paymentScheduleId||"");
  const [attachingDocument, setAttachingDocument] = useState("");
  const [attachedDocumentRefs, setAttachedDocumentRefs] = useState([]);
  const [editorError,setEditorError]=useState("");
  const [presetDialogOpen,setPresetDialogOpen]=useState(false);
  const [presetName,setPresetName]=useState(title||"Estimate template");
  const [savingPreset,setSavingPreset]=useState(false);
  useEffect(()=>{if(!catalogOpen)return;let cancelled=false;fetch("/api/dashboard/catalog?view=categories",{cache:"no-store"}).then(response=>response.json()).then(payload=>{if(!cancelled)setCatalogCategories(payload.categories||[])}).catch(()=>{});return()=>{cancelled=true}},[catalogOpen]);
  useEffect(()=>{let cancelled=false;fetch("/api/dashboard/catalog/presets",{cache:"no-store"}).then(response=>response.json()).then(payload=>{if(!cancelled&&payload.ok){setPresets(payload.items||[]);setCanManagePresets(Boolean(payload.canManage));setEstimateSettings(payload.settings||null);if(!entry.id&&payload.settings){if(payload.settings.editor?.showProductSelector)setCatalogOpen(true);setDownPayment(Number(payload.settings.defaultDownPaymentRate||10));setApr(Number(payload.settings.defaultApr||8.99));setTermMonths(Number(payload.settings.defaultTermMonths||120));setPaymentScheduleId(payload.settings.paymentSchedules?.[0]?.id||"");}}}).catch(()=>{});return()=>{cancelled=true}},[entry.id]);
  useEffect(()=>{if(!catalogOpen||configuring)return;let cancelled=false;const timer=setTimeout(async()=>{setCatalogLoading(true);try{const params=new URLSearchParams({limit:"40",offset:String(catalogOffset)});if(catalogQuery)params.set("q",catalogQuery);if(catalogCategory)params.set("category",catalogCategory);if(catalogSubcategory)params.set("subcategory",catalogSubcategory);const response=await fetch(`/api/dashboard/catalog?${params}`,{cache:"no-store"});const payload=await response.json();if(!cancelled&&response.ok){setCatalog(current=>catalogOffset?[...current,...(payload.items||[])]:payload.items||[]);setCatalogTotal(payload.total||0)}}finally{if(!cancelled)setCatalogLoading(false)}},250);return()=>{cancelled=true;clearTimeout(timer)}},[catalogOpen,catalogQuery,catalogCategory,catalogSubcategory,catalogOffset,configuring]);
  function changeCatalogQuery(value){setCatalogQuery(value);setCatalogOffset(0);setCatalog([]);}
  async function changeCatalogCategory(value){setCatalogCategory(value);setCatalogSubcategory("");setCatalogOffset(0);setCatalog([]);if(!value)return setCatalogSubcategories([]);const response=await fetch(`/api/dashboard/catalog?view=categories&category=${encodeURIComponent(value)}`,{cache:"no-store"}),payload=await response.json();if(response.ok)setCatalogSubcategories(payload.subcategories||[]);}
  function changeCatalogSubcategory(value){setCatalogSubcategory(value);setCatalogOffset(0);setCatalog([]);}
  const pricingVisibility = estimateSettings?.pricingVisibility ?? entry.metadata?.pricingVisibility;
  const showDetail = showsEstimateField(pricingVisibility, "detailedPricing", "edit");
  const showUnitPrice = showsEstimateField(pricingVisibility, "unitPrice", "edit");
  const showMeasurements = showsEstimateField(pricingVisibility, "measurements", "edit");
  const showOptionTotal = showsEstimateField(pricingVisibility, "optionTotal", "edit");
  const showTotalSection = showsEstimateField(pricingVisibility, "totalSection", "edit");
  const showLineItemPricing = showsEstimateField(pricingVisibility, "lineItemPricing", "edit");
  const showDiscounts = showsEstimateField(pricingVisibility, "discounts", "edit");
  const salesTax = entry.id || entry.duplicate ? entry.metadata?.salesTax : estimateSettings?.salesTax;
  const taxRates = estimateSalesTaxRates(salesTax);
  const savedSchedule = entry.metadata?.paymentSchedule;
  const selectedPaymentSchedule = paymentScheduleId
    ? (savedSchedule?.id === paymentScheduleId ? savedSchedule : estimateSettings?.paymentSchedules?.find((schedule) => schedule.id === paymentScheduleId)) ?? null
    : null;
  const maximumDiscountRate = entry.metadata?.maximumDiscountRate ?? estimateSettings?.maximumDiscountRate ?? 100;
  const availableDiscounts = [...selectedDiscounts, ...(estimateSettings?.discountOptions ?? []).filter((option) =>
    !selectedDiscounts.some((selected) => selected.id === option.id))];
  const { subtotal, optionsSubtotal, discount, markup, tax, total } =
    calculateEstimateTotals(lines, { discountRate, markupRate, discountOptions: selectedDiscounts, maximumDiscountRate, ...taxRates });
  const internalCost=lines.filter(isIncludedEstimateLine).reduce((sum,line)=>sum+Number(line.quantity||0)*Number(line.unitCost||0),0);
  const preTaxRevenue=subtotal-discount+markup;
  const grossProfit=preTaxRevenue-internalCost;
  const grossMargin=preTaxRevenue>0?grossProfit/preTaxRevenue*100:0;
  let commissionRows = [];
  let commissionError = "";
  if (estimateSettings?.commission?.method && estimateSettings.commission.method !== "off") {
    try {
      commissionRows = calculateEstimateCommission(estimateSettings.commission, {
        salePrice: preTaxRevenue, cost: internalCost, total, discount,
        financedAmount: calculateMonthlyPayment({ total, downPaymentRate: downPayment }).principal,
        subtotal, taxRate: taxRates.taxRate, tax,
      }).filter((row) => row.display !== "hidden");
    } catch (error) {
      commissionError = error.message;
    }
  }
  const visibleCatalog=catalog;
  function addCatalogItem(product, configuration = null) {
    function makeLine(item) {
      const draft = {
        id: crypto.randomUUID(), catalogProductId: product.id, category: product.category,
        subcategory: product.subcategory, productName: product.name,
        description: item?.name || product.name, details: product.description || "",
        imageUrl: product.imageUrl || "", imageUpdatedAt: product.updatedAt || "",
        quantity: 1, unit: item?.unit || product.unit || "each",
        unitCost: Number(item?.unitCost ?? product.unitCost ?? 0),
        discountable: product.metadata?.discountable !== false,
        markupable: product.metadata?.markupable !== false,
        lineType: product.metadata?.lineType === "labor" ? "labor" : "product",
        taxable: Boolean(product.taxable), group: "Included", optional: false,
        configuration: item?.selections || [], files: [],
      };
      return catalogEstimatePrice(draft, Number(item?.unitPrice ?? product.unitPrice ?? 0), estimateSettings);
    }
    setConfiguring(null);
    setCatalogOpen(false);
    if (configuration?.items) {
      const items = configuration.items.map(makeLine);
      setLines((current) => [...current, ...items]);
      return;
    }
    setLineDraft(makeLine(configuration));
    setLineDraftError("");
    setShowLinePrice(false);
    setLineEditorOpen(true);
  }
  function beginLineItem(){setMeasurementItems([]);setLineDraft(null);setLineDraftError("");setCatalogQuery("");setCatalogCategory("");setCatalogSubcategory("");setCatalogSubcategories([]);setCatalogOffset(0);setCatalog([]);setConfiguring(null);setCatalogOpen(true);}
  function beginCustomLine(){setLineDraft({id:crypto.randomUUID(),catalogProductId:null,category:"Custom",subcategory:"",productName:"Custom line item",description:"",details:"",quantity:1,unit:"ea",unitCost:0,unitPrice:0,taxable:false,group:"Included",optional:false,configuration:[],files:[],custom:true});setLineDraftError("");setShowLinePrice(true);setCatalogOpen(false);setLineEditorOpen(true);}
  const measurementLinks = (customer.entries || []).filter((item) =>
    item.type === "measurement_link" && item.metadata?.measurementId && (
      !estimateSettings?.measurements ||
      estimateSettings.measurements.estimateCategories.includes(item.metadata.category || classifyEstimateMeasurement(item.kind))
    )
  );
  const [measurementItems, setMeasurementItems] = useState([]);
  const [measurementBusy, setMeasurementBusy] = useState(false);
  async function loadLineMeasurements(id) {
    setMeasurementItems([]);
    if (!id) return;
    setMeasurementBusy(true);
    setLineDraftError("");
    try {
      const response = await fetch(`/api/dashboard/measurements/${encodeURIComponent(id)}`, { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Unable to read the measurements.");
      setMeasurementItems((payload.record?.items ?? []).filter((item) =>
        item.unit && Number.isFinite(Number(item.value)) && Number(item.value) > 0
      ).map((item) => ({ ...item, measurementId: id })));
    } catch (error) {
      setLineDraftError(error.message);
    } finally {
      setMeasurementBusy(false);
    }
  }

  function saveLineDraft(){const name=String(lineDraft?.description||"").trim();if(!lineDraft?.catalogProductId&&!lineDraft?.custom)return setLineDraftError("Choose a concrete Catalog product or switch to a custom item.");if(!name)return setLineDraftError("Enter a line item name.");if(!Number.isFinite(Number(lineDraft.quantity))||Number(lineDraft.quantity)<=0)return setLineDraftError("Quantity must be greater than zero.");if(!String(lineDraft.unit||"").trim())return setLineDraftError("Choose a unit.");if(!Number.isFinite(Number(lineDraft.unitPrice))||Number(lineDraft.unitPrice)<0)return setLineDraftError("Unit price must be zero or greater.");setLines(current=>[...current,{...lineDraft,description:name,details:String(lineDraft.details||"").trim(),quantity:Number(lineDraft.quantity),unitCost:Number(lineDraft.unitCost||0),unitPrice:Number(lineDraft.unitPrice||0)}]);setLineEditorOpen(false);setLineDraft(null);}
  async function uploadLineFiles(event){const files=[...event.target.files];setUploadingEstimateFile(true);setLineDraftError("");try{for(const file of files){const uploaded=await customerR2Upload(file,{customerId:customer.id,kind:"proposal",metadata:{customerSection:"Estimates",source:"estimate_line_attachment"}});const attachment={id:uploaded.id,name:uploaded.name||uploaded.title,mimeType:uploaded.mimeType||"",sizeBytes:uploaded.sizeBytes||0};setAvailableFiles(current=>[uploaded,...current]);setLineDraft(current=>({...current,files:[...(current?.files||[]),attachment]}));}}catch(error){setLineDraftError(error.message||"Unable to upload line item file.");}finally{setUploadingEstimateFile(false);event.target.value="";}}
  const chooseCatalogProduct=async product=>{if(!product.metadata?.isConfigurable&&!product.metadata?.optionGroupCount)return addCatalogItem(product);setCatalogLoading(true);setEditorError("");try{const response=await fetch(`/api/dashboard/catalog/${product.id}`,{cache:"no-store"}),payload=await response.json();if(!response.ok)throw new Error(payload.error);if(payload.item.metadata?.optionGroups?.length)setConfiguring(payload.item);else addCatalogItem(payload.item);}catch(error){setEditorError(error.message||"Unable to load product configuration.");}finally{setCatalogLoading(false)}};
  function addPresetItems(preset, replace) {
    const items = preset.items.map((line) => ({ ...line, id: crypto.randomUUID() }));
    setLines((current) => replace ? items : [...current, ...items]);
    setPresetId(preset.id);
    setPendingPreset(null);
  }

  function applyPreset(id) {
    const preset = presets.find((value) => value.id === id);
    if (!preset) {
      setPresetId("");
      return;
    }
    const behavior = estimateSettings?.editor?.presetBehavior;
    if (behavior === "ask" && lines.length) {
      setPendingPreset(preset);
      return;
    }
    addPresetItems(preset, behavior === "replace");
  }
  const recommendedDocuments = matchingEstimateDocuments(estimateSettings?.documentRules, lines);
  async function attachRecommendedDocument(rule) {
    setAttachingDocument(rule.fileRef);
    setEditorError("");
    try {
      const result = await filesRequest("/api/dashboard/files", {
        method: "POST",
        body: JSON.stringify({ ref: rule.fileRef, target: "customer", customerId: String(customer.id), kind: "job_document" }),
      });
      if (result.entry) {
        setAvailableFiles((files) => [result.entry, ...files.filter((file) => file.id !== result.entry.id)]);
        await onDocumentAttached?.(result.entry);
      }
      setAttachedDocumentRefs((refs) => [...refs, rule.fileRef]);
    } catch (error) {
      setEditorError(error.message);
    } finally {
      setAttachingDocument("");
    }
  }
  function toggleEstimateFile(file){setEstimateFiles(current=>current.some(item=>item.id===file.id)?current.filter(item=>item.id!==file.id):[...current,{id:file.id,name:file.name||file.title,mimeType:file.mimeType||"",sizeBytes:file.sizeBytes||0}]);}
  async function uploadEstimateFiles(event){const files=[...event.target.files];setUploadingEstimateFile(true);setEditorError("");try{for(const file of files){const uploaded=await customerR2Upload(file,{customerId:customer.id,kind:"proposal",metadata:{customerSection:"Estimates",source:"estimate_attachment"}});setAvailableFiles(current=>[uploaded,...current]);setEstimateFiles(current=>[...current,{id:uploaded.id,name:uploaded.name||uploaded.title,mimeType:uploaded.mimeType||"",sizeBytes:uploaded.sizeBytes||0}]);}}catch(error){setEditorError(error.message||"Unable to upload estimate file.");}finally{setUploadingEstimateFile(false);event.target.value="";}}
  async function saveAsPreset(){if(!presetName.trim())return;setSavingPreset(true);setEditorError("");try{const response=await fetch("/api/dashboard/catalog/presets",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:presetName.trim(),description:`Created from ${title}`,category:customer.jobType||"",items:lines})}),payload=await response.json();if(!response.ok)throw new Error(payload.error||"Unable to save preset.");setPresets(current=>[...current,payload.item]);setPresetId(payload.item.id);setPresetDialogOpen(false);}catch(error){setEditorError(error.message||"Unable to save preset.");}finally{setSavingPreset(false);}}
  const updateLine = (index, field, value) =>
    setLines((current) =>
      current.map((line, lineIndex) =>
        lineIndex === index
          ? field === "markupPercent" ? priceEstimateLineWithMarkup(line, value) : { ...line, [field]: value }
          : line,
      ),
    );
  const duplicateLine=index=>setLines(current=>{const source=current[index];return [...current.slice(0,index+1),{...source,id:crypto.randomUUID(),description:`${source.description||"Line item"} (copy)`},...current.slice(index+1)]});
  const moveLine=(index,direction)=>setLines(current=>{const target=index+direction;if(target<0||target>=current.length)return current;const next=[...current];[next[index],next[target]]=[next[target],next[index]];return next;});
  const groupTotals=Object.entries(lines.reduce((groups,line)=>{const name=String(line.group||"Included").trim()||"Included";groups[name]=(groups[name]||0)+Number(line.quantity||0)*Number(line.unitPrice||0);return groups;},{}));

  async function save() {
    if (estimateSettings?.editor?.showEstimatedDates && startDate && endDate && endDate < startDate) {
      setEditorError("Estimated end date must be on or after the start date.");
      return;
    }
    setSaving(true);
    const metadata = {
      ...entry.metadata,
      estimate: true,
      status,
      taxRate: taxRates.taxRate,
      ...(salesTax ? { salesTax } : {}),
      ...(pricingVisibility ? { pricingVisibility } : {}),
      lineItems: lines,
      subtotal,
      optionsSubtotal,
      discountRate,
      ...(selectedDiscounts.length || entry.metadata?.discountOptions ? { discountOptions: selectedDiscounts, maximumDiscountRate } : {}),
      discount,
      markupRate,
      markup,
      tax,
      total,
      internalCost,
      grossProfit,
      grossMargin,
      startDate,
      endDate,
      notes,
      files:estimateFiles,
      downPaymentRate:downPayment,
      apr,
      termMonths,
      paymentScheduleId,
      paymentSchedule: selectedPaymentSchedule,
      updatedAt: new Date().toISOString(),
    };
    try {
      const isExisting = Boolean(entry.id && !entry.duplicate);
      const response = await fetch(
        isExisting
          ? `/api/dashboard/customers/${customer.id}/entries/${entry.id}`
          : `/api/dashboard/customers/${customer.id}/entries`,
        {
          method: isExisting ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            isExisting
              ? { title, metadata }
              : {
                  type: "note",
                  title,
                  body: "Saved customer estimate",
                  metadata,
                },
          ),
        },
      );
      const payload=await response.json().catch(()=>({}));
      if (!response.ok) throw new Error(payload.error||"Unable to save estimate.");
      await onSaved(payload.entry);
    } catch (saveError) {
      setEditorError(saveError.message||"Unable to save estimate.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[.16em] text-[#A77A21]">
              Estimate spreadsheet
            </p>
            <h2 className="mt-1 text-xl font-semibold">Edit line items</h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-2 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        {editorError?<p role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{editorError}</p>:null}
        <div className="mt-5 grid gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Field label="Estimate name" value={title} onChange={setTitle} />
          </div>
          <Select
            label="Status"
            value={status}
            onChange={setStatus}
            options={[
              "Draft",
              "Presented",
              "Accepted",
              "Declined",
              "Superseded",
            ]}
          />
        </div>
        {estimateSettings?.editor?.showEstimatedDates && (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-semibold">
              Estimated start date
              <input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)}
                className="mt-1 block w-full rounded-lg border bg-white px-3 py-2" />
            </label>
            <label className="text-sm font-semibold">
              Estimated end date
              <input type="date" value={endDate} min={startDate || undefined} onChange={(event) => setEndDate(event.target.value)}
                className="mt-1 block w-full rounded-lg border bg-white px-3 py-2" />
            </label>
          </div>
        )}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-bold">Included and optional work</h3><p className="text-xs text-slate-500">Apply a reusable preset, then add guided catalog or custom items below.</p></div><div className="flex flex-wrap gap-2"><SiteSelect aria-label="Apply estimate preset" value={presetId} onChange={event=>applyPreset(event.target.value)} className="h-10 max-w-56 rounded-lg border bg-white px-3 text-sm font-semibold"><option value="">Add preset / template…</option>{presets.map(preset=><option key={preset.id} value={preset.id}>{preset.category?`${preset.category} · `:""}{preset.name} ({preset.items.length})</option>)}</SiteSelect>{canManagePresets&&<button onClick={()=>{setPresetName(title||"Estimate template");setEditorError("");setPresetDialogOpen(true);}} disabled={!lines.length} className={`${button} border-slate-300 bg-white disabled:opacity-40`}><Copy className="h-4 w-4"/>Save as preset</button>}</div></div>
        <div className="mt-5 overflow-x-auto rounded-xl border border-slate-200">
          <table className="min-w-[1100px] w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="p-2">Group</th>
                <th className="p-2">Product / description</th>
                {showMeasurements && <th className="p-2">Qty</th>}
                {showMeasurements && <th className="p-2">Unit</th>}
                {taxRates.taxBasis !== "none" && <th className="p-2">Sales tax</th>}
                <th className="p-2">Unit cost</th>
                {showUnitPrice && <th className="p-2">Unit price</th>}
                {showDetail && <th className="p-2 text-right">Total</th>}
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => (
                <tr
                  key={line.id || index}
                  className="border-t border-slate-200"
                >
                  <td className="p-2"><SuggestedInput options={["Included","Options","Allowance","Change order","Labor","Materials","Permits"]} className={input} value={line.group||"Included"} onChange={event=>updateLine(index,"group",event.target.value)}/></td>
                  <td className="p-2">
                    <div className="flex items-start gap-2">{line.catalogProductId&&<ProductThumbnail product={{id:line.catalogProductId,imageUrl:line.imageUrl,updatedAt:line.imageUpdatedAt}} className="h-11 w-11"/>}<div className="min-w-0 flex-1"><input className={input} value={line.description || ""} placeholder="Product or service" onChange={(event) => updateLine(index, "description", event.target.value)}/>{line.verificationStatus==="Needs verification" && <p className="text-xs font-semibold text-amber-800">⚠ Verify product, options, and price</p>}<textarea className="mt-1 min-h-14 w-full rounded-lg border px-2 py-1 text-xs" value={line.details||""} placeholder="Scope, specifications, exclusions, or homeowner selections" onChange={event=>updateLine(index,"details",event.target.value)}/></div></div>
                  </td>
                  {showMeasurements && <>
                  <td className="p-2">
                    <input
                      className={input}
                      type="number"
                      min="0"
                      step="0.01"
                      value={line.quantity ?? 1}
                      onChange={(event) =>
                        updateLine(
                          index,
                          "quantity",
                          Number(event.target.value),
                        )
                      }
                    />
                  </td>
                  <td className="p-2">
                    <input
                      className={input}
                      value={line.unit || "each"}
                      onChange={(event) =>
                        updateLine(index, "unit", event.target.value)
                      }
                    />
                  </td>
                  </>}
                  {taxRates.taxBasis !== "none" && (
                    <td className="space-y-1 p-2">
                      <select aria-label={`Tax category for ${line.description || "line item"}`}
                        className={input} value={line.lineType === "labor" ? "labor" : "product"}
                        onChange={(event) => updateLine(index, "lineType", event.target.value)}>
                        <option value="product">Product</option>
                        <option value="labor">Labor</option>
                      </select>
                      <label className="flex items-center gap-1 text-xs">
                        <input type="checkbox" checked={line.taxable !== false}
                          onChange={(event) => updateLine(index, "taxable", event.target.checked)} />
                        Taxable
                      </label>
                    </td>
                  )}
                  <td className="p-2"><input className={input} type="number" min="0" step="0.01" value={line.unitCost??0} onChange={event=>updateLine(index,"unitCost",Number(event.target.value))}/></td>
                  {showUnitPrice && (
                  <td className="p-2">
                    <input
                      className={input}
                      type="number"
                      min="0"
                      step="0.01"
                      value={line.unitPrice ?? 0}
                      readOnly={Boolean(line.priceMarkup)}
                      onChange={(event) =>
                        updateLine(
                          index,
                          "unitPrice",
                          Number(event.target.value),
                        )
                      }
                    />
                    {line.priceMarkup && <label className="mt-1 block text-xs">Markup %
                      <input className={input} type="number" min={line.priceMarkup.minimum} max={line.priceMarkup.maximum}
                        step=".01" defaultValue={line.priceMarkup.percent}
                        onBlur={(event) => {
                          const updated = priceEstimateLineWithMarkup(line, event.target.value);
                          event.target.value = updated.priceMarkup.percent;
                          updateLine(index, "markupPercent", updated.priceMarkup.percent);
                        }} />
                    </label>}
                  </td>
                  )}
                  {showDetail && (
                  <td className="p-2 text-right font-semibold">
                    $
                    {(
                      Number(line.quantity || 0) * Number(line.unitPrice || 0)
                    ).toFixed(2)}
                  </td>
                  )}
                  <td className="p-2">
                    <div className="flex items-center gap-1"><button disabled={index===0} onClick={()=>moveLine(index,-1)} aria-label={`Move ${line.description||"line item"} up`} className="rounded border px-1.5 py-1 text-xs disabled:opacity-30">↑</button><button disabled={index===lines.length-1} onClick={()=>moveLine(index,1)} aria-label={`Move ${line.description||"line item"} down`} className="rounded border px-1.5 py-1 text-xs disabled:opacity-30">↓</button><button onClick={()=>duplicateLine(index)} aria-label={`Duplicate ${line.description||"line item"}`} className="rounded border p-1"><Copy className="h-3.5 w-3.5"/></button><button onClick={() => setLines((current) => current.filter((_, lineIndex) => lineIndex !== index))} aria-label="Remove line item" className="rounded p-1 text-rose-600"><Trash2 className="h-4 w-4" /></button></div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {showDetail && groupTotals.length>0&&<div className="mt-3 flex flex-wrap gap-2">{groupTotals.filter(([name]) => showOptionTotal || name.toLowerCase() !== "options").map(([name,amount])=><div key={name} className="rounded-lg border bg-white px-3 py-2 text-xs"><span className="font-semibold text-slate-500">{name}</span><b className="ml-2">${amount.toFixed(2)}</b>{name.toLowerCase()==="options"&&<span className="ml-1 text-slate-400">not included</span>}</div>)}</div>}

        <button
          onClick={beginLineItem}
          className={`${button} mt-3 border-slate-300 bg-white`}
        >
          <Plus className="h-4 w-4" />
          Add line item
        </button>
        {showDiscounts && availableDiscounts.length > 0 && (
          <fieldset className="mt-4 space-y-2 border-t pt-3">
            <legend className="font-semibold">Apply discounts</legend>
            {availableDiscounts.map((option) => {
              const selected = selectedDiscounts.some((item) => item.id === option.id);
              return <label key={option.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={selected} disabled={!selected && estimateSettings?.allowEstimateDiscounts === false}
                  onChange={(event) => setSelectedDiscounts((current) => event.target.checked
                    ? [...current, option] : current.filter((item) => item.id !== option.id))} />
                {option.code}{option.description ? ` · ${option.description}` : ""}
              </label>;
            })}
          </fieldset>
        )}
        {showTotalSection && <div className="ml-auto mt-5 max-w-xs space-y-2 rounded-xl bg-slate-50 p-4 text-sm">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <b>${subtotal.toFixed(2)}</b>
          </div>
          {showOptionTotal && <div className="flex justify-between text-slate-500"><span>Options (not included)</span><b>${optionsSubtotal.toFixed(2)}</b></div>}
          {showDiscounts && <div className="flex justify-between"><span>{selectedDiscounts.length ? "Discounts" : `Discount (${discountRate}%)`}</span><b>−${discount.toFixed(2)}</b></div>}
          <div className="flex justify-between"><span>Markup ({markupRate}%)</span><b>${markup.toFixed(2)}</b></div>
          <div className="flex justify-between border-t border-dashed border-slate-300 pt-2 text-slate-500"><span>Internal cost</span><b>${internalCost.toFixed(2)}</b></div>
          <div className="flex justify-between text-slate-500"><span>Gross profit</span><b className={grossProfit<0?"text-rose-600":"text-emerald-700"}>${grossProfit.toFixed(2)}</b></div>
          <div className="flex justify-between text-slate-500"><span>Gross margin</span><b className={grossMargin<0?"text-rose-600":"text-emerald-700"}>{grossMargin.toFixed(1)}%</b></div>
          {commissionRows.map((row) => <div className="flex justify-between text-slate-500" key={row.name}>
            <span>{row.title || row.name}</span>
            <b>{row.display === "currency" ? `$${row.amount.toFixed(2)}`
              : row.display === "percent" ? `${(row.amount * 100).toFixed(2)}%` : row.amount.toFixed(2)}</b>
          </div>)}
          {commissionError && <p className="text-xs text-rose-700">Commission preview unavailable. {commissionError}</p>}
          {taxRates.taxRate > 0 && (
            <div className="flex justify-between"><span>Sales tax ({taxRates.taxRate}%)</span><b>${tax.toFixed(2)}</b></div>
          )}
          <div className="flex justify-between border-t border-slate-200 pt-2 text-base">
            <span>Total</span>
            <b>${total.toFixed(2)}</b>
          </div>
        </div>}
        {recommendedDocuments.length > 0 && (
          <section className="mt-5 border-t pt-4">
            <h3 className="font-semibold">Documents for selected products</h3>
            <ul className="mt-2 divide-y">
              {recommendedDocuments.map((rule) => {
                const attached = attachedDocumentRefs.includes(rule.fileRef) ||
                  availableFiles.some((file) => file.metadata?.sourceFileRef === rule.fileRef ||
                    (file.metadata?.libraryFileId && `library:${file.metadata.libraryFileId}` === rule.fileRef));
                return <li key={rule.fileRef} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span>{rule.fileName}</span>
                  <button type="button" className={button} disabled={attached || Boolean(attachingDocument)}
                    onClick={() => attachRecommendedDocument(rule)}>
                    {attached ? "Attached" : attachingDocument === rule.fileRef ? "Attaching…" : "Attach to customer"}
                  </button>
                </li>;
              })}
            </ul>
          </section>
        )}
        <section className="mt-5 rounded-xl border p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-bold">Estimate files</h3><p className="text-xs text-slate-500">Attach plans, specifications, product sheets, photos, or proposal documents to this estimate.</p></div><label className={`${button} cursor-pointer border-slate-300 bg-white`}>{uploadingEstimateFile?<Loader2 className="h-4 w-4 animate-spin"/>:<Upload className="h-4 w-4"/>}{uploadingEstimateFile?"Uploading…":"Upload files"}<input type="file" multiple className="hidden" disabled={uploadingEstimateFile} onChange={uploadEstimateFiles}/></label></div>{availableFiles.length?<div className="mt-3 grid gap-2 sm:grid-cols-2">{availableFiles.map(file=>{const checked=estimateFiles.some(item=>item.id===file.id);return <label key={file.id} className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm ${checked?"border-[#D1B064] bg-[#FFF8E5]":"bg-white"}`}><input type="checkbox" checked={checked} onChange={()=>toggleEstimateFile(file)} className="h-4 w-4 accent-[#9b7a2f]"/><FileText className="h-4 w-4 text-[#9b7a2f]"/><span className="min-w-0 flex-1 truncate">{file.name||file.title}</span>{file.sizeBytes?<span className="text-[10px] text-slate-400">{Math.ceil(file.sizeBytes/1024)} KB</span>:null}</label>})}</div>:<p className="mt-3 rounded-lg bg-slate-50 p-4 text-center text-xs text-slate-500">No customer files yet. Upload the first estimate attachment above.</p>}</section>
        <label className="mt-5 block text-xs font-bold text-slate-500">Customer-facing scope notes, assumptions, exclusions, and payment terms<textarea value={notes} onChange={event=>setNotes(event.target.value)} className="mt-1 min-h-28 w-full rounded-xl border p-3 text-sm" placeholder="Describe included scope, exclusions, selections, warranty, payment schedule, and validity period…"/></label>
        <div className="mt-4 flex flex-wrap items-end justify-end gap-2">{estimateSettings?.paymentSchedules?.length?<label className="text-xs font-bold text-slate-500">Payment schedule<SiteSelect aria-label="Payment schedule" value={paymentScheduleId} onChange={event=>setPaymentScheduleId(event.target.value)} className="mt-1 h-10 min-w-52 rounded-lg border bg-white px-3 text-sm"><option value="">No schedule</option>{(savedSchedule && !estimateSettings.paymentSchedules.some(schedule=>schedule.id===savedSchedule.id) ? [...estimateSettings.paymentSchedules,savedSchedule] : estimateSettings.paymentSchedules).map(schedule=><option key={schedule.id} value={schedule.id}>{schedule.name}{schedule.requiredByLaw?" *":""}</option>)}</SiteSelect></label>:null}{estimateSettings?.editor?.showPaymentEstimator !== false && <button onClick={()=>setPaymentOpen(true)} className={`${button} border-slate-300 bg-white`}><Calculator className="h-4 w-4"/>Payment estimator</button>}</div>
        {(estimateSettings?.pricePresentation?.enabled || estimateSettings?.pricePresentation?.legacy) && (
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            {estimateSettings.pricePresentation.enabled && <button className={button} type="button" onClick={() => setPresentationMode("current")}>Price presentation</button>}
            {estimateSettings.pricePresentation.legacy && <button className={button} type="button" onClick={() => setPresentationMode("legacy")}>Legacy price presentation</button>}
          </div>
        )}
        {presentationMode && <EstimatePricePresentation
          settings={estimateSettings.pricePresentation} pricingVisibility={pricingVisibility} lines={lines}
          rates={{ discountRate, markupRate, maximumDiscountRate, ...taxRates }}
          discountOptions={estimateSettings.allowEstimateDiscounts === false ? [] : (estimateSettings.discountOptions ?? [])}
          selectedDiscounts={selectedDiscounts} schedules={estimateSettings.paymentSchedules ?? []}
          schedule={selectedPaymentSchedule} financingOptions={estimateSettings.financeOptions}
          downPaymentRate={downPayment} state={customer.state} legacy={presentationMode === "legacy"}
          onClose={() => setPresentationMode("")} onApply={({ discounts, scheduleId }) => {
            setSelectedDiscounts(discounts);
            setPaymentScheduleId(scheduleId);
            setPresentationMode("");
          }} />}
        <div className="mt-6 flex justify-end gap-2">
          <button
            onClick={onClose}
            className={`${button} border-slate-300 bg-white`}
          >
            Cancel
          </button>
          <button
            disabled={saving || !title.trim()}
            onClick={save}
            className={`${button} border-[#D1B064] bg-[#D1B064]`}
          >
            {saving ? "Saving…" : "Save estimate"}
          </button>
        </div>
        {pendingPreset && (
          <WorkWindow title={`Apply ${pendingPreset.name}`} onClose={() => setPendingPreset(null)}>
            <div className="space-y-4 p-6">
              <p className="text-sm text-slate-600">Add the preset items to this estimate or replace its current line items.</p>
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" className={button} onClick={() => setPendingPreset(null)}>Cancel</button>
                <button type="button" className={button} onClick={() => addPresetItems(pendingPreset, true)}>Replace items</button>
                <button type="button" className={button} onClick={() => addPresetItems(pendingPreset, false)}>Add items</button>
              </div>
            </div>
          </WorkWindow>
        )}
        {presetDialogOpen?<Modal onClose={savingPreset?()=>{}:()=>setPresetDialogOpen(false)}><form className="p-6" onSubmit={event=>{event.preventDefault();saveAsPreset();}}><p className="text-xs font-bold uppercase tracking-[.16em] text-[#A77A21]">Estimate template</p><h2 className="mt-2 text-xl font-semibold text-slate-950">Save as preset</h2><p className="mt-2 text-sm text-slate-600">Give this reusable estimate configuration a clear name.</p><label className="mt-5 block text-xs font-bold text-slate-500">Preset name<input autoFocus value={presetName} onChange={event=>setPresetName(event.target.value)} className={`${input} mt-1`} /></label>{editorError?<p role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{editorError}</p>:null}<div className="mt-6 flex justify-end gap-3"><button type="button" disabled={savingPreset} onClick={()=>setPresetDialogOpen(false)} className={`${button} border-slate-300 bg-white`}>Cancel</button><button disabled={savingPreset||!presetName.trim()} className={`${button} border-[#D1B064] bg-[#D1B064] disabled:opacity-50`}>{savingPreset?<Loader2 className="h-4 w-4 animate-spin"/>:null}{savingPreset?"Saving…":"Save preset"}</button></div></form></Modal>:null}
        {lineEditorOpen&&lineDraft?<div className="fixed inset-0 z-[65] overflow-y-auto bg-slate-950/60 p-4 sm:p-7" onMouseDown={()=>{setLineEditorOpen(false);setLineDraft(null)}}><section aria-label="Add Line Item" className="mx-auto w-full max-w-6xl rounded-2xl bg-white shadow-2xl" onMouseDown={event=>event.stopPropagation()}><header className="flex items-start justify-between border-b px-5 py-4 sm:px-7"><div><h2 className="text-xl font-black text-slate-950">Add Line Item</h2><p className="mt-1 text-xs text-slate-500">The estimate is unchanged until you save this complete item.</p></div><button type="button" aria-label="Close line item" onClick={()=>{setLineEditorOpen(false);setLineDraft(null)}} className="rounded-lg p-2 hover:bg-slate-100"><X className="h-5 w-5"/></button></header><div className="space-y-5 p-5 sm:p-7">{lineDraftError?<p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-700">{lineDraftError}</p>:null}<label className="block text-sm font-bold text-slate-700">Product Name<button type="button" onClick={()=>{setLineEditorOpen(false);beginLineItem()}} className="mt-2 flex h-12 w-full items-center justify-between rounded-lg border border-slate-300 bg-white px-4 text-left text-sm font-semibold hover:border-[#D1B064]"><span className="min-w-0 truncate">{lineDraft.catalogProductId?`${lineDraft.category}${lineDraft.subcategory?` / ${lineDraft.subcategory}`:""} / ${lineDraft.productName}`:"Custom line item"}</span><ChevronDown className="h-4 w-4 shrink-0 text-slate-500"/></button></label><label className="block text-sm font-bold text-slate-700">Name<input autoFocus={lineDraft.custom} value={lineDraft.description||""} onChange={event=>setLineDraft(current=>({...current,description:event.target.value}))} placeholder="Enter line item name" className={`${input} mt-2 h-12`}/></label><label className="block text-sm font-bold text-slate-700">Description<textarea value={lineDraft.details||""} onChange={event=>setLineDraft(current=>({...current,details:event.target.value}))} placeholder="Enter line item description" className="mt-2 min-h-28 w-full rounded-lg border border-slate-300 p-3 text-sm"/></label><div className="grid gap-4 sm:grid-cols-2"><label className="block text-sm font-bold text-slate-700">Quantity<input type="number" min="0.01" step="0.01" value={lineDraft.quantity} onChange={event=>setLineDraft(current=>({...current,quantity:event.target.value}))} className={`${input} mt-2 h-12`}/></label><label className="block text-sm font-bold text-slate-700">Unit<SiteSelect value={lineDraft.unit||"each"} onChange={event=>setLineDraft(current=>({...current,unit:event.target.value}))} className={`${input} mt-2 h-12 bg-white`}><option value="ea">ea</option><option value="square">square</option><option value="sq ft">sq ft</option><option value="linear ft">linear ft</option><option value="hour">hour</option><option value="day">day</option><option value="allowance">allowance</option><option value="lot">lot</option>{!["ea","square","sq ft","linear ft","hour","day","allowance","lot"].includes(lineDraft.unit)?<option value={lineDraft.unit}>{lineDraft.unit}</option>:null}</SiteSelect></label></div>{measurementLinks.length > 0 && <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-sm">Linked measurement
            <select className={input} defaultValue="" disabled={measurementBusy} onChange={(event) => loadLineMeasurements(event.target.value)}>
              <option value="">Choose a project</option>
              {measurementLinks.map((link) => <option key={link.id} value={link.metadata.measurementId}>{link.title}</option>)}
            </select>
          </label>
          <label className="text-sm">Use measurement quantity
            <select className={input} value={lineDraft.measurementSource?.itemId ?? ""} disabled={measurementBusy || !measurementItems.length}
              onChange={(event) => {
                const item = measurementItems.find((candidate) => candidate.id === event.target.value);
                if (!item) return;
                const quantity = measurementQuantityForLine(item, lineDraft, estimateSettings?.measurements?.units);
                if (!quantity) {
                  setLineDraftError("Choose a measurement compatible with this catalog item’s pricing unit.");
                  return;
                }
                setLineDraftError("");
                setLineDraft((current) => ({ ...current, ...quantity, measurementSource: { measurementId: item.measurementId, itemId: item.id, label: item.label } }));
              }}>
              <option value="">{measurementBusy ? "Loading…" : "Choose a quantity"}</option>
              {measurementItems.map((item) => {
                const shown = estimateMeasurementQuantity(item, estimateSettings?.measurements?.units);
                return <option key={item.id} value={item.id}>{item.label} ({shown.quantity} {shown.unit})</option>;
              })}
            </select>
          </label>
        </div>}{showLineItemPricing && <button type="button" onClick={()=>setShowLinePrice(current=>!current)} className="text-sm font-bold text-blue-600 underline">{showLinePrice?"Hide Product Price":"Show Product Price"}</button>}{showLineItemPricing&&showLinePrice?<div className="grid gap-4 rounded-xl border bg-slate-50 p-4 sm:grid-cols-2"><label className="text-sm font-bold text-slate-700">Unit Price<input type="number" min="0" step="0.01" value={lineDraft.unitPrice} readOnly={Boolean(lineDraft.priceMarkup)} onChange={event=>setLineDraft(current=>({...current,unitPrice:event.target.value}))} className={`${input} mt-2 bg-white`}/></label><label className="text-sm font-bold text-slate-700">Internal Unit Cost<input type="number" min="0" step="0.01" value={lineDraft.unitCost} onChange={event=>setLineDraft(current=>({...current,unitCost:event.target.value}))} className={`${input} mt-2 bg-white`}/></label></div>:null}<div className="space-y-3 border-t pt-4 text-sm"><div className="flex items-center justify-between"><span>Unit Price</span><b className="text-xl">${Number(lineDraft.unitPrice||0).toFixed(2)}</b></div><div className="flex items-center justify-between"><span>Total Price</span><b className="text-xl">${(Number(lineDraft.quantity||0)*Number(lineDraft.unitPrice||0)).toFixed(2)}</b></div></div><section><div className="flex items-center justify-between border-b"><h3 className="border-b-2 border-slate-700 px-4 py-3 text-sm font-black">Files</h3><label className="mb-2 inline-flex cursor-pointer items-center gap-2 rounded-lg border px-4 py-2 text-sm font-bold"><Plus className="h-4 w-4"/>{uploadingEstimateFile?"Uploading…":"Upload File"}<input type="file" multiple className="hidden" disabled={uploadingEstimateFile} onChange={uploadLineFiles}/></label></div><div className="mt-3 overflow-hidden rounded-xl border"><div className="grid grid-cols-[1fr_180px_100px] bg-white px-5 py-4 text-xs font-bold text-slate-600"><span>Name</span><span>Created</span><span>Display</span></div>{lineDraft.files?.length?<div className="divide-y">{lineDraft.files.map(file=><div key={file.id} className="grid grid-cols-[1fr_180px_100px] items-center px-5 py-4 text-sm"><span className="truncate">{file.name}</span><span className="text-slate-500">Just now</span><button type="button" onClick={()=>setLineDraft(current=>({...current,files:current.files.filter(item=>item.id!==file.id)}))} className="text-left text-rose-600">Remove</button></div>)}</div>:<p className="border-t py-8 text-center text-sm text-slate-500">No files added. Let&apos;s add one.</p>}</div></section></div><footer className="sticky bottom-0 flex justify-end gap-3 border-t bg-white px-5 py-4 sm:px-7"><button type="button" onClick={()=>{setLineEditorOpen(false);setLineDraft(null)}} className="rounded-lg border px-5 py-3 text-sm font-bold">Cancel</button><button type="button" onClick={saveLineDraft} disabled={!String(lineDraft.description||"").trim()||Number(lineDraft.quantity)<=0} className="rounded-lg bg-[#D1B064] px-5 py-3 text-sm font-bold disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400">Save Line Item</button></footer></section></div>:null}
        {catalogOpen&&!configuring&&!catalogQuery&&!catalogSubcategory?<CatalogClickJourney categories={catalogCategories} category={catalogCategory} subcategories={catalogSubcategories} onCategory={changeCatalogCategory} onSubcategory={changeCatalogSubcategory} onCustom={beginCustomLine} onClose={()=>setCatalogOpen(false)}/>:null}
        {catalogOpen&&<div className="fixed inset-0 z-[60] grid place-items-center bg-slate-950/60 p-4" onMouseDown={()=>{setCatalogOpen(false);setConfiguring(null)}}><div className="max-h-[88vh] w-full max-w-4xl overflow-hidden rounded-2xl bg-white shadow-2xl" onMouseDown={event=>event.stopPropagation()}>{configuring?<ProductConfigurator product={configuring} pricingSettings={estimateSettings} onBack={()=>setConfiguring(null)} onAdd={configuration=>addCatalogItem(configuring,configuration)} onClose={()=>{setCatalogOpen(false);setConfiguring(null)}}/>:<><header className="flex items-start justify-between border-b p-5"><div><p className="text-xs font-black uppercase tracking-widest text-[#9b7a2f]">Full estimator catalog</p><h3 className="mt-1 text-xl font-black">Choose a product, service, permit, or allowance</h3></div><button onClick={()=>setCatalogOpen(false)} className="rounded-lg p-2 hover:bg-slate-100"><X/></button></header><div className="grid gap-3 border-b p-4 md:grid-cols-[1fr_200px_200px]"><label className="relative"><Search className="absolute left-3 top-3 h-4 w-4 text-slate-400"/><input autoFocus value={catalogQuery} onChange={event=>changeCatalogQuery(event.target.value)} placeholder="Search products…" className="h-10 w-full rounded-lg border pl-9 pr-3 text-sm"/></label><SiteSelect aria-label="Catalog category" value={catalogCategory} onChange={event=>changeCatalogCategory(event.target.value)} className="h-10 rounded-lg border bg-white px-3 text-sm"><option value="">1. Choose category</option>{catalogCategories.map(value=><option key={value.category} value={value.category}>{value.category} ({value.count})</option>)}</SiteSelect><SiteSelect aria-label="Catalog subcategory" disabled={!catalogCategory} value={catalogSubcategory} onChange={event=>changeCatalogSubcategory(event.target.value)} className="h-10 rounded-lg border bg-white px-3 text-sm disabled:bg-slate-100"><option value="">2. Choose subcategory</option>{catalogSubcategories.map(value=><option key={value.subcategory} value={value.filterValue||value.subcategory}>{value.subcategory} ({value.count})</option>)}</SiteSelect></div><div className="max-h-[60vh] overflow-auto p-3">{!visibleCatalog.length&&catalogLoading?<div className="grid h-48 place-items-center"><Loader2 className="animate-spin text-[#9b7a2f]"/></div>:visibleCatalog.length?<>{visibleCatalog.map(product=><button key={product.id} onClick={()=>chooseCatalogProduct(product)} className="flex w-full items-center justify-between gap-4 rounded-xl border-b p-4 text-left hover:bg-[#fbf8ef]"><div className="flex min-w-0 items-center gap-3"><ProductThumbnail product={product}/><div className="min-w-0"><p className="text-[10px] font-black uppercase tracking-wide text-[#9b7a2f]">{product.category}{product.subcategory?` / ${product.subcategory}`:""}</p><p className="mt-1 font-bold">{product.name}</p><p className="mt-1 truncate text-xs text-slate-500">{product.metadata?.supplierName ? [product.metadata.supplierName,product.sku].filter(Boolean).join(" · ") : product.description||product.manufacturer||product.sku||"Catalog item"}</p></div></div><div className="shrink-0 text-right"><p className={`font-black ${product.unitPrice>0?"":"text-amber-700"}`}>{product.unitPrice>0?`${product.metadata?.optionGroupCount?"From ":""}$${Number(product.unitPrice).toFixed(2)}`:"Price not set"}</p><p className="text-xs text-slate-500">{product.metadata?.optionGroupCount?`${product.metadata.optionGroupCount} choices · `:""}per {product.unit}</p></div></button>)}{catalogTotal>visibleCatalog.length&&<div className="p-3 text-center"><button disabled={catalogLoading} onClick={()=>setCatalogOffset(current=>current+40)} className="rounded-lg border bg-white px-4 py-2 text-xs font-bold disabled:opacity-50">{catalogLoading?"Loading 40 more…":`Load 40 more (${visibleCatalog.length} of ${catalogTotal})`}</button></div>}</>:<p className="p-10 text-center text-sm text-slate-500">{catalogCategory&&!catalogSubcategory?"Choose a subcategory to narrow the catalog, or search by name.":"No matching catalog items."}</p>}</div></>}</div></div>}
        {paymentOpen&&<PaymentEstimator total={total} schedule={selectedPaymentSchedule} showScheduleAmounts={showsEstimateField(pricingVisibility, "paymentTermEditor", "edit")} financeOptions={estimateSettings?.financeOptions} state={customer.state} downPayment={downPayment} setDownPayment={setDownPayment} apr={apr} setApr={setApr} termMonths={termMonths} setTermMonths={setTermMonths} onClose={()=>setPaymentOpen(false)}/>}
      </div>
    </section>
  );
}

export function ProductConfigurator({product,onBack,onAdd,onClose,markupMultiplier=0,pricingSettings}) {
  const groups=product.metadata?.optionGroups||[];
  const options=groups.flatMap(group=>(group.values||[]).map(value=>({
    group,
    value,
    key:`${group.option_group_id}:${value.id}`,
    kind:/add[ -]?on/i.test(value.name||"")||(/accessor|upgrade|add[ -]?on/i.test(group.name||"")&&group.selection_mode==="multi")?"addon":/drain/i.test(value.name||"")?"drain":"system",
  })));
  const systems=options.filter(option=>option.kind==="system");
  const drains=options.filter(option=>option.kind==="drain").filter((option,index,array)=>array.findIndex(candidate=>String(candidate.value.name).toLowerCase()===String(option.value.name).toLowerCase())===index);
  const addons=options.filter(option=>option.kind==="addon").filter((option,index,array)=>array.findIndex(candidate=>String(candidate.value.name).toLowerCase()===String(option.value.name).toLowerCase())===index);
  const [selectedKeys,setSelectedKeys]=useState([]);
  function choose(option){
    setSelectedKeys(current=>{
      const sameKind=options.filter(candidate=>candidate.kind===option.kind).map(candidate=>candidate.key);
      if(option.kind==="addon"||option.kind==="system")return current.includes(option.key)?current.filter(key=>key!==option.key):[...current,option.key];
      return [...current.filter(key=>!sameKind.includes(key)),option.key];
    });
  }
  const chosen=options.filter(option=>selectedKeys.includes(option.key)).map(({group,value})=>({
    groupId:group.option_group_id,
    group:group.name,
    valueId:value.id,
    value:value.name,
    pricing:value.pricing_json||{},
    sku:value.sku||"",
    selectionMode:group.selection_mode||"single",
    relationshipType:group.relationship_type||"direct",
  }));
  const {unitPrice,unitCost}=calculateConfiguredCatalogPricing(product,chosen);
  const systemReady=systems.length===0||systems.some(option=>selectedKeys.includes(option.key));
  const selectedSystems=systems.filter(option=>selectedKeys.includes(option.key));
  const configurations=selectedSystems.map(option=>{
    const selections=chosen.filter(item=>item.valueId===option.value.id&&item.groupId===option.group.option_group_id||!systems.some(system=>system.value.id===item.valueId&&system.group.option_group_id===item.groupId));
    return {name:option.value.name,selections,...calculateConfiguredCatalogPricing(product,selections),unit:product.unit};
  });
  const multiple=configurations.length>1;
  const displayPrice = (item) => pricingSettings
    ? catalogEstimatePrice({ ...item, markupable: product.metadata?.markupable !== false, lineType: product.metadata?.lineType }, item.unitPrice, pricingSettings).unitPrice
    : Math.max(item.unitPrice, item.unitCost * markupMultiplier);
  const totalPrice=multiple?configurations.reduce((sum,item)=>sum+displayPrice(item),0):displayPrice({unitPrice,unitCost});

  const optionCard=option=>{
    const active=selectedKeys.includes(option.key),price=option.value.pricing_json||{},amount=Number(price.msrp_cents||Number(price.product_price_cents||0)+Number(price.labor_price_cents||0)||0)/100;
    return <button key={option.key} type="button" onClick={()=>choose(option)} aria-pressed={active} className={`rounded-xl border p-3 text-left text-sm transition ${active?"border-[#A77A21] bg-[#FFF3CF] ring-1 ring-[#D1B064]":"bg-white hover:border-[#D1B064] hover:bg-[#FFFBF0]"}`}><span className="flex items-start justify-between gap-2"><span className="font-semibold">{option.value.name}</span>{active?<Check className="h-4 w-4 shrink-0 text-[#765513]"/>:null}</span>{amount>0?<span className="mt-1 block text-xs font-bold text-slate-500">${amount.toFixed(2)}</span>:null}</button>;
  };
  return <><header className="flex items-start justify-between border-b bg-white p-5"><div><button type="button" onClick={onBack} className="text-xs font-bold text-[#765513] underline">← Back to products</button><h3 className="mt-2 text-xl font-black">Configure {product.name}</h3><p className="mt-1 text-sm text-slate-500">{product.path}</p></div><button type="button" onClick={onClose} aria-label="Close configuration" className="rounded-lg p-2 hover:bg-slate-100"><X/></button></header><div className="max-h-[60vh] overflow-auto p-5"><div className="mx-auto max-w-3xl space-y-5">{systems.length?<section><div className="flex items-end justify-between gap-3"><div><h4 className="font-bold">Choose systems</h4><p className="mt-1 text-xs text-slate-500">Select all you need. Each system becomes a separate line item.</p></div><span className="text-xs text-slate-500">Required</span></div><div className="mt-2 grid gap-2 sm:grid-cols-2">{systems.map(optionCard)}</div></section>:null}{drains.length?<section className={systemReady?"":"pointer-events-none opacity-40"}><h4 className="font-bold">Choose the drain side</h4><div className="mt-2 grid gap-2 sm:grid-cols-2">{drains.map(optionCard)}</div></section>:null}{addons.length?<section className={systemReady?"":"pointer-events-none opacity-40"}><h4 className="font-bold">Add upgrades</h4><p className="mt-1 text-xs text-slate-500">Upgrades apply to each selected system.</p><div className="mt-2 grid gap-2 sm:grid-cols-2">{addons.map(optionCard)}</div></section>:null}</div></div><footer className="flex items-center justify-between border-t bg-white p-5"><div><p className="text-xs text-slate-500">{multiple?`${configurations.length} line items`: `${chosen.length} selection${chosen.length===1?"":"s"}`}</p><p className="text-xl font-black">${totalPrice.toFixed(2)} <span className="text-xs font-semibold text-slate-500">{multiple?"total at quantity 1 each":`per ${product.unit}`}</span></p></div><button type="button" disabled={!systemReady} onClick={()=>onAdd(multiple?{items:configurations}:{selections:chosen,unitPrice,unitCost,unit:product.unit,name:configurations[0]?.name})} className="rounded-xl bg-[#D1B064] px-5 py-3 text-sm font-bold text-slate-950 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400">{multiple?`Add ${configurations.length} line items`:"Continue to line item"}</button></footer></>;
}

export { paymentScheduleAmounts };
function PaymentEstimator({total,schedule,showScheduleAmounts,financeOptions,state,downPayment,setDownPayment,apr,setApr,termMonths,setTermMonths,onClose}){const {principal,cashDown,monthly}=calculateMonthlyPayment({total,downPaymentRate:downPayment,apr,termMonths}),scheduleRows=paymentScheduleAmounts(total,schedule);const offers = estimateFinanceOffers(financeOptions, { total, downPaymentRate: downPayment, state });return <div className="fixed inset-0 z-[70] grid place-items-center bg-slate-950/60 p-4" onMouseDown={onClose}><div className="max-h-[92vh] w-full max-w-lg overflow-auto rounded-2xl bg-white p-6 shadow-2xl" onMouseDown={event=>event.stopPropagation()}><header className="flex justify-between"><div><p className="text-xs font-black uppercase tracking-widest text-[#9b7a2f]">Financing scenario</p><h3 className="mt-1 text-xl font-black">Payment estimator</h3></div><button onClick={onClose}><X/></button></header><div className="mt-5 grid gap-3 sm:grid-cols-3"><label className="text-xs font-bold text-slate-500">Down payment %<input type="number" min="0" max="100" value={downPayment} onChange={event=>setDownPayment(Number(event.target.value))} className={`${input} mt-1`}/></label><label className="text-xs font-bold text-slate-500">APR %<input type="number" min="0" step=".01" value={apr} onChange={event=>setApr(Number(event.target.value))} className={`${input} mt-1`}/></label><label className="text-xs font-bold text-slate-500">Term (months)<input type="number" min="1" value={termMonths} onChange={event=>setTermMonths(Number(event.target.value))} className={`${input} mt-1`}/></label></div><div className="mt-5 rounded-xl bg-[#fbf8ef] p-5"><p className="text-xs font-bold uppercase text-[#765818]">Estimated monthly payment</p><p className="mt-1 text-4xl font-black">${Number(monthly||0).toLocaleString(undefined,{maximumFractionDigits:2,minimumFractionDigits:2})}</p><div className="mt-3 grid grid-cols-2 gap-3 text-sm"><p>Cash down<br/><b>${cashDown.toFixed(2)}</b></p><p>Amount financed<br/><b>${principal.toFixed(2)}</b></p></div></div>{offers.length > 0 && <section className="mt-4 border-t pt-3">
  <h4 className="font-semibold">Available financing options</h4>
  <ul className="mt-2 divide-y">
    {offers.map((offer) => <li key={offer.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
      <div><p className="font-medium">{offer.name}</p><p className="text-slate-600">
        {[offer.provider, offer.type === "term" ? `${offer.apr}% APR for ${offer.months} months` : null].filter(Boolean).join(" · ")}
      </p></div>
      <div className="text-right"><p>${offer.monthly.toFixed(2)} / mo</p>
        {offer.applicationUrl && <a href={offer.applicationUrl} target="_blank" rel="noopener noreferrer" className="underline">Open application</a>}
      </div>
    </li>)}
  </ul>
</section>}{schedule?<section className="mt-4 rounded-xl border p-4"><h4 className="font-bold">{schedule.name}{schedule.requiredByLaw?" *":""} payment schedule</h4><div className="mt-2 divide-y">{scheduleRows.map((milestone,index)=><div key={`${milestone.label}-${index}`} className="flex justify-between gap-3 py-2 text-sm"><span>{milestone.label}{milestone.financed ? " (financed)" : ""}{milestone.percent?` (${milestone.percent}%)`:milestone.remainingBalance?" (remaining balance)":""}{milestone.maxAmount?` · capped at $${Number(milestone.maxAmount).toLocaleString()}`:""}</span>{showScheduleAmounts && <b>${milestone.calculatedAmount.toFixed(2)}</b>}</div>)}</div></section>:null}<p className="mt-4 text-xs leading-relaxed text-slate-500">Illustrative estimate only. Actual financing, APR, term, approval, fees, and payment are determined by the lender.</p></div></div>}
