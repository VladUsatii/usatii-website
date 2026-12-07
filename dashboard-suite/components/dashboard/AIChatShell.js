"use client";
import { dashboardReviewTypes } from "@/lib/ai/mcp/codex-tools";
import { ComposerAddMenu, WorkspaceScope } from "./AIComposerContext";
import { AI_WORKSPACE_SCOPES, canUseAiWorkspaceScope, defaultAiWorkspaceScope } from "@/lib/ai/workspace-scope";
import { FileReference } from "@/components/files/SharedFile";
import {subscribeLiveUpdates} from "@/lib/client/live-updates";
import { useChatAutoScroll } from "@/components/chat/useChatAutoScroll";
import { useDashboardTabs } from "./DashboardTabs";
import AnimatedMenu from "@/components/ui/AnimatedMenu";
import { AnimatePresence } from "framer-motion";
import ActivityDiagnostics from "./ActivityDiagnostics";
import AIActivityDisclosure from "./AIActivityDisclosure";
import AITransitText from "./AITransitText";
import { useDismissibleLayer } from "@/components/dashboard/useDismissibleLayer";
import DateInput from "@/components/ui/DateTimeSelector";

import SiteSelect from "@/components/ui/Selector";

/* Sales intake previews use browser-generated data URLs that Next Image cannot optimize. */
/* eslint-disable @next/next/no-img-element */

import {
  CheckCircle2,
  Check,
  ChevronDown,
  ArrowUp,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileDown,
  MoreHorizontal,
  Image as ImageIcon,
  Loader2,
  Mic,
  PanelRightOpen,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Share2,
  Sparkles,
  Star,
  ThumbsDown,
  ThumbsUp,
  Archive,
  X,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
const chatUrlTransform = url => url.startsWith("rebuildit-file:") ? url : defaultUrlTransform(url);
import remarkGfm from "remark-gfm";
import { streamingTextReveal } from "@/lib/ai/streaming-text";
import "./ai-chat.css";
import { QRCodeSVG } from "qrcode.react";
import AIChatSidebar from "@/components/dashboard/AIChatSidebar";
import AIRunTimeline, { AIRunProgress } from "@/components/dashboard/AIRunTimeline";
import { ProductThumbnail } from "@/components/dashboard/ProductThumbnail";
import { parseSalesUiEnvelope } from "@/lib/ai/salesUiContract";

function classNames(...items) {
  return items.filter(Boolean).join(" ");
}

function uiAction(prompt,displayMessage){
  return {prompt,displayMessage};
}

function useModalKeyboard(open,onClose,dialogRef){
  useEffect(()=>{
    if(!open)return undefined;
    const dialog=dialogRef.current,focusable=()=>[...(dialog?.querySelectorAll?.('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])')||[])].filter((element)=>!element.disabled);
    focusable()[0]?.focus();
    const keydown=(event)=>{
      if(event.key==="Escape"){event.preventDefault();onClose();}
      if(event.key==="Tab"){
        const items=focusable();if(!items.length)return;
        const first=items[0],last=items.at(-1);
        if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
        else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
      }
    };
    document.addEventListener("keydown",keydown);
    return ()=>document.removeEventListener("keydown",keydown);
  },[dialogRef,onClose,open]);
}

function formatAge(value) {
  if (!value) return "";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";
  const diffMs = Date.now() - parsed.getTime();
  const minutes = Math.max(1, Math.round(diffMs / 60000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

function formatDateTime(value) {
  if (!value) return "";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatDateTimeInZone(value,timeZone){
  if(!value)return "";
  const parsed=new Date(value);
  if(Number.isNaN(parsed.getTime()))return "";
  try{return new Intl.DateTimeFormat(undefined,{timeZone:timeZone||undefined,month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"}).format(parsed);}catch{return formatDateTime(value);}
}

function formatMoney(value) {
  const amount = Number(value);
  return new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(Number.isFinite(amount) ? amount : 0);
}

function hasMoney(value) {
  return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
}

function optionalMoney(value) {
  return hasMoney(value) ? formatMoney(value) : "Not priced";
}

function safeDashboardHref(value) {
  const href = String(value || "").trim();
  return href.startsWith("/dashboard?") ? href : "";
}

function safeGoogleMapUrl(value,{embed=false}={}){
  try{const url=new URL(String(value||""));if(url.protocol!=="https:"||url.hostname!=="www.google.com"||!url.pathname.startsWith("/maps"))return "";if(embed&&url.searchParams.get("output")!=="embed")return "";return url.toString();}catch{return "";}
}

function safeRebuilditMobileLink(value){
  try{const url=new URL(String(value||""),typeof window!=="undefined"?window.location.origin:"https://rebuilditinc.com");const allowed=url.hostname==="rebuilditinc.com"||url.hostname.endsWith(".rebuilditinc.com")||(typeof window!=="undefined"&&url.origin===window.location.origin);return url.protocol==="https:"&&allowed&&url.pathname==="/dashboard"?url.toString():"";}catch{return "";}
}

function splitConversations(conversations = []) {
  return {
    starred: conversations.filter((item) => item.starred),
    recent: conversations.filter((item) => !item.starred),
  };
}

export function MessageText({ text = "", streaming = false }) {
  return (
    <div className="ai-markdown text-[15px] leading-7 text-slate-950">
      <ReactMarkdown urlTransform={chatUrlTransform}
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[streamingTextReveal, { streaming }]]}
        components={{
          h1: ({children}) => <h1 className="mb-3 mt-6 text-2xl font-bold leading-tight first:mt-0">{children}</h1>,
          h2: ({children}) => <h2 className="mb-2 mt-5 text-xl font-bold leading-tight first:mt-0">{children}</h2>,
          h3: ({children}) => <h3 className="mb-2 mt-4 text-lg font-semibold leading-snug first:mt-0">{children}</h3>,
          h4: ({children}) => <h4 className="mb-2 mt-4 text-base font-semibold first:mt-0">{children}</h4>,
          h5: ({children}) => <h5 className="mb-1 mt-3 text-sm font-bold uppercase tracking-wide first:mt-0">{children}</h5>,
          h6: ({children}) => <h6 className="mb-1 mt-3 text-xs font-bold uppercase tracking-wider text-slate-600 first:mt-0">{children}</h6>,
          p: ({children}) => <p className="my-3 whitespace-pre-wrap first:mt-0 last:mb-0">{children}</p>,
          strong: ({children}) => <strong className="font-bold">{children}</strong>,
          em: ({children}) => <em className="italic">{children}</em>,
          del: ({children}) => <del className="text-slate-500 line-through">{children}</del>,
          a: ({href, children}) => href?.startsWith("rebuildit-file:") ? <FileReference reference={{ref:href.slice(15),name:String(children)}}/> : <a href={href} target="_blank" rel="noreferrer noopener" className="font-medium text-blue-700 underline decoration-blue-300 underline-offset-2 hover:text-blue-900">{children}</a>,
          ul: ({children, className}) => <ul className={classNames("my-3 space-y-1 pl-6", className?.includes("contains-task-list") ? "list-none pl-1" : "list-disc")}>{children}</ul>,
          ol: ({children}) => <ol className="my-3 list-decimal space-y-1 pl-6">{children}</ol>,
          li: ({children, className}) => <li className={classNames("pl-1", className?.includes("task-list-item") && "flex items-start gap-2 pl-0")}>{children}</li>,
          input: ({checked, type}) => <DateInput type={type} checked={checked} readOnly disabled className="mt-1 h-4 w-4 shrink-0 accent-[#D1B064]"/>,
          blockquote: ({children}) => <blockquote className="my-4 border-l-4 border-[#D1B064] bg-amber-50/60 px-4 py-2 text-slate-700">{children}</blockquote>,
          hr: () => <hr className="my-6 border-0 border-t border-slate-200"/>,
          pre: ({children}) => <pre className="my-4 overflow-x-auto rounded-xl border border-slate-200 bg-slate-950 p-4 text-sm leading-6 text-slate-100">{children}</pre>,
          code: ({children, className}) => className
            ? <code className={classNames("font-mono text-sm", className)}>{children}</code>
            : <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[0.9em] text-slate-900">{children}</code>,
          table: ({children}) => <div className="my-4 overflow-x-auto"><table className="min-w-full border-collapse text-left text-sm">{children}</table></div>,
          thead: ({children}) => <thead className="bg-slate-100 font-semibold">{children}</thead>,
          th: ({children}) => <th className="border border-slate-200 px-3 py-2 align-top">{children}</th>,
          td: ({children}) => <td className="border border-slate-200 px-3 py-2 align-top">{children}</td>,
          img: ({src, alt}) => <img src={src} alt={alt || "Markdown image"} loading="lazy" className="my-4 h-auto max-w-full rounded-xl border border-slate-200"/>,
        }}
      >
        {String(text || " ")}
      </ReactMarkdown>
    </div>
  );
}

function salesSections(text = "") {
  const known = ["CLIENT SUMMARY SO FAR", "CLIENT SUMMARY", "SITE INSPECTION", "MEASUREMENT REVIEW", "DISCOVERY QUESTIONS", "VERIFY BEFORE I CONTINUE", "RECOMMENDED PROPOSAL", "VISUAL RENDERING BRIEF", "PRICE TIERS", "UPDATED DEAL"];
  const pattern = new RegExp(`^(?:#{1,6}\\s*)?(${known.join("|")})\\s*:?[ \\t]*$`, "gim");
  const matches = [...String(text).matchAll(pattern)];
  if (!matches.length) return [];
  const intro=String(text).slice(0,matches[0].index).trim();
  return [
    ...(intro?[{title:"",content:intro}]:[]),
    ...matches.map((match, index) => ({ title: match[1].toUpperCase(), content: String(text).slice(match.index + match[0].length, matches[index + 1]?.index ?? undefined).trim() })),
  ];
}

export function parseSalesUiContract(text = "") {
  const parsed=parseSalesUiEnvelope(text);
  return {text:parsed.text,data:parsed.data};
}

const PACKAGE_LABELS={Cheap:"Essential",Average:"Recommended",Expensive:"Premium"};
function packageLabel(value){return PACKAGE_LABELS[value]||value||"Recommended";}
function structuredObjects(value,limit=Infinity){return Array.isArray(value)?value.filter((item)=>item&&typeof item==="object"&&!Array.isArray(item)).slice(0,limit):[];}

function SalesStructuredPanels({data,tier,setTier,onReply,customerView=false}){
  if(!data)return null;
  const outcome=data.outcome&&typeof data.outcome==="object"&&!Array.isArray(data.outcome)?data.outcome:null;
  const customer=data.customer&&typeof data.customer==="object"&&!Array.isArray(data.customer)?data.customer:null;
  const map=data.map&&typeof data.map==="object"&&!Array.isArray(data.map)?data.map:null,mapEmbed=safeGoogleMapUrl(map?.embedUrl,{embed:true}),mapHref=safeGoogleMapUrl(map?.mapHref);
  const mobileAction=data.mobileAction&&typeof data.mobileAction==="object"&&!Array.isArray(data.mobileAction)?data.mobileAction:null,mobileHref=safeRebuilditMobileLink(mobileAction?.href),qrValue=safeRebuilditMobileLink(mobileAction?.qrValue);
  const tasks=structuredObjects(data.tasks,20),nextStep=data.nextStep&&typeof data.nextStep==="object"&&!Array.isArray(data.nextStep)?data.nextStep:null;
  const measurements=structuredObjects(data.measurements,20),checks=structuredObjects(data.verification,20),tiers=structuredObjects(data.tiers,3),materials=structuredObjects(data.materials,20),estimates=structuredObjects(data.estimates,3);
  const fallback=data.estimate&&typeof data.estimate==="object"&&!Array.isArray(data.estimate)?data.estimate:null;
  const estimate=estimates.find((item)=>item.name===tier||item.selectedTier===tier)||fallback;
  if(!outcome&&!customer&&!mapEmbed&&!mobileHref&&!tasks.length&&!nextStep&&!measurements.length&&!checks.length&&!tiers.length&&!estimate&&!materials.length)return null;
  return <div className="space-y-3">
    {outcome?<section className={classNames("rounded-2xl border p-4 shadow-sm",outcome.status==="needs_input"?"border-amber-200 bg-amber-50":"border-emerald-200 bg-emerald-50")}><div className="flex items-start gap-3"><span className={classNames("grid h-9 w-9 shrink-0 place-items-center rounded-full",outcome.status==="needs_input"?"bg-amber-100 text-amber-800":"bg-emerald-100 text-emerald-700")}><CheckCircle2 className="h-5 w-5"/></span><div className="min-w-0 flex-1"><p className="text-[10px] font-black uppercase tracking-[.15em] text-slate-500">Customer workspace result</p><h3 className="mt-1 break-words font-bold text-slate-950">{outcome.label||"Customer action ready"}</h3>{outcome.prompt?<p className="mt-1 break-words text-xs leading-5 text-slate-600">{outcome.prompt}</p>:null}<div className="mt-2 flex flex-wrap gap-2 text-[10px] font-bold uppercase tracking-wide text-slate-500"><span>{String(outcome.type||"customer action").replaceAll("_"," ")}</span><span>·</span><span>{String(outcome.status||"ready").replaceAll("_"," ")}</span></div></div></div></section>:null}
    {customer?<section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-[10px] font-bold uppercase tracking-[.15em] text-slate-400">Client</p><div className="mt-2 flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="break-words font-semibold text-slate-950">{customer.name||"Customer not selected"}</h3><p className="mt-1 break-words text-xs text-slate-500">{[customer.address||customer.property,[customer.jobName||customer.project,customer.jobType].filter(Boolean).join(" · "),customer.timing].filter(Boolean).join(" · ")||"Customer details need verification"}</p>{customer.responsibleEmployee?<p className="mt-2 break-words text-[11px] text-slate-500"><b className="text-slate-700">Salesperson:</b> {[customer.responsibleEmployee.name,customer.responsibleEmployee.email,customer.responsibleEmployee.textingNumber].filter(Boolean).join(" · ")}</p>:customer.assignee?<p className="mt-2 text-[11px] text-slate-500"><b className="text-slate-700">Salesperson:</b> {customer.assignee}</p>:null}</div>{safeDashboardHref(customer.recordHref)?<a href={safeDashboardHref(customer.recordHref)} className="shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">Open customer</a>:null}</div></section>:null}
    {mapEmbed?<section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"><div className="flex items-center justify-between gap-3 p-4"><div><p className="text-[10px] font-bold uppercase tracking-[.15em] text-slate-400">Property map</p><p className="mt-1 text-xs font-semibold text-slate-700">{map.address||"Saved Customer address"}</p></div>{mapHref?<a href={mapHref} target="_blank" rel="noreferrer" className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700">Open directions</a>:null}</div><iframe title={`Map of ${map.address||"Customer property"}`} src={mapEmbed} loading="lazy" referrerPolicy="no-referrer-when-downgrade" className="h-64 w-full border-0"/></section>:null}
    {mobileHref?<section className="flex flex-col gap-4 rounded-2xl border border-[#D1B064] bg-[#FFF8E5] p-4 shadow-sm sm:flex-row sm:items-center"><div className="min-w-0 flex-1"><p className="text-[10px] font-bold uppercase tracking-[.15em] text-[#765513]">Continue on mobile</p><h3 className="mt-1 font-bold text-slate-950">{mobileAction.label||"Start the Customer measurement"}</h3>{mobileAction.detail?<p className="mt-1 text-xs leading-5 text-slate-600">{mobileAction.detail}</p>:null}<a href={mobileHref} className="mt-3 inline-flex rounded-lg bg-[#D1B064] px-4 py-2.5 text-sm font-bold text-slate-950">{mobileAction.actionLabel||"Open Measure"}</a></div>{qrValue?<div className="shrink-0 rounded-xl border border-[#E8D7AA] bg-white p-2"><QRCodeSVG value={qrValue} size={116} title={mobileAction.qrLabel||"Scan to open Measure"}/></div>:null}</section>:null}
    {tasks.length?<section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex items-center justify-between gap-3"><p className="text-[10px] font-bold uppercase tracking-[.15em] text-slate-400">Sale progress</p><span className="text-[10px] text-slate-400">{tasks.filter(item=>item.status==="complete"||item.status==="not_applicable").length}/{tasks.length} handled</span></div><div className="mt-3 space-y-2">{tasks.map((item,index)=>{const done=item.status==="complete"||item.status==="not_applicable",current=item.status==="current",blocked=item.status==="blocked",href=safeDashboardHref(item.actionHref);return <div key={item.key||`${item.label}-${index}`} className={classNames("flex items-start gap-3 rounded-xl border px-3 py-2.5",current?"border-[#D1B064] bg-[#FFF8E5]":blocked?"border-rose-200 bg-rose-50":"border-slate-100 bg-slate-50")}><span className={classNames("mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] font-bold",done?"bg-emerald-100 text-emerald-700":current?"bg-[#D1B064] text-slate-950":blocked?"bg-rose-100 text-rose-700":"bg-slate-200 text-slate-500")}>{done?"✓":current?"→":blocked?"!":"·"}</span><div className="min-w-0 flex-1"><p className="break-words text-xs font-bold text-slate-800">{item.label||"Sales step"}</p>{item.detail?<p className="mt-0.5 break-words text-[11px] leading-4 text-slate-500">{item.detail}</p>:null}</div>{href?<a href={href} className="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[10px] font-bold text-slate-700">{item.actionLabel||"Open"}</a>:null}</div>})}</div>{nextStep?.label?<div className="mt-3 rounded-xl border border-[#E8D7AA] bg-[#FFF8E5] p-3"><p className="text-[10px] font-bold uppercase tracking-wide text-[#765513]">Next step</p><p className="mt-1 text-sm font-bold text-slate-950">{nextStep.label}</p>{nextStep.reason?<p className="mt-1 text-xs text-slate-600">{nextStep.reason}</p>:null}{Array.isArray(nextStep.blockedBy)&&nextStep.blockedBy.length?<p className="mt-1 text-[11px] text-rose-700">Needed first: {nextStep.blockedBy.join(" · ")}</p>:null}</div>:null}</section>:nextStep?.label?<section className="rounded-2xl border border-[#E8D7AA] bg-[#FFF8E5] p-4"><p className="text-[10px] font-bold uppercase tracking-wide text-[#765513]">Next step</p><p className="mt-1 font-bold text-slate-950">{nextStep.label}</p>{nextStep.reason?<p className="mt-1 text-xs text-slate-600">{nextStep.reason}</p>:null}</section>:null}
    {measurements.length?<section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex items-center justify-between gap-3"><p className="text-[10px] font-bold uppercase tracking-[.15em] text-slate-400">Measurement review</p><span className="shrink-0 text-[10px] text-slate-400">{measurements.filter(item=>item.status==="verified").length}/{measurements.length} verified</span></div><div className="mt-2 divide-y divide-slate-100">{measurements.map((item,index)=>{const verified=item.status==="verified",missing=item.status==="missing";return <div key={`${item.label}-${index}`} className="grid gap-2 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"><div className="min-w-0"><p className="break-words text-sm font-medium text-slate-800">{item.label||"Measurement"}</p><p className="text-[10px] capitalize text-slate-400">{item.status||"unverified"}{item.confidence?` · ${item.confidence} confidence`:""}</p></div><span className={classNames("w-fit max-w-full break-words rounded-lg px-2.5 py-1 text-xs font-bold",verified?"bg-emerald-50 text-emerald-700":missing?"bg-rose-50 text-rose-700":"bg-amber-50 text-amber-800")}>{item.value||"Needed"}</span></div>})}</div></section>:null}
    {checks.length?<section className="rounded-2xl border border-amber-200 bg-amber-50/40 p-4"><p className="text-[10px] font-bold uppercase tracking-[.15em] text-amber-800">Before continuing</p><div className="mt-2 grid gap-2 sm:grid-cols-2">{checks.map((item,index)=>{const done=item.status==="confirmed";return <div key={`${item.label}-${index}`} className="flex items-start gap-2 rounded-xl border border-amber-100 bg-white px-3 py-2.5"><span className={classNames("mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-bold",done?"bg-emerald-100 text-emerald-700":"bg-amber-100 text-amber-800")}>{done?"✓":"!"}</span><span className="break-words text-xs font-medium text-slate-700">{item.label}</span></div>})}</div></section>:null}
    {tiers.length?<section><p className="mb-2 px-1 text-[10px] font-bold uppercase tracking-[.15em] text-slate-400">Choose a package</p><div className="grid gap-2 sm:grid-cols-3">{tiers.map((item,index)=>{const selected=tier===item.name;return <button type="button" key={`${item.name}-${index}`} onClick={()=>setTier(item.name)} aria-pressed={selected} className={classNames("min-w-0 rounded-2xl border p-4 text-left transition",selected?"border-[#D1B064] bg-[#FFF8E5] shadow-sm":"border-slate-200 bg-white hover:border-slate-300")}><div className="flex items-start justify-between gap-2"><span className="break-words text-xs font-bold text-slate-700">{packageLabel(item.name)}</span>{item.featured?<span className="shrink-0 rounded-full bg-[#D1B064] px-2 py-0.5 text-[9px] font-bold text-slate-950">Recommended</span>:null}</div><p className="mt-2 break-words text-xl font-black text-slate-950">{optionalMoney(item.total)}</p>{item.summary?<p className="mt-1 break-words text-[11px] leading-4 text-slate-500">{item.summary}</p>:null}</button>})}</div></section>:null}
    {estimate?<SalesDraftEstimate customerView={customerView} key={tier||estimate.selectedTier||estimate.title} estimate={{...estimate,selectedTier:packageLabel(tier||estimate.selectedTier)}} onRemoveLine={(line)=>onReply?.(`Remove the estimate line ${JSON.stringify(line.description||line.id||"selected line")} from the current ${packageLabel(tier||estimate.selectedTier)} package. Rebuild that complete structured estimate without the line, preserve dependent scope only when still required, and call calculate_estimate_draft again.`)}/>:null}
    {materials.length?<section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-[10px] font-bold uppercase tracking-[.15em] text-slate-400">Material direction</p><div className="mt-3 grid gap-2 sm:grid-cols-2">{materials.map((item,index)=><div key={`${item.surface}-${index}`} className="rounded-xl bg-slate-50 p-3"><div className="flex items-start justify-between gap-2"><p className="break-words text-xs font-bold text-slate-800">{item.surface||"Surface"}</p><span className={classNames("shrink-0 rounded-full px-2 py-0.5 text-[9px] font-bold",item.verified?"bg-emerald-100 text-emerald-700":"bg-amber-100 text-amber-800")}>{item.verified?"Verified":"Confirm"}</span></div><p className="mt-1 break-words text-[11px] leading-4 text-slate-500">{[item.proposed,item.color].filter(Boolean).join(" · ")||"Selection pending"}</p>{item.existing?<p className="mt-1 break-words text-[10px] text-slate-400">Existing: {item.existing}</p>:null}</div>)}</div></section>:null}
  </div>;
}

export function SalesExpertResponse({ text, onReply, disabled, customerView=false }) {
  const structured = parseSalesUiContract(text);
  const sections = salesSections(structured.text);
  const availableTiers=structuredObjects(structured.data?.tiers,3);
  const [tier, setTier] = useState(()=>availableTiers.find((item)=>item.featured)?.name||availableTiers[1]?.name||availableTiers[0]?.name||"Recommended");
  const selectedTier=availableTiers.some((item)=>item.name===tier)?tier:availableTiers.find((item)=>item.featured)?.name||availableTiers[1]?.name||availableTiers[0]?.name||tier;
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  if (!sections.length) return <div className="space-y-5"><MessageText text={structured.text}/><SalesStructuredPanels data={structured.data} tier={selectedTier} setTier={setTier} onReply={onReply} customerView={customerView}/></div>;
  const needsVerification = sections.some((section)=>section.title === "VERIFY BEFORE I CONTINUE");
  const hasProposal = sections.some((section)=>["PRICE TIERS","UPDATED DEAL"].includes(section.title));
  const replacedTitles=new Set([structured.data?.customer&&typeof structured.data.customer==="object"&&!Array.isArray(structured.data.customer)&&"CLIENT SUMMARY",structured.data?.customer&&typeof structured.data.customer==="object"&&!Array.isArray(structured.data.customer)&&"CLIENT SUMMARY SO FAR",Array.isArray(structured.data?.measurements)&&structured.data.measurements.length&&"MEASUREMENT REVIEW",Array.isArray(structured.data?.verification)&&structured.data.verification.length&&"VERIFY BEFORE I CONTINUE",Array.isArray(structured.data?.tiers)&&structured.data.tiers.length&&"PRICE TIERS",Array.isArray(structured.data?.materials)&&structured.data.materials.length&&"VISUAL RENDERING BRIEF"].filter(Boolean));
  const customerSafeTitles=new Set(["SITE INSPECTION","DISCOVERY QUESTIONS","RECOMMENDED PROPOSAL","VISUAL RENDERING BRIEF","UPDATED DEAL"]);
  const visibleSections=sections.filter((section)=>!replacedTitles.has(section.title)&&(!customerView||customerSafeTitles.has(section.title)));
  const detailSections=sections.filter((section)=>replacedTitles.has(section.title));
  return <div className="space-y-3">{visibleSections.map((section,index)=>section.title?<section key={`${section.title}-${index}`} className={classNames("rounded-2xl border bg-white p-4",section.title==="MEASUREMENT REVIEW"?"border-amber-200 bg-amber-50/40":section.title==="PRICE TIERS"?"border-[#D1B064] bg-[#fffaf0]":"border-slate-200")}><p className="text-[10px] font-black uppercase tracking-[.16em] text-slate-500">{section.title}</p><div className="mt-2"><MessageText text={section.content||"No details returned."}/></div></section>:<MessageText key={`intro-${index}`} text={section.content}/>)}<SalesStructuredPanels data={structured.data} tier={selectedTier} setTier={setTier} onReply={onReply} customerView={customerView}/>{detailSections.length&&!customerView?<details className="rounded-xl border border-slate-200 bg-white px-4 py-3"><summary className="cursor-pointer text-xs font-semibold text-slate-500">Internal sales notes — keep off customer screen</summary><div className="mt-3 space-y-4">{detailSections.map(section=><div key={section.title}><p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{section.title}</p><div className="mt-1 text-sm"><MessageText text={section.content||"No additional notes."}/></div></div>)}</div></details>:null}
    {needsVerification&&!customerView?<div className="flex flex-wrap justify-end gap-2"><button type="button" disabled={disabled} onClick={()=>onReply(uiAction("Ask me the outstanding discovery and verification questions one at a time. Update the verified facts after each answer and do not build the proposal until the material questions are answered.","Answer the remaining questions one at a time."))} className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold disabled:opacity-50">Answer questions one at a time</button><button type="button" disabled={disabled} onClick={()=>onReply(uiAction("Continue to the proposal with every unanswered discovery item and photo-derived measurement explicitly marked as an assumption or needs verification. Do not represent any assumption as confirmed.","Continue with clearly labeled assumptions."))} className="rounded-xl bg-[#D1B064] px-4 py-2.5 text-sm font-bold disabled:opacity-50"><CheckCircle2 className="mr-2 inline h-4 w-4"/>Continue with assumptions</button></div>:null}
    {hasProposal&&!customerView?<section className="rounded-2xl border border-slate-200 bg-white p-4"><div><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Deal decision</p><p className="mt-1 text-sm text-slate-600">Selected package: <b className="text-slate-950">{packageLabel(selectedTier)}</b></p></div>{rejecting?<div className="mt-3"><textarea value={reason} onChange={(event)=>setReason(event.target.value)} rows={3} placeholder="What needs to change—price, scope, material, color, timing, financing, or something else?" className="w-full rounded-xl border p-3 text-sm"/><div className="mt-2 flex justify-end gap-2"><button type="button" onClick={()=>setRejecting(false)} className="rounded-lg border px-3 py-2 text-sm font-semibold">Cancel</button><button type="button" disabled={!reason.trim()||disabled} onClick={()=>onReply(uiAction(`Revise the selected ${packageLabel(selectedTier)} package. Sales objection: ${reason.trim()}\n\nProduce an UPDATED DEAL without hiding scope, risk, exclusions, or unverified measurements.`,`Revise the ${packageLabel(selectedTier)} package: ${reason.trim()}`))} className="rounded-lg border border-[#D1B064] bg-[#FFF8E5] px-3 py-2 text-sm font-semibold text-slate-950 disabled:opacity-40">Revise package</button></div></div>:<div className="mt-4 flex justify-end gap-2"><button type="button" onClick={()=>setRejecting(true)} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-bold">Revise</button><button type="button" disabled={disabled} onClick={()=>onReply(uiAction(`I explicitly approve the ${packageLabel(selectedTier)} package key ${selectedTier} as the selected deal. Use that package's exact structured estimate and create a confirmation-required customer estimate proposal. Do not submit it without the separate confirmation.`,`Use the ${packageLabel(selectedTier)} package.`))} className="rounded-lg bg-[#D1B064] px-4 py-2.5 text-sm font-bold disabled:opacity-50">Approve {packageLabel(selectedTier)}</button></div>}</section>:null}
  </div>;
}

function IconButton({ label, children, className = "", ...props }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={classNames(
        "inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-950 disabled:cursor-not-allowed disabled:opacity-45",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

const AI_MODES = [
  { value: "assistant", label: "Assistant", description: "Work across your entire workspace" },
  { value: "sales_expert", label: "Sales Expert", description: "Estimates, proposals, and the full sale" },
  { value: "bid", label: "Bidding Assistance", description: "Opportunities, procurement, and submissions" },
];

function WorkflowModeMenu({value,onChange,disabled}) { return <SiteSelect label="AI workflow mode" value={value} disabled={disabled} options={AI_MODES} onChange={event=>onChange?.(event.target.value)}/>; }

export function Composer({ value, onChange, onSubmit, onError, disabled = false, allowImages=false, images=[], onAddImages, onRemoveImage, documents=[], onAddDocuments, onRemoveDocument, mode="assistant", onModeChange, tabs=[] }) {
  const inputRef = useRef(null);
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(200, Math.max(44, input.scrollHeight))}px`;
  }, [value]);
  return <form className="ai-composer" onSubmit={(event) => { event.preventDefault(); onSubmit?.(); }}>
    {images.length ? <div className="flex gap-2 overflow-x-auto pb-3">{images.map((photo,index) => <div key={`${photo.name}-${index}`} className="relative h-20 w-24 shrink-0 overflow-hidden rounded-xl border border-slate-200"><img src={photo.url} alt={`Uploaded image ${index+1}`} className="h-full w-full object-cover"/><button type="button" onClick={() => onRemoveImage?.(index)} aria-label={`Remove ${photo.name || `image ${index+1}`}`} className="absolute right-1 top-1 rounded-full bg-white p-1"><X size={12}/></button></div>)}</div> : null}
    {documents.length?<div className="flex flex-wrap gap-2 pb-3">{documents.map((document,index)=><span key={`${document.name}-${index}`} className="inline-flex max-w-full items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700"><Paperclip size={13}/><span className="max-w-48 truncate">{document.name}</span><button type="button" onClick={()=>onRemoveDocument?.(index)} aria-label={`Remove ${document.name}`}><X size={13}/></button></span>)}</div>:null}
    <textarea ref={inputRef} value={value} onChange={(event) => onChange?.(event.target.value)} onKeyDown={(event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
        event.preventDefault();
        if (!disabled && (value.trim() || images.length || documents.length)) onSubmit?.();
      }
    }} disabled={disabled} rows={1} aria-label="Type or dictate a message" placeholder="Do anything" className="ai-composer-input"/>
    <div className="ai-composer-controls">
      <ComposerAddMenu disabled={disabled} allowImages={allowImages}
        canUploadImages={allowImages && images.length < 4} canUploadDocuments={documents.length < 4}
        tabs={tabs} onReference={reference => onChange?.([value.trimEnd(), reference].filter(Boolean).join(" ") + " ")}
        onFiles={files => {
          const selected = Array.from(files || []);
          const photos = selected.filter(file => file.type.startsWith("image/"));
          const docs = selected.filter(file => !file.type.startsWith("image/"));
          if (photos.length) {
            if (allowImages) void onAddImages?.(photos);
            else onError?.("This chat accepts documents only.");
          }
          if (docs.length) void onAddDocuments?.(docs);
        }}/>
      <div className="flex items-center gap-3"><WorkflowModeMenu value={mode} onChange={onModeChange} disabled={disabled}/><VoiceInputButton disabled={disabled} onError={onError} onTranscript={(text) => onChange?.([value.trim(), String(text || "").trim()].filter(Boolean).join("\n\n"))}/><button type="submit" disabled={disabled || (!value.trim() && !images.length && !documents.length)} aria-label="Send" title={disabled ? "Send is available when REBUILDIT AI finishes" : "Send"} className="ai-send-button"><ArrowUp size={21}/></button></div>
    </div>
  </form>;
}

async function optimizeSalesPhoto(file) {
  if (!file?.type?.startsWith("image/")) throw new Error("Choose a JPEG, PNG, or WebP image.");
  if (file.size > 15 * 1024 * 1024) throw new Error("Each photo must be 15 MB or smaller.");
  const source = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => { const element = new window.Image(); element.onload = () => resolve(element); element.onerror = () => reject(new Error("That photo could not be read.")); element.src = source; });
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    return { name: file.name, url: canvas.toDataURL("image/jpeg", 0.82) };
  } finally { URL.revokeObjectURL(source); }
}

const DOCUMENT_MIME_BY_EXTENSION={pdf:"application/pdf",docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",txt:"text/plain",csv:"text/csv"};
async function preparePromptDocument(file){
  const extension=String(file?.name||"").split(".").at(-1).toLowerCase(),mimeType=DOCUMENT_MIME_BY_EXTENSION[extension];
  if(!mimeType)throw new Error("Choose a PDF, DOCX, XLSX, TXT, or CSV document.");
  if(!file.size||file.size>2*1024*1024)throw new Error("Each document must be 2 MB or smaller.");
  const dataUrl=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||""));reader.onerror=()=>reject(new Error(`Unable to read ${file.name}.`));reader.readAsDataURL(file);});
  return {name:file.name,mimeType,dataUrl:`data:${mimeType};base64,${dataUrl.split(",")[1]||""}`};
}

function VoiceInputButton({ disabled, onTranscript, onError }) {
  const [state,setState]=useState("idle");
  const [level,setLevel]=useState(0);
  const recorderRef=useRef(null),streamRef=useRef(null),chunksRef=useRef([]),frameRef=useRef(0),audioRef=useRef(null);
  const cleanup=useCallback(()=>{if(frameRef.current)cancelAnimationFrame(frameRef.current);frameRef.current=0;audioRef.current?.close?.().catch(()=>{});audioRef.current=null;streamRef.current?.getTracks?.().forEach((track)=>track.stop());streamRef.current=null;setLevel(0);},[]);
  useEffect(()=>cleanup,[cleanup]);
  async function start(){
    if(disabled||state!=="idle")return;
    if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==="undefined"){onError?.("Voice input is not supported in this browser.");return;}
    try{
      const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}});streamRef.current=stream;chunksRef.current=[];
      const preferred=["audio/webm;codecs=opus","audio/mp4","audio/webm"].find((type)=>MediaRecorder.isTypeSupported?.(type));
      const recorder=new MediaRecorder(stream,preferred?{mimeType:preferred}:undefined);recorderRef.current=recorder;
      recorder.ondataavailable=(event)=>{if(event.data?.size)chunksRef.current.push(event.data);};
      recorder.onstop=async()=>{const blob=new Blob(chunksRef.current,{type:recorder.mimeType||"audio/webm"});cleanup();if(!blob.size){setState("idle");onError?.("No speech was recorded.");return;}setState("transcribing");try{const form=new FormData();form.append("audio",blob,"sales-note");const response=await fetch("/api/ai/sales-expert/transcribe",{method:"POST",body:form});const payload=await response.json().catch(()=>({}));if(!response.ok)throw new Error(payload.error||"Unable to transcribe recording.");onTranscript?.(payload.text||"");}catch(error){onError?.(String(error?.message||"Unable to transcribe recording."));}finally{setState("idle");}};
      recorder.start(250);setState("recording");
      const context=new AudioContext(),source=context.createMediaStreamSource(stream),analyser=context.createAnalyser(),samples=new Uint8Array(64);analyser.fftSize=128;source.connect(analyser);audioRef.current=context;
      const draw=()=>{analyser.getByteTimeDomainData(samples);const rms=Math.sqrt(samples.reduce((sum,value)=>sum+((value-128)/128)**2,0)/samples.length);setLevel(Math.min(1,rms*5));frameRef.current=requestAnimationFrame(draw);};draw();
    }catch(error){cleanup();setState("idle");onError?.(error?.name==="NotAllowedError"?"Microphone permission was denied.":String(error?.message||"Unable to start the microphone."));}
  }
  function finish(){if(state==="recording"&&recorderRef.current?.state!=="inactive")recorderRef.current.stop();}
  const recording=state==="recording";
  return <button type="button" disabled={disabled||state==="transcribing"} onClick={recording?finish:start} aria-label={recording?"Finish voice note":"Record voice note"} title={recording?"Finish and transcribe":"Record voice note"} className={classNames("relative grid h-10 w-10 shrink-0 place-items-center rounded-full border transition disabled:opacity-45",recording?"border-emerald-500 bg-emerald-50 text-emerald-700":"border-slate-200 bg-white text-slate-500 hover:border-[#D1B064] hover:text-slate-950")}>
    {recording?<CheckCircle2 className="h-5 w-5"/>:<Mic className={classNames("h-5 w-5",state==="transcribing"&&"animate-pulse")}/>} {recording?<span className="pointer-events-none absolute inset-0 rounded-full border-2 border-emerald-400" style={{transform:`scale(${1+level*.35})`,opacity:.25+level*.4}}/>:null}
  </button>;
}

function SalesExpertIntake({ disabled, onAnalyze }) {
  const [needs, setNeeds] = useState("");
  const [photos, setPhotos] = useState([]);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  async function preparePhotos(fileList) {
    setError("");
    try {
      const remaining = Math.max(0, 4 - photos.length);
      const files = [...(fileList || [])].filter((file)=>file?.type?.startsWith("image/"));
      if (!remaining) throw new Error("Remove a photo before adding another one.");
      if (!files.length) throw new Error("Choose a JPEG, PNG, or WebP image.");
      const next = await Promise.all(files.slice(0, remaining).map(optimizeSalesPhoto));
      setPhotos((current) => [...current, ...next].slice(0, 4));
    } catch (photoError) { setError(String(photoError?.message || "Unable to prepare that photo.")); }
  }
  async function addPhotos(event) { await preparePhotos(event.target.files); event.target.value = ""; }
  function drag(event) { event.preventDefault(); event.stopPropagation(); if(event.type==="dragleave"&&event.currentTarget.contains(event.relatedTarget))return; setDragging(event.type!=="dragleave"); }
  function drop(event) { event.preventDefault(); event.stopPropagation(); setDragging(false); if(!disabled)void preparePhotos(event.dataTransfer.files); }
  const ready = Boolean(needs.trim());
  return <section className="mx-auto w-full max-w-5xl rounded-3xl border border-slate-200 bg-white p-5 shadow-[0_18px_60px_rgba(15,23,42,0.10)] sm:p-7">
    <h2 className="text-xl font-semibold">Start the sales consultation</h2>
    <div className="mt-5 grid gap-5 lg:grid-cols-2">
      <div onDragEnter={drag} onDragOver={drag} onDragLeave={drag} onDrop={drop} className={`relative min-h-80 rounded-2xl border-2 border-dashed p-3 transition ${dragging?"border-[#D1B064] bg-[#fff8e5]":"border-slate-300 bg-slate-50"}`}>
        <div className="grid grid-cols-2 gap-3">{photos.map((photo, index) => <div key={`${photo.name}-${index}`} className="group relative aspect-[4/3] overflow-hidden rounded-xl border bg-white shadow-sm">
          <img src={photo.url} alt={`Uploaded image ${index + 1}`} className="h-full w-full object-cover"/>
          <button type="button" onClick={()=>setPhotos((current)=>current.filter((_, itemIndex)=>itemIndex!==index))} aria-label={`Remove ${photo.name}`} className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full bg-white/90 shadow"><X className="h-3.5 w-3.5"/></button>
          </div>)}{photos.length<4?<label className={`${photos.length?"aspect-[4/3]":"col-span-2 min-h-[290px]"} grid cursor-pointer place-items-center rounded-xl text-center text-xs font-semibold text-slate-500 hover:bg-[#fffaf0]`}><span><ImageIcon className="mx-auto mb-2 h-5 w-5"/>Optionally take or upload up to 4 photos</span><input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" multiple className="hidden" onChange={addPhotos}/></label>:null}</div>
      </div>
      <div className="relative"><textarea value={needs} onChange={(event)=>setNeeds(event.target.value)} rows={12} placeholder="What does the homeowner want changed? Include the customer's name/contact/property when known, plus priorities, pain points, style, budget, and timing." className="min-h-80 w-full resize-none rounded-2xl border border-slate-300 bg-slate-50 p-4 pb-16 text-sm leading-6 outline-none focus:border-[#D1B064] focus:bg-white focus:ring-4 focus:ring-[#D1B064]/15"/><div className="absolute bottom-3 right-3 flex items-center gap-2"><span className="text-[10px] font-semibold text-slate-400">{disabled?"Analyzing":needs?"Voice appends to note":"Tap to dictate"}</span><VoiceInputButton disabled={disabled} onError={setError} onTranscript={(text)=>setNeeds((current)=>[current.trim(),text.trim()].filter(Boolean).join(current.trim()?"\n\n":""))}/></div></div>
    </div>
    <div className="mt-4 flex items-center justify-between gap-4">{error?<p className="text-sm text-rose-600">{error}</p>:<span/>}<button type="button" disabled={!ready||disabled} onClick={()=>onAnalyze({needs:needs.trim(),images:photos.map((photo)=>photo.url)})} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#D1B064] px-5 text-sm font-bold text-slate-950 disabled:cursor-not-allowed disabled:opacity-45"><Sparkles className="h-4 w-4"/>{disabled?"Analyzing…":"Analyze"}</button></div>
  </section>;
}

export function SalesEstimateLineCard({ line, index, onRemove }) {
  const quantity = Number.isFinite(Number(line?.quantity)) ? Number(line.quantity) : 0;
  const priced = hasMoney(line?.unitPrice);
  const unitPrice = priced ? Number(line.unitPrice) : 0;
  const lineTotal = quantity * unitPrice;
  const verification = String(line?.verificationStatus || line?.verification || (line?.verified ? "Verified" : "Needs verification"));
  const verified = /^(verified|field verified)$/i.test(verification);
  return <article className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
    <div className="flex items-start gap-3">
      <ProductThumbnail product={{ id: line?.catalogProductId, imageUrl: line?.imageUrl, updatedAt: line?.imageUpdatedAt }} className="h-14 w-14 rounded-xl"/>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0"><p className="text-[10px] font-bold uppercase tracking-[.14em] text-slate-400">{line?.group || "Included"} · Line {index + 1}</p><h4 className="mt-0.5 font-semibold text-slate-950">{line?.description || "Estimate line item"}</h4></div>
          <div className="flex items-center gap-1"><span className={classNames("rounded-full px-2.5 py-1 text-[10px] font-bold", verified ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800")}>{verification}</span>{onRemove?<button type="button" onClick={()=>onRemove(line)} aria-label={`Remove ${line?.description||`line ${index+1}`}`} title="Remove from draft" className="grid h-7 w-7 place-items-center rounded-full text-slate-400 hover:bg-rose-50 hover:text-rose-700"><X className="h-4 w-4"/></button>:null}</div>
        </div>
        {line?.details ? <p className="mt-1.5 text-xs leading-5 text-slate-600">{line.details}</p> : null}
        <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs">
          <div><p className="text-[10px] uppercase text-slate-400">Quantity</p><p className="mt-0.5 font-semibold">{quantity.toLocaleString()} {line?.unit || "each"}</p></div>
          <div><p className="text-[10px] uppercase text-slate-400">Unit price</p><p className="mt-0.5 font-semibold">{priced?formatMoney(unitPrice):"Not priced"}</p></div>
          <div className="text-right"><p className="text-[10px] uppercase text-slate-400">Line total</p><p className="mt-0.5 font-bold text-slate-950">{priced?formatMoney(lineTotal):"Not priced"}</p></div>
        </div>
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-400"><span>{line?.catalogProductId ? "Catalog sourced" : "Custom line"}</span><span>{line?.taxable === false ? "Non-taxable" : "Taxable"}</span>{line?.configuration?.length ? <span>{line.configuration.map((item)=>`${[item.group,item.value].filter(Boolean).join(": ")}${item.assumed?" (assumed)":""}`).filter(Boolean).join(" · ")||`${line.configuration.length} product selections`}</span> : null}</div>
      </div>
    </div>
  </article>;
}

export function SalesDraftEstimate({ estimate, onRemoveLine, customerView=false }) {
  const sourceLines=Array.isArray(estimate?.lineItems)?estimate.lineItems.filter(line=>line&&typeof line==="object"):[];
  const [removed,setRemoved]=useState([]);
  const keyFor=(line,index)=>String(line.id||line.catalogProductId||`${line.description||"line"}-${index}`);
  const lines=sourceLines.filter((line,index)=>!removed.includes(keyFor(line,index)));
  const assumptions=[...new Set(lines.flatMap((line)=>[
    ...(!/^(verified|field verified)$/i.test(String(line.verificationStatus||""))?[`${line.description||"Estimate line"}: ${line.verificationStatus||"Needs verification"}`]:[]),
    ...(line.configuration||[]).filter((item)=>item?.assumed).map((item)=>`${line.description||"Catalog item"} — ${item.group||"Selection"}: ${item.value||"assumed"}`),
  ]))];
  const recalculating=removed.length>0;
  const remove=(line,index)=>{setRemoved((current)=>[...current,keyFor(line,index)]);onRemoveLine?.(line);};
  return <section className="overflow-hidden rounded-2xl border border-[#D1B064] bg-[#fffaf0] shadow-sm"><header className="border-b border-[#E8D7AA] p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-[10px] font-black uppercase tracking-[.16em] text-[#765513]">Estimate preview</p><h3 className="mt-1 break-words font-semibold text-slate-950">{estimate?.title||"Sales Expert draft"}</h3><p className="mt-1 text-xs text-slate-500">{estimate?.packageLabel||estimate?.selectedTier?`${estimate.packageLabel||estimate.selectedTier} package · `:""}{lines.length} line items</p></div><div className="text-right"><span className="rounded-full border border-[#D1B064] bg-white px-2.5 py-1 text-[10px] font-bold text-[#765513]">{recalculating?"Recalculating…":estimate?.status||"Draft"}</span><p className="mt-2 text-2xl font-black text-slate-950">{recalculating?"—":optionalMoney(estimate?.total)}</p></div></div></header><div className="space-y-2.5 p-3 sm:p-4">{recalculating?<p className="rounded-xl border border-amber-200 bg-white p-3 text-xs font-semibold text-amber-900">Line removed. Sales Expert is rebuilding this package and recalculating every total.</p>:null}{assumptions.length?<details className="rounded-xl border border-amber-200 bg-white p-3"><summary className="cursor-pointer text-xs font-bold text-amber-900">Assumptions to verify · {assumptions.length}</summary><ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-600">{assumptions.map((assumption)=><li key={assumption}>{assumption}</li>)}</ul></details>:null}{lines.length?lines.map((line,index)=><SalesEstimateLineCard key={keyFor(line,index)} line={line} index={index} onRemove={(selected)=>remove(selected,index)}/>):<p className="rounded-xl border border-dashed border-amber-300 bg-white/70 p-4 text-sm text-amber-900">This draft has no line items.</p>}<div className={classNames("grid gap-2 pt-2 text-sm sm:ml-auto sm:w-72",recalculating&&"opacity-55")}><div className="flex justify-between text-slate-500"><span>{recalculating?"Previous subtotal":"Subtotal"}</span><span>{optionalMoney(estimate?.subtotal)}</span></div>{Number(estimate?.discount)>0?<div className="flex justify-between text-slate-500"><span>Discount ({Number(estimate.discountRate)||0}%)</span><span>−{optionalMoney(estimate.discount)}</span></div>:null}{Number(estimate?.markup)>0?<div className="flex justify-between text-slate-500"><span>Markup ({Number(estimate.markupRate)||0}%)</span><span>{optionalMoney(estimate.markup)}</span></div>:null}<div className="flex justify-between text-slate-500"><span>Tax{hasMoney(estimate?.taxRate)?` (${Number(estimate.taxRate)}%)`:""}</span><span>{optionalMoney(estimate?.tax)}</span></div><div className="flex justify-between border-t border-[#E8D7AA] pt-2 font-bold text-slate-950"><span>{recalculating?"Previous total":"Draft total"}</span><span>{optionalMoney(estimate?.total)}</span></div>{hasMoney(estimate?.grossProfit)&&!customerView?<details className="rounded-lg border border-amber-200 bg-white px-3 py-2"><summary className="cursor-pointer text-[11px] font-semibold text-slate-500">Internal pricing details</summary><div className="mt-2 space-y-1 text-[11px] text-slate-400"><div className="flex justify-between"><span>Gross profit</span><span>{optionalMoney(estimate.grossProfit)}{hasMoney(estimate?.marginPercent)?` · ${Number(estimate.marginPercent)}%`:""}</span></div></div></details>:null}</div></div></section>;
}

export function SalesHandoff({ proposals, disabled, onDecision }) {
  const relevant=(proposals||[]).filter((proposal)=>["customer_estimate","customer_estimate_set"].includes(proposal.entityType)&&proposal.actionType==="create"&&["pending","executed"].includes(proposal.status));
  if(!relevant.length)return null;
  return <div className="mx-auto w-full max-w-3xl space-y-4">{relevant.map((proposal)=>{const payload=proposal.proposedPayload||{},packages=proposal.entityType==="customer_estimate_set"?(payload.packages||[]):[payload],ready=packages.length>0&&packages.every((item)=>Array.isArray(item.metadata?.lineItems)&&item.metadata.lineItems.length&&item.metadata.lineItems.every((line)=>Number.isFinite(Number(line?.quantity))&&hasMoney(line?.unitPrice))),statusLabel=proposal.status==="executed"&&disabled?"Approved — continuing":proposal.status;return <section key={proposal.id} className="overflow-hidden rounded-2xl border border-[#D1B064] bg-[#fffaf0] shadow-sm"><header className="border-b border-[#E8D7AA] p-4 sm:p-5"><p className="text-[10px] font-black uppercase tracking-[.16em] text-[#765513]">{packages.length===3?"Three-estimate handoff":"Customer estimate handoff"}</p><h3 className="mt-2 text-lg font-semibold text-slate-950">{packages.length===3?"Good, Better, and Best estimates":payload.title||"Sales Expert estimate"}</h3><p className="mt-1 text-xs text-slate-500">{packages.length} complete estimate{packages.length===1?"":"s"} · {statusLabel}</p></header><div className="space-y-4 p-3 sm:p-5">{packages.map((item,index)=><SalesDraftEstimate key={`${item.metadata?.packageLabel||index}-${item.title}`} estimate={{title:item.title,...item.metadata}}/> )}</div><footer className="flex flex-wrap justify-end gap-2 border-t border-[#E8D7AA] bg-white/60 p-4">{proposal.status==="pending"?<><button type="button" disabled={disabled} onClick={()=>onDecision(proposal,"reject")} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-950">Reject</button><button type="button" disabled={disabled||!ready} onClick={()=>onDecision(proposal,"approve")} className="rounded-lg bg-[#D1B064] px-3 py-2 text-sm font-bold text-slate-950 disabled:opacity-40">{packages.length===3?"Confirm and add all three":"Confirm and add to Customer"}</button></>:<a href={`/dashboard?tab=customers&customerId=${encodeURIComponent(payload.customerId||proposal.entityId||"")}&customerSection=Estimates`} className="rounded-lg border border-[#D1B064] bg-[#FFF8E5] px-3 py-2 text-sm font-bold text-slate-950 hover:bg-[#F7EAC2]">Open customer estimates</a>}</footer></section>})}</div>;
}

export function SalesDocumentHandoff({proposals,disabled,onDecision}){
  const supported=new Set(["customer_proposal","customer_agreement","customer_inspection","customer_signature_request"]),relevant=(proposals||[]).filter((proposal)=>supported.has(proposal.entityType)&&["pending","executed"].includes(proposal.status));
  if(!relevant.length)return null;
  const config={customer_proposal:{eyebrow:"Customer proposal",title:"Generate proposal PDF",confirm:"Confirm and generate proposal",section:"Proposal"},customer_agreement:{eyebrow:"Customer agreement",title:"Generate agreement PDF",confirm:"Confirm and generate agreement",section:"Agreement"},customer_inspection:{eyebrow:"Inspection record",title:"Generate inspection PDF",confirm:"Confirm and generate inspection",section:"Inspection"},customer_signature_request:{eyebrow:"Signature step",title:"Prepare document for signature",confirm:"Confirm and open signing",section:"Signatures"}};
  return <div className="mx-auto w-full max-w-3xl space-y-4">{relevant.map((proposal)=>{const payload=proposal.proposedPayload||{},execution=payload._execution||{},view=config[proposal.entityType],customerId=payload.customerId||proposal.entityId||"",entryId=execution.entryId||payload.entryId||"",executed=proposal.status==="executed",sectionHref=`/dashboard?tab=customers&customerId=${encodeURIComponent(customerId)}&customerSection=${encodeURIComponent(view.section)}`,editorHref=execution.editorHref||payload.editorHref||`/dashboard/customer-pdf/${encodeURIComponent(customerId)}/${encodeURIComponent(entryId)}`,fileHref=entryId?`/api/dashboard/customers/${encodeURIComponent(customerId)}/files/${encodeURIComponent(entryId)}`:"",href=proposal.entityType==="customer_signature_request"?editorHref:sectionHref;const details=proposal.entityType==="customer_proposal"?[["Estimate",payload.estimateTitle],["Total",optionalMoney(payload.total)],["Summary",payload.summary],["Terms",payload.terms],["Exclusions",(payload.exclusions||[]).join(" · ")||"None listed"]]:proposal.entityType==="customer_agreement"?[["Estimate",payload.estimateTitle],["Contract total",optionalMoney(payload.total)],["Includes","Saved estimate scope, terms, exhibits, and Customer photos"]]:proposal.entityType==="customer_inspection"?[["Title",payload.title],["Summary",payload.summary],["Inspection items",`${payload.items?.length||0}`]]:[["Document",payload.documentTitle],["Signer",payload.signerName],["Purpose",payload.purpose]];return <section key={proposal.id} className="overflow-hidden rounded-2xl border border-[#D1B064] bg-white shadow-sm"><header className="border-b border-[#E8D7AA] bg-[#fffaf0] p-4 sm:p-5"><p className="text-[10px] font-black uppercase tracking-[.16em] text-[#765513]">{view.eyebrow}</p><div className="mt-1 flex items-start justify-between gap-3"><h3 className="text-lg font-semibold text-slate-950">{payload.title||view.title}</h3><span className="rounded-full bg-white px-2.5 py-1 text-[10px] font-bold capitalize text-slate-600">{proposal.status}</span></div></header><div className="grid gap-2 p-4 sm:grid-cols-2 sm:p-5">{details.filter(([,value])=>value!==undefined&&value!=="").map(([label,value])=><div key={label} className={classNames("rounded-xl bg-slate-50 p-3",["Summary","Terms","Exclusions","Includes"].includes(label)&&"sm:col-span-2")}><p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{label}</p><p className="mt-1 break-words text-xs font-medium leading-5 text-slate-700">{String(value)}</p></div>)}</div><footer className="flex flex-wrap justify-end gap-2 border-t bg-slate-50/60 p-4">{!executed?<><button type="button" disabled={disabled} onClick={()=>onDecision(proposal,"reject")} className="rounded-lg border bg-white px-3 py-2 text-sm font-bold">Keep unchanged</button><button type="button" disabled={disabled} onClick={()=>onDecision(proposal,"approve")} className="rounded-lg bg-[#D1B064] px-4 py-2 text-sm font-bold text-slate-950">{view.confirm}</button></>:<>{fileHref&&proposal.entityType!=="customer_signature_request"?<a href={fileHref} target="_blank" rel="noreferrer" className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-800">View PDF</a>:null}{entryId&&proposal.entityType!=="customer_signature_request"?<a href={editorHref} className="rounded-lg border border-[#D1B064] bg-[#FFF8E5] px-4 py-2 text-sm font-bold text-slate-950">Open &amp; sign</a>:null}<a href={href} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-800">{proposal.entityType==="customer_signature_request"?"Open signing editor":`Open ${view.section}`}</a></>}</footer></section>})}</div>;
}

function RemoteSignatureDelivery({proposals=[]}){
  const delivered=proposals.filter((proposal)=>proposal.entityType==="customer_signature_request"&&proposal.status==="executed"&&proposal.proposedPayload?.deliveryMode==="email");
  if(!delivered.length)return null;
  return <div className="mx-auto w-full max-w-3xl space-y-3">{delivered.map((proposal)=>{const payload=proposal.proposedPayload||{},execution=payload._execution||{},delivery=execution.delivery||{};return <section key={`remote-${proposal.id}`} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-[10px] font-black uppercase tracking-[.16em] text-slate-400">Remote signature delivery</p><h3 className="mt-1 font-semibold text-slate-950">{payload.documentTitle||"Document signature request"}</h3><div className="mt-3 grid gap-2 sm:grid-cols-2"><div className="rounded-xl bg-slate-50 p-3"><p className="text-[10px] font-bold uppercase text-slate-400">Signer</p><p className="mt-1 text-sm font-semibold">{payload.signerName}</p><p className="text-xs text-slate-500">{payload.signerEmail}</p></div><div className="rounded-xl bg-slate-50 p-3"><p className="text-[10px] font-bold uppercase text-slate-400">Delivery</p><p className="mt-1 text-sm font-semibold">{delivery.ok?"Secure link emailed":"Email delivery failed"}</p>{delivery.error?<p className="text-xs text-rose-700">{delivery.error}</p>:null}</div></div>{execution.signatureHref?<div className="mt-3 flex justify-end"><a href={execution.signatureHref} target="_blank" rel="noreferrer" className="rounded-lg border border-[#D1B064] bg-[#FFF8E5] px-4 py-2 text-sm font-bold text-slate-950">Open secure signing link</a></div>:null}</section>})}</div>;
}

export function CustomerHandoff({proposals,disabled,onDecision}){
  const seen=new Set(),relevant=(proposals||[]).filter((proposal)=>{
    if(proposal.entityType!=="customer"||proposal.actionType!=="create"||!["pending","executed"].includes(proposal.status))return false;
    const signature=JSON.stringify(proposal.proposedPayload||{});
    if(seen.has(signature))return false;
    seen.add(signature);
    return true;
  });
  if(!relevant.length)return null;
  return <div className="mx-auto w-full max-w-3xl space-y-3">{relevant.map((proposal)=>{const customer=proposal.proposedPayload||{},createdCustomerId=customer._execution?.customerId||proposal.entityId||"",statusLabel=proposal.status==="executed"&&disabled?"Approved — continuing":proposal.status;return <section key={proposal.id} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"><header className="border-b border-slate-100 p-4 sm:p-5"><p className="text-[10px] font-black uppercase tracking-[.16em] text-[#765513]">New Customer confirmation</p><div className="mt-2 flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h3 className="text-lg font-semibold text-slate-950">{customer.name||"Customer"}</h3><p className="mt-1 text-xs text-slate-500">{customer.jobName||"Job name needed"} · {customer.jobType||"Job type needed"}</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold capitalize text-slate-600">{statusLabel}</span></div></header><div className="grid gap-x-5 gap-y-3 p-4 text-sm sm:grid-cols-2 sm:p-5">{[["Contact",[customer.email,customer.phone].filter(Boolean).join(" · ")||"Not provided"],["Property",[customer.address1,customer.city,customer.state,customer.postalCode].filter(Boolean).join(", ")||"Not provided"],["Salesperson",customer.assignee||"Unassigned"],["Status",customer.status||"Lead"],["Source",customer.source||"Sales Expert"]].map(([label,value])=><div key={label}><p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{label}</p><p className="mt-0.5 break-words font-medium text-slate-800">{value}</p></div>)}</div><footer className="flex flex-wrap justify-end gap-2 border-t border-slate-100 bg-slate-50/60 p-4">{proposal.status==="pending"?<><button type="button" disabled={disabled} onClick={()=>onDecision(proposal,"reject")} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-950">Reject</button><button type="button" disabled={disabled||!customer.name||!customer.jobName||!customer.jobType} onClick={()=>onDecision(proposal,"approve")} className="rounded-lg bg-[#D1B064] px-3 py-2 text-sm font-bold text-slate-950 disabled:opacity-40">Confirm and create Customer</button></>:proposal.status==="executed"&&createdCustomerId?<a href={`/dashboard?tab=customers&customerId=${encodeURIComponent(createdCustomerId)}`} className="rounded-lg border border-[#D1B064] bg-[#FFF8E5] px-3 py-2 text-sm font-bold text-slate-950">Open Customer</a>:null}</footer></section>})}</div>;
}

function CustomerChangeHandoff({proposals,disabled,onDecision}){
  const types=new Set(["customer_note","customer_sales_progress","customer_entry","customer_labels","customer_measurement_link","customer_appointment","calendar_event_batch","customer_chat_photos","customer_library_attachment","web_document_import","measurement"]);
  const relevant=(proposals||[]).filter((proposal)=>["pending","executed"].includes(proposal.status)&&((proposal.entityType==="customer"&&["update","archive","delete"].includes(proposal.actionType))||types.has(proposal.entityType)||(proposal.entityType==="customer_estimate"&&["update","archive"].includes(proposal.actionType)))).slice(0,4);
  if(!relevant.length)return null;
  const labels={customer_note:"Customer note",customer_sales_progress:"Sale progress",customer_entry:"Customer item",customer_labels:"Customer labels",customer_measurement_link:"Measurement attachment",customer_estimate:"Estimate",customer_appointment:"Appointment",calendar_event_batch:"Calendar schedule",customer_chat_photos:"Before photos",customer_library_attachment:"Library files",web_document_import:"Internet document",customer_proposal:"REBUILDIT proposal",customer_agreement:"REBUILDIT agreement",customer_inspection:"Inspection record",customer_signature_request:"Signature step",measurement:"Measurement"};
  return <div className="mx-auto w-full max-w-3xl space-y-3">{relevant.map((proposal)=>{const note=proposal.entityType==="customer_note",payload=proposal.proposedPayload||{},label=labels[proposal.entityType]||"Customer",deleting=proposal.actionType==="delete",verb=deleting?"Permanently delete":proposal.actionType==="archive"?"Archive":proposal.actionType==="create"?"Add":"Update",changes=note?[["Note",payload.body]]:proposal.entityType==="calendar_event_batch"?[["Events",payload.events?.length||0],["Schedule",(payload.events||[]).map((item)=>`${item.event?.title||"Event"} · ${item.event?.startsAt?new Date(item.event.startsAt).toLocaleString():"Time required"}`).join("\n")]]:proposal.entityType==="customer_chat_photos"?[["Photos",`${payload.photoIds?.length||0} before photo(s)`]]:proposal.entityType==="customer_library_attachment"?[["Section",payload.section],["Files",(payload.files||[]).map(file=>file.name).join(", ")]]:proposal.entityType==="customer_inspection"?[["Title",payload.title],["Inspection items",payload.items?.length||0]]:Object.entries(payload).filter(([key,value])=>!["customerId","estimateId","appointmentId","measurementId","rowId","reason","editorHref","confirmationText"].includes(key)&&typeof value!=="object");const href=proposal.entityType==="calendar_event_batch"?"/dashboard?tab=appointments":proposal.entityType==="measurement"?"/dashboard?tab=measure":proposal.entityType==="customer_signature_request"?`/dashboard/customer-pdf/${encodeURIComponent(payload.customerId||"")}/${encodeURIComponent(payload.entryId||proposal.entityId||"")}`:`/dashboard?tab=customers&customerId=${encodeURIComponent(payload.customerId||(proposal.entityType==="customer"?proposal.entityId:""))}`;return <section key={proposal.id} className={classNames("rounded-2xl border bg-white p-4 shadow-sm",deleting?"border-rose-300":"border-slate-200")}><div className="flex items-start justify-between gap-3"><div><p className={classNames("text-[10px] font-black uppercase tracking-[.16em]",deleting?"text-rose-700":"text-[#765513]")}>{verb} {label}</p><h3 className="mt-1 font-semibold text-slate-950">{note?(payload.title||"Sales Expert note"):deleting?"This cannot be undone":proposal.actionType==="archive"?`${label} will be preserved and removed from active work`:`Review the proposed ${label.toLowerCase()}`}</h3></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold capitalize text-slate-600">{proposal.status}</span></div>{changes.length?<div className="mt-3 grid gap-2 sm:grid-cols-2">{changes.slice(0,8).map(([key,value])=><div key={key} className="rounded-xl bg-slate-50 p-3"><p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{key.replace(/([A-Z])/g," $1")}</p><p className="mt-1 whitespace-pre-line break-words text-xs font-medium text-slate-700">{Array.isArray(value)?value.join(", ")||"None":String(value||"—")}</p>{!note&&proposal.beforePayload?.[key]!==undefined?<p className="mt-1 break-words text-[10px] text-slate-400">Previously: {String(proposal.beforePayload[key]||"—")}</p>:null}</div>)}</div>:null}{payload.reason?<p className="mt-3 rounded-xl bg-slate-50 p-3 text-xs text-slate-600"><b>Reason:</b> {payload.reason}</p>:null}{proposal.status==="pending"?<div className="mt-4 flex justify-end gap-2"><button type="button" disabled={disabled} onClick={()=>onDecision(proposal,"reject")} className="rounded-lg border bg-white px-3 py-2 text-sm font-bold">Keep unchanged</button><button type="button" disabled={disabled} onClick={()=>onDecision(proposal,"approve")} className={classNames("rounded-lg px-3 py-2 text-sm font-bold",deleting?"bg-rose-700 text-white":"bg-[#D1B064] text-slate-950")}>Confirm {verb.toLowerCase()}</button></div>:deleting?<p className="mt-4 text-right text-sm font-bold text-rose-700">Permanently deleted</p>:<div className="mt-4 flex justify-end"><a href={href} target={proposal.entityType==="customer_signature_request"?"_blank":undefined} rel={proposal.entityType==="customer_signature_request"?"noreferrer":undefined} className="rounded-lg border border-[#D1B064] bg-[#FFF8E5] px-3 py-2 text-sm font-bold text-slate-950">{proposal.entityType==="customer_signature_request"?"Open signing editor":`Open ${label}`}</a></div>}</section>})}</div>;
}

function CustomerChoiceBlock({choices=[],disabled,onReply}){
  return <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-[10px] font-black uppercase tracking-[.16em] text-slate-400">Choose the saved Customer</p><div className="mt-3 grid gap-2">{choices.map((choice,index)=><button key={choice.id||index} type="button" disabled={disabled} onClick={()=>onReply(uiAction(`${choice.index||index+1}. Use ${choice.name} for this job and continue the pending request.`,`Use ${choice.name} for this job.`))} className="flex items-start gap-3 rounded-xl border border-slate-200 p-3 text-left transition hover:border-[#D1B064] hover:bg-[#FFF8E5] disabled:opacity-45"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-slate-100 text-xs font-bold">{choice.index||index+1}</span><span className="min-w-0"><b className="block text-sm text-slate-950">{choice.name||"Saved Customer"}</b><span className="mt-0.5 block text-xs text-slate-500">{[choice.jobName,choice.jobType,choice.address,choice.status].filter(Boolean).join(" · ")}</span></span></button>)}</div></section>;
}

function CatalogChoiceBlock({block,disabled,onReply}){
  return <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-[10px] font-black uppercase tracking-[.16em] text-slate-400">Estimator Catalog choices</p><div className="mt-3 flex flex-wrap gap-2">{(block.data||[]).map((choice,index)=>{const label=choice.name||choice.category||choice.subcategory||choice.title||String(choice);return <button key={choice.id||label||index} type="button" disabled={disabled} onClick={()=>onReply(uiAction(`Use the Estimator Catalog choice ${JSON.stringify(label)} and continue.`,`Use ${label}.`))} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:border-[#D1B064] hover:bg-[#FFF8E5] disabled:opacity-45">{label}</button>})}</div></section>;
}

function ProductOptionsBlock({product={},disabled,onReply}){
  const groups=Array.isArray(product.optionGroups)?product.optionGroups:[];
  const [selected,setSelected]=useState({});
  const toggle=(group,value)=>{
    setSelected((current)=>{
      const existing=Array.isArray(current[group.id])?current[group.id]:[];
      if(group.selectionMode==="multi")return {...current,[group.id]:existing.includes(value.id)?existing.filter((id)=>id!==value.id):[...existing,value.id]};
      const retained=Object.fromEntries(groups.filter((candidate)=>candidate.selectionMode==="multi"&&current[candidate.id]?.length).map((candidate)=>[candidate.id,current[candidate.id]]));
      return {...retained,[group.id]:[value.id]};
    });
  };
  const hasSingleOptions=groups.some((group)=>group.selectionMode!=="multi"&&(group.values||[]).length),ready=!hasSingleOptions||groups.some((group)=>group.selectionMode!=="multi"&&(selected[group.id]||[]).length===1);
  const summary=groups.flatMap((group)=>(selected[group.id]||[]).map((valueId)=>{const value=group.values?.find((item)=>item.id===valueId);return {groupId:group.id,group:group.name,valueId,value:value?.name||valueId};}));
  return <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-[10px] font-black uppercase tracking-[.16em] text-slate-400">Configure Catalog product</p><h3 className="mt-1 font-semibold text-slate-950">{product.name||"Catalog product"}</h3>{groups.length?<div className="mt-4 space-y-4">{groups.map((group)=><fieldset key={group.id}><legend className="text-xs font-bold text-slate-600">{group.name} <span className="font-normal text-slate-400">· {group.selectionMode==="multi"?"choose any":"choose one"}</span></legend><div className="mt-2 flex flex-wrap gap-2">{(group.values||[]).map((value)=>{const active=(selected[group.id]||[]).includes(value.id);return <button key={value.id} type="button" aria-pressed={active} disabled={disabled} onClick={()=>toggle(group,value)} className={classNames("rounded-xl border px-3 py-2 text-sm font-semibold transition disabled:opacity-45",active?"border-[#D1B064] bg-[#FFF8E5] text-slate-950":"border-slate-200 bg-white text-slate-600 hover:border-[#D1B064]")}>{value.name}</button>})}</div></fieldset>)}</div>:<p className="mt-3 text-sm text-slate-600">No configuration choices are required.</p>}<div className="mt-4 flex justify-end"><button type="button" disabled={disabled||(groups.length&&!ready)} onClick={()=>onReply(uiAction(`Configure ${JSON.stringify(product.name||"this product")} with these exact Catalog selections: ${summary.map((item)=>`${item.group}: ${item.value}`).join("; ")||"no option selections"}. Continue to quantity.`,`Use this ${product.name||"product"} configuration.`))} className="rounded-lg bg-[#D1B064] px-4 py-2.5 text-sm font-bold text-slate-950 disabled:opacity-45">Use configuration</button></div></section>;
}

function MeasurementChoicesBlock({choices=[],disabled,onReply}){
  return <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-[10px] font-black uppercase tracking-[.16em] text-slate-400">Choose measurement record</p><div className="mt-3 grid gap-2">{choices.map((choice,index)=>{const label=choice.propertyLabel||choice.jobTitle||choice.customerName||"saved measurement";return <button key={choice.id||index} type="button" disabled={disabled} onClick={()=>onReply(uiAction(`Use measurement option ${index+1}, ${JSON.stringify(label)}, and continue.`,`Use measurement: ${label}.`))} className="flex items-start gap-3 rounded-xl border border-slate-200 p-3 text-left hover:border-[#D1B064] hover:bg-[#FFF8E5] disabled:opacity-45"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-slate-100 text-xs font-bold">{index+1}</span><span><b className="block text-sm text-slate-950">{label}</b><span className="mt-0.5 block text-xs text-slate-500">{[choice.customerName,choice.status].filter(Boolean).join(" · ")}</span></span></button>})}</div></section>;
}

function MeasurementBlock({measurement={}}){
  const items=Array.isArray(measurement.items)?measurement.items:[],takeoff=measurement.takeoff&&typeof measurement.takeoff==="object"?measurement.takeoff:{};
  return <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-[10px] font-black uppercase tracking-[.16em] text-slate-400">Verified measurement</p><div className="mt-1 flex flex-wrap items-start justify-between gap-3"><h3 className="font-semibold text-slate-950">{measurement.propertyLabel||measurement.jobTitle||"Measurement record"}</h3><span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold capitalize text-slate-600">{measurement.status||"Saved"}</span></div><div className="mt-3 grid gap-2 sm:grid-cols-3">{[["Customer",measurement.customerName||"Not linked"],["Verified items",items.length],["Takeoff values",Object.keys(takeoff).length]].map(([label,value])=><div key={label} className="rounded-xl bg-slate-50 p-3"><p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{label}</p><p className="mt-1 text-sm font-semibold text-slate-700">{value}</p></div>)}</div></section>;
}

function InspectionNeedsBlock({data={},disabled,onReply}){
  const items=Array.isArray(data.items)?data.items:[];
  const exportItems=items.map((item)=>({
    area:item.inspection,
    observation:`Trigger: ${item.trigger}. Timing: ${item.timing}.${item.responsibleParty?` Responsible party: ${item.responsibleParty}.`:""} Basis: ${item.basis}`,
    status:item.status==="Required"?"Needs attention":item.status==="Not required"?"Not inspected":"Needs verification",
    recommendation:item.status==="Verify with AHJ"?"Confirm with the local authority having jurisdiction before scheduling work.":item.status,
  }));
  return <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"><header className="border-b border-slate-100 p-4"><p className="text-[10px] font-black uppercase tracking-[.16em] text-slate-400">Inspection necessities</p><h3 className="mt-1 font-semibold text-slate-950">{data.customerName?`${data.customerName} inspection plan`:"Inspection plan"}</h3>{data.summary?<p className="mt-1 text-xs leading-5 text-slate-600">{data.summary}</p>:null}</header><div className="overflow-x-auto"><table className="min-w-[780px] w-full border-collapse text-left text-xs"><thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500"><tr>{["Inspection","Trigger","Timing","Owner","Status","Basis"].map((label)=><th key={label} className="border-b px-3 py-2.5">{label}</th>)}</tr></thead><tbody>{items.map((item,index)=><tr key={`${item.inspection}-${index}`} className="align-top"><td className="border-b px-3 py-3 font-bold text-slate-900">{item.inspection}</td><td className="border-b px-3 py-3 text-slate-600">{item.trigger}</td><td className="border-b px-3 py-3 text-slate-600">{item.timing}</td><td className="border-b px-3 py-3 text-slate-600">{item.responsibleParty||"Unassigned"}</td><td className="border-b px-3 py-3"><span className={classNames("rounded-full px-2 py-1 text-[10px] font-bold",item.status==="Required"?"bg-rose-50 text-rose-700":item.status==="Not required"?"bg-slate-100 text-slate-600":"bg-amber-50 text-amber-800")}>{item.status}</span></td><td className="border-b px-3 py-3 text-slate-600">{item.basis}</td></tr>)}</tbody></table></div><footer className="flex justify-end border-t bg-slate-50/60 p-4"><button type="button" disabled={disabled||!items.length} onClick={()=>onReply(uiAction(`Export this exact inspection-needs table to the Customer Inspection tab. Prepare a confirmation card with propose_customer_inspection using customerId ${JSON.stringify(data.customerId)}, title "Inspection Necessities", summary ${JSON.stringify(data.summary||"Inspection requirements and verification plan.")}, and these exact items: ${JSON.stringify(exportItems)}. Do not upgrade Needs verification to Verified.`,"Export this inspection plan to the Customer record."))} className="rounded-lg bg-[#D1B064] px-4 py-2.5 text-sm font-bold text-slate-950 disabled:opacity-45">Export to Inspection</button></footer></section>;
}

function ConfiguredProductBlock({data={}}){
  const product=data.product||{},selections=Array.isArray(data.selections)?data.selections:[];
  return <section className="rounded-2xl border border-[#D1B064] bg-[#fffaf0] p-4 shadow-sm"><p className="text-[10px] font-black uppercase tracking-[.16em] text-[#765513]">Configured Catalog product</p><div className="mt-1 flex flex-wrap items-start justify-between gap-3"><h3 className="font-semibold text-slate-950">{product.name||"Configured product"}</h3>{data.unitPrice!==undefined?<b className="text-lg text-slate-950">{formatMoney(data.unitPrice)}<span className="ml-1 text-xs font-medium text-slate-500">/{product.unit||"unit"}</span></b>:null}</div>{selections.length?<div className="mt-3 flex flex-wrap gap-2">{selections.map((selection)=><span key={`${selection.groupId}-${selection.valueId}`} className={classNames("rounded-full border bg-white px-2.5 py-1 text-xs font-semibold",selection.assumed?"border-amber-300 text-amber-900":"border-[#E8D7AA] text-slate-700")}>{selection.group}: {selection.value}{selection.assumed?" · assumed":""}</span>)}</div>:null}{data.assumptions?.length?<p className="mt-3 rounded-xl border border-amber-200 bg-white/70 p-3 text-xs font-medium text-amber-900">Confirm before ordering: {data.assumptions.join("; ")}</p>:null}</section>;
}

function AppointmentInputBlock({block,disabled,onReply}){
  const [date,setDate]=useState(""),[time,setTime]=useState("09:00"),[duration,setDuration]=useState("60"),[timezone,setTimezone]=useState("America/Chicago"),[meetingType,setMeetingType]=useState("customer_site"),[location,setLocation]=useState("");
  const ready=Boolean(date&&time&&duration&&timezone&&meetingType);
  const minimumDate=new Date().toISOString().slice(0,10);
  return <section className="rounded-2xl border border-amber-200 bg-amber-50/40 p-4 shadow-sm"><p className="text-[10px] font-black uppercase tracking-[.16em] text-amber-800">{block.label||"Appointment details"}</p><p className="mt-1 text-sm text-slate-700">{block.prompt}</p><div className="mt-4 grid gap-3 sm:grid-cols-2"><label className="text-xs font-semibold text-slate-600">Date<DateInput aria-label="Appointment date" type="date" min={minimumDate} value={date} onChange={(event)=>setDate(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"/></label><label className="text-xs font-semibold text-slate-600">Time<DateInput aria-label="Appointment time" type="time" value={time} onChange={(event)=>setTime(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"/></label><label className="text-xs font-semibold text-slate-600">Duration<SiteSelect aria-label="Appointment duration" value={duration} onChange={(event)=>setDuration(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"><option value="30">30 minutes</option><option value="60">1 hour</option><option value="90">90 minutes</option><option value="120">2 hours</option></SiteSelect></label><label className="text-xs font-semibold text-slate-600">Timezone<SiteSelect aria-label="Appointment timezone" value={timezone} onChange={(event)=>setTimezone(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"><option value="America/Chicago">Central Time</option><option value="America/Los_Angeles">Pacific Time</option><option value="America/Denver">Mountain Time</option><option value="America/New_York">Eastern Time</option></SiteSelect></label><label className="text-xs font-semibold text-slate-600">Appointment type<SiteSelect aria-label="Appointment type" value={meetingType} onChange={(event)=>setMeetingType(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"><option value="customer_site">Customer site</option><option value="phone_call">Phone call</option><option value="in_office">In office</option><option value="other">Other</option></SiteSelect></label><label className="text-xs font-semibold text-slate-600">Location or note<input aria-label="Appointment location" value={location} onChange={(event)=>setLocation(event.target.value)} placeholder="Optional" className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"/></label></div><div className="mt-4 flex justify-end"><button type="button" disabled={disabled||!ready} onClick={()=>onReply(uiAction(`Use these appointment details and prepare the confirmation: date ${date}, time ${time}, duration ${duration} minutes, timezone ${timezone}, meeting type ${meetingType}${location?`, location ${location}`:""}.`,`Schedule ${date} at ${time} (${timezone.replace("America/","").replace("_"," ")}).`))} className="rounded-lg bg-[#D1B064] px-4 py-2.5 text-sm font-bold text-slate-950 disabled:opacity-45">Continue</button></div></section>;
}

function TextInputBlock({block,disabled,onReply}){
  const [value,setValue]=useState("");
  return <section className="rounded-2xl border border-amber-200 bg-amber-50/40 p-4"><p className="text-[10px] font-black uppercase tracking-[.16em] text-amber-800">{block.label||"One detail needed"}</p><p className="mt-1 text-sm text-slate-700">{block.prompt}</p><div className="mt-3 flex gap-2"><input aria-label={block.label||"Requested detail"} value={value} onChange={(event)=>setValue(event.target.value)} onKeyDown={(event)=>{if(event.key==="Enter"&&value.trim())onReply(value.trim())}} className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"/><button type="button" disabled={disabled||!value.trim()} onClick={()=>onReply(value.trim())} className="rounded-lg bg-[#D1B064] px-4 py-2 text-sm font-bold disabled:opacity-45">Continue</button></div></section>;
}

function AppointmentProposalBlock({proposal,disabled,onDecision}){
  const payload=proposal.proposedPayload||{},metadata=payload.metadata||{},pending=proposal.status==="pending";
  const details=[["Starts",formatDateTimeInZone(payload.startsAt,metadata.timezone)],["Ends",formatDateTimeInZone(payload.endsAt,metadata.timezone)],["Type",String(metadata.meetingType||"other").replaceAll("_"," ")],["Location",metadata.location||"Not specified"],["Timezone",metadata.timezone||"Not specified"],["Recipients",(metadata.guests||[]).join(", ")||"No email recipients"]];
  return <section className="overflow-hidden rounded-2xl border border-[#D1B064] bg-white shadow-sm"><header className="border-b border-[#E8D7AA] bg-[#fffaf0] p-4"><p className="text-[10px] font-black uppercase tracking-[.16em] text-[#765513]">Appointment confirmation</p><div className="mt-1 flex items-start justify-between gap-3"><h3 className="font-semibold text-slate-950">{payload.title||"Customer appointment"}</h3><span className="rounded-full bg-white px-2.5 py-1 text-[10px] font-bold capitalize text-slate-600">{proposal.status}</span></div></header><div className="grid gap-2 p-4 sm:grid-cols-2">{details.map(([label,value])=><div key={label} className="rounded-xl bg-slate-50 p-3"><p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{label}</p><p className="mt-1 break-words text-xs font-semibold capitalize text-slate-700">{value}</p></div>)}</div><footer className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/60 p-4">{pending?<><button type="button" disabled={disabled} onClick={()=>onDecision(proposal,"reject")} className="rounded-lg border bg-white px-3 py-2 text-sm font-bold">Keep unscheduled</button><button type="button" disabled={disabled} onClick={()=>onDecision(proposal,"approve")} className="rounded-lg bg-[#D1B064] px-4 py-2 text-sm font-bold text-slate-950">Confirm appointment</button></>:<a href={`/dashboard?tab=customers&customerId=${encodeURIComponent(payload.customerId||proposal.entityId||"")}&customerSection=Appointments`} className="rounded-lg border border-[#D1B064] bg-[#FFF8E5] px-4 py-2 text-sm font-bold text-slate-950">Open appointments</a>}</footer></section>;
}

function BidCustomerProposalBlock({proposal,disabled,onDecision}){
  const payload=proposal.proposedPayload||{},customer=payload.customerDraft||{},pending=proposal.status==="pending",createdCustomerId=payload._execution?.customerId||"";
  const details=[["Organization",customer.organization||customer.name],["Job",customer.jobName],["Job type",customer.jobType],["Contact",[customer.email,customer.phone].filter(Boolean).join(" · ")||"Not provided"],["Property",[customer.address1,customer.city,customer.state,customer.postalCode].filter(Boolean).join(", ")||"Not provided"],["Bid files",`${payload.attachmentRefs?.length||0} source attachment(s) ready to preserve`]];
  return <section className="overflow-hidden rounded-2xl border border-[#D1B064] bg-white shadow-sm"><header className="border-b border-[#E8D7AA] bg-[#fffaf0] p-4"><p className="text-[10px] font-black uppercase tracking-[.16em] text-[#765513]">Government Customer confirmation</p><div className="mt-1 flex items-start justify-between gap-3"><div><h3 className="font-semibold text-slate-950">{customer.name||"Government agency"}</h3><p className="mt-1 text-xs text-slate-500">Creates the Customer with its Bid intake note, Government label, reviewers, and available source files.</p></div><span className="rounded-full bg-white px-2.5 py-1 text-[10px] font-bold capitalize text-slate-600">{proposal.status}</span></div></header><div className="grid gap-2 p-4 sm:grid-cols-2">{details.map(([label,value])=><div key={label} className="rounded-xl bg-slate-50 p-3"><p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{label}</p><p className="mt-1 break-words text-xs font-semibold text-slate-700">{value||"Not provided"}</p></div>)}</div><footer className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/60 p-4">{pending?<><button type="button" disabled={disabled} onClick={()=>onDecision(proposal,"reject")} className="rounded-lg border bg-white px-3 py-2 text-sm font-bold">Not yet</button><button type="button" disabled={disabled||!customer.name||!customer.jobName||!customer.jobType} onClick={()=>onDecision(proposal,"approve")} className="rounded-lg bg-[#D1B064] px-4 py-2 text-sm font-bold text-slate-950 disabled:opacity-40">Confirm and create Government Customer</button></>:createdCustomerId?<a href={`/dashboard?tab=customers&customerId=${encodeURIComponent(createdCustomerId)}`} className="rounded-lg border border-[#D1B064] bg-[#FFF8E5] px-4 py-2 text-sm font-bold text-slate-950">Open Customer</a>:null}</footer></section>;
}

export function AutomatedTextProposalBlock({proposal,disabled,onDecision}){
  const payload=proposal.proposedPayload||{},pending=proposal.status==="pending",sent=proposal.status==="executed";
  return <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"><header className="flex items-center justify-between border-b border-slate-100 px-5 py-4"><div><p className="text-[10px] font-black uppercase tracking-[.16em] text-slate-400">Automated text</p><h3 className="mt-1 font-semibold text-slate-950">{payload.recipientName||payload.recipientPhone||"Recipient"}</h3><p className="mt-0.5 text-xs text-slate-500">{payload.recipientPhone}</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold capitalize text-slate-600">{sent?"sent":proposal.status}</span></header><div className="p-5"><div className="rounded-2xl rounded-bl-md bg-[#f2f3f5] px-4 py-3 text-sm leading-6 text-slate-800">{payload.body}</div><p className="mt-3 text-xs text-slate-400">From {payload.fromNumber||"selected inbox"}</p></div><footer className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-5 py-4">{pending?<><button type="button" disabled={disabled} onClick={()=>onDecision(proposal,"reject")} className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-700">Not yet</button><button type="button" disabled={disabled} onClick={()=>onDecision(proposal,"approve")} className="rounded-lg bg-[#D1B064] px-4 py-2 text-sm font-bold text-slate-950">Confirm send</button></>:<a href="/dashboard?tab=communications" className="rounded-lg border border-[#D1B064] bg-[#FFF8E5] px-4 py-2 text-sm font-bold text-slate-950">Open conversation</a>}</footer></section>;
}

function MondayItemProposalBlock({proposal,disabled,onDecision}){
  const payload=proposal.proposedPayload||{},before=proposal.beforePayload?.columnValues||{},values=payload.values||{};
  const display=(value)=>typeof value==="string"?value:JSON.stringify(value);
  return <section className="border-y border-neutral-200 py-4 text-sm"><p className="font-semibold text-slate-950">Update Monday item: {payload.itemName||payload.itemId}</p><p className="mt-1 text-xs text-neutral-500">Board {payload.boardId} · Item {payload.itemId}</p><div className="mt-3 divide-y divide-neutral-100 border-y border-neutral-100">{Object.entries(values).map(([columnId,value])=><div key={columnId} className="grid gap-1 py-2 sm:grid-cols-[9rem_1fr_1fr]"><span className="font-medium text-neutral-700">{columnId}</span><span className="break-words text-neutral-500">{before[columnId]?.text||before[columnId]?.value||"Empty"}</span><span className="break-words text-slate-950">→ {display(value)}</span></div>)}</div>{proposal.status==="pending"?<div className="mt-3 flex gap-2"><button type="button" disabled={disabled} onClick={()=>onDecision(proposal,"approve")} className="rounded-lg border border-[#D1B064] bg-[#FFF8E5] px-3 py-2 font-medium disabled:opacity-50">Approve update</button><button type="button" disabled={disabled} onClick={()=>onDecision(proposal,"reject")} className="rounded-lg border border-neutral-200 px-3 py-2 disabled:opacity-50">Reject</button></div>:<p className="mt-3 text-neutral-500">{proposal.status}</p>}</section>;
}

function QuickBooksCreateProposalBlock({proposal,disabled,onDecision}){
  const payload=proposal.proposedPayload||{},kind=payload.entityType||"record",proposed=payload.proposed||{};
  const lines=Array.isArray(proposed.Line)?proposed.Line:[];
  return <section className="border-y border-neutral-200 py-4 text-sm"><p className="font-semibold text-slate-950">Create QuickBooks {kind}</p><p className="mt-1 text-xs text-neutral-500">{payload.summary||"Review this accounting change"}</p>{kind==="Invoice"?<><p className="mt-2 text-xs font-medium text-amber-800">QuickBooks may email a new invoice automatically, depending on company settings.</p><p className="mt-3 text-xs text-neutral-700">Customer: {proposed.CustomerRef?.name||proposed.CustomerRef?.value||"Unknown"}</p><div className="mt-2 divide-y divide-neutral-100 border-y border-neutral-100">{lines.map((line,index)=><div key={index} className="flex justify-between gap-3 py-2 text-xs"><span>{line.Description||line.SalesItemLineDetail?.ItemRef?.name||line.SalesItemLineDetail?.ItemRef?.value||line.DetailType||`Line ${index+1}`}</span><span className="shrink-0">{line.Amount===undefined?"Amount not specified":String(line.Amount)}</span></div>)}</div></>:<p className="mt-3 text-xs text-neutral-700">{Object.entries(proposed).filter(([,value])=>value!==null && typeof value!=="object").slice(0,4).map(([key,value])=>`${humanField(key)}: ${String(value)}`).join(" · ")}</p>}<ProposalDetails label="QuickBooks details" value={proposed}/>{proposal.status==="pending"?<div className="mt-3 flex gap-2"><button type="button" disabled={disabled} onClick={()=>onDecision(proposal,"approve")} className="rounded-lg border border-[#D1B064] bg-[#FFF8E5] px-3 py-2 font-medium disabled:opacity-50">Approve QuickBooks create</button><button type="button" disabled={disabled} onClick={()=>onDecision(proposal,"reject")} className="rounded-lg border border-neutral-200 px-3 py-2 disabled:opacity-50">Reject</button></div>:<p className="mt-3 text-neutral-500">{proposal.status}</p>}</section>;
}

function ProposalBlock({block,proposals=[],disabled,onDecision}){
  const proposal=proposals.find((item)=>item.id===block.proposalId)||block.data;
  if(!proposal)return null;
  if (dashboardReviewTypes.includes(proposal.entityType)) {
    const label = String(proposal.proposedPayload?.operation || "Dashboard action").replace(/^propose_/, "").replaceAll("_", " ");
    return (
      <section className="mx-auto max-w-3xl rounded-xl border border-amber-200 bg-amber-50 p-4">
        <h3 className="font-semibold capitalize text-slate-950">{label}</h3>
        <p className="mt-1 text-sm capitalize text-slate-600">{proposal.status}</p>
        <ProposalDetails label="Proposed change" value={proposal.proposedPayload?.input} />
        {proposal.status === "pending" && (
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" disabled={disabled} onClick={() => onDecision(proposal, "reject")} className="rounded-lg border bg-white px-3 py-2 text-sm font-semibold">Reject</button>
            <button type="button" disabled={disabled || !proposal.proposedPayload?.input} onClick={() => onDecision(proposal, "approve")} className="rounded-lg bg-[#D1B064] px-3 py-2 text-sm font-semibold text-slate-950 disabled:opacity-50">Approve</button>
          </div>
        )}
      </section>
    );
  }
  if(proposal.entityType==="customer_appointment"&&proposal.actionType==="create")return <AppointmentProposalBlock proposal={proposal} disabled={disabled} onDecision={onDecision}/>;
  if(proposal.entityType==="government_customer_from_bid"&&proposal.actionType==="create")return <BidCustomerProposalBlock proposal={proposal} disabled={disabled} onDecision={onDecision}/>;
  if(proposal.entityType==="communication_message"&&proposal.actionType==="create")return <AutomatedTextProposalBlock proposal={proposal} disabled={disabled} onDecision={onDecision}/>;
  if(proposal.entityType==="monday_item"&&proposal.actionType==="update")return <MondayItemProposalBlock proposal={proposal} disabled={disabled} onDecision={onDecision}/>;
  if(proposal.entityType==="qbo_record"&&proposal.actionType==="create")return <QuickBooksCreateProposalBlock proposal={proposal} disabled={disabled} onDecision={onDecision}/>;
  const single=[proposal];
  return <><CustomerHandoff proposals={single} disabled={disabled} onDecision={onDecision}/><SalesHandoff proposals={single} disabled={disabled} onDecision={onDecision}/><SalesDocumentHandoff proposals={single} disabled={disabled} onDecision={onDecision}/><RemoteSignatureDelivery proposals={single}/><CustomerChangeHandoff proposals={single} disabled={disabled} onDecision={onDecision}/></>;
}

function groupEstimatePackages(blocks=[]){
  const sets=new Map();
  blocks.forEach((block,index)=>{
    const setId=block?.type==="estimate"?String(block.data?.packageSetId||""):"";
    if(!setId)return;
    if(!sets.has(setId))sets.set(setId,[]);
    sets.get(setId).push({block,index});
  });
  const groupedSets=new Map([...sets].filter(([,items])=>items.length>=2));
  if(!groupedSets.size)return blocks;
  return blocks.flatMap((block,index)=>{
    const setId=block?.type==="estimate"?String(block.data?.packageSetId||""):"",items=groupedSets.get(setId);
    if(!items)return [block];
    if(index!==items[0].index)return [];
    return [{type:"estimate_package_set",ref:setId,data:items.map((item)=>item.block.data)}];
  });
}

function EstimatePackageSet({estimates=[],disabled,onReply,customerView}){
  const recommended=estimates.find((estimate)=>/better|recommended/i.test(estimate.packageLabel||""));
  const [selected,setSelected]=useState(recommended?.packageLabel||estimates[0]?.packageLabel||"");
  const estimate=estimates.find((item)=>item.packageLabel===selected)||estimates[0];
  if(!estimate)return null;
  return <section className="space-y-3"><div className="grid gap-2 rounded-2xl border border-[#E8D7AA] bg-white p-2 sm:grid-cols-3">{estimates.map((item)=><button key={`${item.packageSetId}-${item.packageLabel}`} type="button" onClick={()=>setSelected(item.packageLabel)} className={classNames("rounded-xl px-3 py-2 text-left transition",item.packageLabel===estimate.packageLabel?"bg-[#FFF3CF] text-slate-950":"text-slate-500 hover:bg-slate-50")}><span className="block text-xs font-black uppercase tracking-wide">{item.packageLabel||item.title}</span><span className="mt-1 block text-sm font-bold">{optionalMoney(item.total)}</span><span className="block text-[10px]">{item.lineItems?.length||0} scope lines</span></button>)}</div><SalesDraftEstimate estimate={estimate} customerView={customerView}/>{!customerView?<div className="flex justify-end"><button type="button" disabled={disabled} onClick={()=>onReply(uiAction(`Use package ${JSON.stringify(estimate.packageLabel||estimate.title)} from comparison ${JSON.stringify(estimate.packageSetId)}. Preserve its exact structured line items, configurations, assumptions, and calculated totals, then prepare the confirmation-required Customer estimate.`,`Use the ${estimate.packageLabel||"selected"} package.`))} className="rounded-lg bg-[#D1B064] px-4 py-2.5 text-sm font-bold text-slate-950 disabled:opacity-45">Use {estimate.packageLabel||"selected"} package</button></div>:null}</section>;
}

function CapabilityGraphBlock({data={}}){
  const node=data.node,modules=Array.isArray(data.modules)?data.modules:[],operations=Array.isArray(node?.operations)?node.operations:[],external=Array.isArray(data.externalCapabilities)?data.externalCapabilities:[];
  return <details className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
    <summary className="cursor-pointer px-4 py-3 text-sm font-bold text-slate-700">{node?`${node.label} capabilities`:"Workspace capabilities"} · {node?operations.length:modules.length} available</summary>
    <div className="space-y-4 border-t border-slate-100 p-4">
      <p className="text-xs leading-5 text-slate-600">{node?.represents||data.workspace?.represents}</p>
      {modules.length?<div className="grid gap-2 sm:grid-cols-2">{modules.map((module)=><div key={module.id} className="rounded-xl bg-slate-50 p-3"><p className="text-xs font-bold text-slate-900">{module.label}</p><p className="mt-1 text-[11px] text-slate-500">{module.represents}</p><p className="mt-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">{module.objectTypes.join(" · ")}</p></div>)}</div>:null}
      {external.length?<div className="grid gap-2 sm:grid-cols-2">{external.map((item)=><div key={item.id} className="rounded-xl border border-amber-200 bg-amber-50/50 p-3"><p className="text-xs font-bold text-amber-900">{item.label} · unavailable</p><p className="mt-1 text-[11px] leading-4 text-amber-800">{item.reason}</p><p className="mt-2 text-[10px] font-semibold text-slate-500">Next: {item.validNextAction}</p></div>)}</div>:null}
      {node?<><div className="grid gap-2 sm:grid-cols-2"><div className="rounded-xl bg-slate-50 p-3"><p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Permission</p><p className="mt-1 text-xs text-slate-700">{node.permission}</p></div><div className="rounded-xl bg-slate-50 p-3"><p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Related objects</p><p className="mt-1 text-xs text-slate-700">{node.relationships?.map((item)=>item.label).join(" · ")||"None"}</p></div></div><div className="space-y-2">{operations.map((operation)=><details key={operation.id} className="rounded-xl border border-slate-200 p-3"><summary className="cursor-pointer text-xs font-bold text-slate-800">{operation.label} · {operation.action} · {String(operation.confirmation).replaceAll("_"," ")}</summary><div className="mt-3 grid gap-3 text-[11px] sm:grid-cols-2"><div><p className="font-bold uppercase tracking-wide text-slate-400">Required fields</p><p className="mt-1 text-slate-600">{operation.schema?.required?.join(", ")||"None"}</p></div><div><p className="font-bold uppercase tracking-wide text-slate-400">Available fields</p><p className="mt-1 text-slate-600">{operation.schema?.fields?.map((field)=>field.name).join(", ")||"None"}</p></div></div></details>)}</div>{node.route?<a href={node.route} className="inline-flex rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">Open {node.label}</a>:null}</>:null}
    </div>
  </details>;
}

export function SalesMessageBlocks({blocks=[],proposals=[],disabled,onReply,onDecision,customerView=false}){
  if(!Array.isArray(blocks)||!blocks.length)return null;
  const displayBlocks=groupEstimatePackages(blocks);
  return <div className="space-y-5">{displayBlocks.map((block,index)=>{
    const key=`${block.type}-${block.ref||block.proposalId||index}`;
    if(block.type==="text")return <MessageText key={key} text={block.markdown}/>;
    if(block.type==="proposal")return customerView?null:<ProposalBlock key={key} block={block} proposals={proposals} disabled={disabled} onDecision={onDecision}/>;
    if(block.type==="customer")return <SalesStructuredPanels key={key} data={{customer:block.data}} tier="" setTier={()=>{}} onReply={onReply} customerView={customerView}/>;
    if(block.type==="estimate")return <SalesDraftEstimate key={key} estimate={block.data} customerView={customerView}/>;
    if(block.type==="estimate_set")return <EstimatePackageSet key={key} estimates={block.data?.estimates||[]} disabled={disabled} onReply={onReply} customerView={customerView}/>;
    if(block.type==="estimate_package_set")return <EstimatePackageSet key={key} estimates={block.data} disabled={disabled} onReply={onReply} customerView={customerView}/>;
    if(block.type==="map")return <SalesStructuredPanels key={key} data={{map:block.data}} tier="" setTier={()=>{}} onReply={onReply} customerView={customerView}/>;
    if(block.type==="mobile_action")return <SalesStructuredPanels key={key} data={{mobileAction:{href:block.data.universalLink,qrValue:block.data.qrValue,label:block.data.label,detail:block.data.detail}}} tier="" setTier={()=>{}} onReply={onReply} customerView={customerView}/>;
    if(block.type==="customer_choices")return customerView?null:<CustomerChoiceBlock key={key} choices={block.data} disabled={disabled} onReply={onReply}/>;
    if(block.type==="catalog_choices"||block.type==="product_options")return null;
    if(block.type==="configured_product")return <ConfiguredProductBlock key={key} data={block.data}/>;
    if(block.type==="measurement_choices")return customerView?null:<MeasurementChoicesBlock key={key} choices={block.data} disabled={disabled} onReply={onReply}/>;
    if(block.type==="measurement")return <MeasurementBlock key={key} measurement={block.data}/>;
    if(block.type==="inspection_needs")return customerView?null:<InspectionNeedsBlock key={key} data={block.data} disabled={disabled} onReply={onReply}/>;
    if(block.type==="capability_graph")return null;
    if(block.type==="operation_ledger")return null;
    if(block.type==="input"&&block.kind==="appointment")return customerView?null:<AppointmentInputBlock key={key} block={block} disabled={disabled} onReply={onReply}/>;
    if(block.type==="input")return customerView?null:<TextInputBlock key={key} block={block} disabled={disabled} onReply={onReply}/>;
    return null;
  })}</div>;
}

function ConversationDropdown({
  conversations,
  activeConversationId,
  onSelect,
  onNew,
  open,
  onOpenChange,
}) {
  const root=useDismissibleLayer(open,()=>onOpenChange?.(false));
  const groups = splitConversations(conversations);
  return (
    <div ref={root} className="relative">
      <IconButton aria-expanded={open} aria-haspopup="dialog" label="Chats" onClick={() => onOpenChange?.(!open)}>
        <MoreHorizontal className="h-4 w-4" />
      </IconButton>
      <AnimatePresence>{open ? (
        <>
          <button
            type="button"
            aria-label="Close chats"
            className="fixed inset-0 z-40 cursor-default bg-transparent"
            onClick={() => onOpenChange?.(false)}
          />
          <AnimatedMenu role="dialog" aria-label="Chats" className="absolute right-0 top-10 z-50 w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 bg-white p-2 shadow-[0_14px_38px_rgba(15,23,42,0.12)]">
            <div className="flex items-center justify-between px-2 pb-2">
              <p className="text-xs font-semibold uppercase text-slate-500">Chats</p>
              <button
                type="button"
                onClick={() => {
                  onNew?.();
                  onOpenChange?.(false);
                }}
                className="inline-flex min-h-8 items-center gap-1 rounded-full px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <Plus className="h-3.5 w-3.5" />
                New
              </button>
            </div>
            <div className="max-h-[min(24rem,68vh)] overflow-y-auto">
              {[
                ["Starred", groups.starred],
                ["Recent", groups.recent],
              ].filter(([, items]) => items.length).map(([label, items]) => (
                <section key={label} className="border-t border-slate-100 py-2 first:border-t-0">
                  <p className="px-2 pb-1.5 text-[11px] font-semibold uppercase text-slate-400">{label}</p>
                  <div className="space-y-1">
                    {items.map((conversation) => {
                      const active = activeConversationId === conversation.id;
                      return (
                        <button
                          key={conversation.id}
                          type="button"
                          onClick={() => {
                            onSelect?.(conversation.id);
                            onOpenChange?.(false);
                          }}
                          className={classNames(
                            "w-full rounded-xl px-3 py-2 text-left transition",
                            active ? "bg-slate-100 text-slate-950" : "text-slate-700 hover:bg-slate-50",
                          )}
                        >
                          <span className="block truncate text-sm font-medium text-current">{conversation.title || "New chat"}</span>
                          <span className="mt-0.5 block text-xs text-slate-400">
                            {formatAge(conversation.lastMessageAt || conversation.updatedAt)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
              {!groups.starred.length && !groups.recent.length ? (
                <p className="border-t border-slate-100 px-3 py-4 text-sm text-slate-400">No chats yet.</p>
              ) : null}
            </div>
          </AnimatedMenu>
        </>
      ) : null}</AnimatePresence>
    </div>
  );
}

function MessageActions({ message, onFeedback, onRegenerate }) {
  if (message.role !== "assistant") return null;
  return (
    <div className="mt-3 flex items-center gap-1">
      <IconButton label="Copy response" onClick={() => navigator.clipboard?.writeText(message.content || "")}>
        <Copy className="h-4 w-4" />
      </IconButton>
      <IconButton label="Export response" onClick={() => downloadFromPost(`/api/ai/messages/${encodeURIComponent(message.id)}/export`)}>
        <Download className="h-4 w-4" />
      </IconButton>
      <IconButton label="Good response" onClick={() => onFeedback?.(message.id, "thumbs_up")}>
        <ThumbsUp className="h-4 w-4" />
      </IconButton>
      <IconButton label="Bad response" onClick={() => onFeedback?.(message.id, "thumbs_down")}>
        <ThumbsDown className="h-4 w-4" />
      </IconButton>
      <IconButton label="Regenerate" onClick={() => onRegenerate?.(message)}>
        <RefreshCw className="h-4 w-4" />
      </IconButton>
    </div>
  );
}

function readableUserMessage(text = "") {
  const links = /\[([^\]\n]{1,300})\]\((rebuildit-file:(?:library|workflow|customer):[a-zA-Z0-9:-]+|\/dashboard\?tab=(?:workflow|customers)&[^\s)]+)\)/g;
  const parts = [];
  let offset = 0;
  for (const match of String(text || "").matchAll(links)) {
    const [markup, label, href] = match;
    parts.push(String(text).slice(offset, match.index), href.startsWith("rebuildit-file:")
      ? <FileReference key={match.index} reference={{ ref: href.slice(15), name: label }}/>
      : <a key={match.index} href={href} className="font-medium underline underline-offset-2">{label}</a>);
    offset = match.index + markup.length;
  }
  parts.push(String(text || "").slice(offset));
  return parts;
}

export function UserMessageBubble({message,editing=false,draft="",disabled=false,onBeginEdit,onDraftChange,onCancel,onSubmit}={}) {
  const [openPhoto,setOpenPhoto]=useState(null);
  const photoDialogRef=useRef(null);
  const closePhoto=useCallback(()=>setOpenPhoto(null),[]);
  useModalKeyboard(Boolean(openPhoto),closePhoto,photoDialogRef);
  const photos=(Array.isArray(message?.attachments)?message.attachments:[]).filter((attachment)=>attachment?.type==="sales_before_photo"&&attachment?.url).slice(0,4);
  const documents=(Array.isArray(message?.attachments)?message.attachments:[]).filter((attachment)=>attachment?.type==="prompt_document").slice(0,4);
  if(editing)return <div className="w-full max-w-[min(560px,92%)] rounded-[22px] border border-slate-300 bg-white p-3 shadow-lg"><textarea aria-label="Edit message" value={draft} onChange={(event)=>onDraftChange?.(event.target.value)} onKeyDown={(event)=>{if(event.key==="Escape")onCancel?.();if((event.metaKey||event.ctrlKey)&&event.key==="Enter")onSubmit?.()}} rows={Math.min(12,Math.max(3,String(draft).split("\n").length+1))} className="w-full resize-y rounded-xl border border-slate-200 px-3 py-2 text-[15px] leading-7 text-slate-950 outline-none focus:border-[#D1B064]" autoFocus/><div className="mt-2 flex items-center justify-between gap-3"><p className="text-xs text-slate-600">Saving removes later chat messages. Changes already made to records stay in place.</p><div className="flex shrink-0 gap-2"><button type="button" onClick={onCancel} className="rounded-lg border px-3 py-2 text-xs font-bold text-slate-700">Cancel</button><button type="button" disabled={!String(draft).trim()||disabled} onClick={onSubmit} className="inline-flex items-center gap-1.5 rounded-lg bg-black px-3 py-2 text-xs font-bold text-white disabled:opacity-40"><Send className="h-3.5 w-3.5"/>Submit edit</button></div></div></div>;
  return <><div className="group relative max-w-[min(560px,92%)]"><div className="ai-user-bubble overflow-hidden text-[15px] leading-7">{photos.length?<div className={classNames("grid gap-1 p-1",photos.length===1?"grid-cols-1":"grid-cols-2")}>{photos.map((photo,index)=><button type="button" aria-label={`Open uploaded image ${index+1}`} onClick={()=>setOpenPhoto({...photo,index})} key={`${photo.id||photo.url}-${index}`} className="relative overflow-hidden text-left"><img src={photo.url} alt={`Uploaded image ${index+1}`} className={classNames("w-full object-cover transition hover:opacity-90",photos.length===1?"max-h-80":"aspect-[4/3]")}/></button>)}</div>:null}{documents.length?<div className="flex flex-wrap gap-2 px-5 pt-4">{documents.map((document)=><span key={document.id||document.name} className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-2 py-1 text-xs"><Paperclip size={13}/>{document.name}</span>)}</div>:null}<div className="whitespace-pre-wrap px-4 py-3">{readableUserMessage(message?.content)}</div></div>{message?.id!=="pending-user"&&!disabled?<button type="button" aria-label="Edit message" title="Edit message and branch from here" onClick={onBeginEdit} className="absolute -bottom-8 right-1 inline-flex h-7 w-7 items-center justify-center rounded-full text-slate-400 opacity-70 transition hover:bg-white hover:text-slate-700 focus:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"><Pencil className="h-3.5 w-3.5"/></button>:null}</div>{openPhoto?<div className="fixed inset-0 z-[70] grid place-items-center bg-black/80 p-4" role="presentation" onMouseDown={(event)=>{if(event.target===event.currentTarget)closePhoto();}}><section ref={photoDialogRef} role="dialog" aria-modal="true" aria-label={`Uploaded image ${openPhoto.index+1}`} className="relative max-h-[92vh] max-w-5xl overflow-hidden rounded-2xl bg-black shadow-2xl"><img src={openPhoto.url} alt={`Uploaded image ${openPhoto.index+1}`} className="max-h-[86vh] max-w-full object-contain"/><button type="button" onClick={closePhoto} aria-label="Close photo preview" className="absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-full bg-white/90 text-slate-900"><X className="h-4 w-4"/></button></section></div>:null}</>;
}

function formatThinking(value = "") {
  return String(value).replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/(?<!\n)\n(?!\n)/g, "\n\n").trim();
}

export function ThinkingText({ text = "" }) {
  return (
    <div className="mt-2 max-w-2xl text-xs leading-5 text-slate-400">
      <ReactMarkdown urlTransform={chatUrlTransform}
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({children}) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
          strong: ({children}) => <strong className="font-bold text-slate-500">{children}</strong>,
          em: ({children}) => <em className="italic">{children}</em>,
          del: ({children}) => <del className="line-through">{children}</del>,
          a: ({href, children}) => href?.startsWith("rebuildit-file:") ? <FileReference reference={{ref:href.slice(15),name:String(children)}}/> : <a href={href} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2 hover:text-slate-600">{children}</a>,
          ul: ({children}) => <ul className="my-2 list-disc space-y-1 pl-5">{children}</ul>,
          ol: ({children}) => <ol className="my-2 list-decimal space-y-1 pl-5">{children}</ol>,
          li: ({children}) => <li>{children}</li>,
          blockquote: ({children}) => <blockquote className="my-2 border-l-2 border-slate-300 pl-3">{children}</blockquote>,
          pre: ({children}) => <pre className="my-2 overflow-x-auto rounded-md bg-slate-100 p-2 text-slate-600">{children}</pre>,
          code: ({children, className}) => className
            ? <code className={classNames("font-mono", className)}>{children}</code>
            : <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-slate-500">{children}</code>,
        }}
      >
        {formatThinking(text)}
      </ReactMarkdown>
    </div>
  );
}

export function ThoughtStatus({ message, isStreamingMessage }) {
  const sources = Array.isArray(message?.sources) ? message.sources : [];
  if (isStreamingMessage && !message?.content?.trim()) return <ActivityDiagnostics data={{id:message?.id,created:message?.createdAt,status:"Working"}}><p className="mb-3 text-sm text-slate-500"><AITransitText>Working…</AITransitText></p></ActivityDiagnostics>;
  if (!sources.length) return null;
  return <ActivityDiagnostics data={{id:message.id,created:message.createdAt,sources,answer:message.content}}><AIActivityDisclosure label="Sources" className="mb-4">
    <ul className="space-y-1 text-xs text-neutral-600">{sources.slice(0, 12).map((source, index) =>
      <li key={`${source.type}-${source.id}-${index}`}>{source.href
        ? <a href={source.href} target={source.type === "internet" ? "_blank" : undefined} rel={source.type === "internet" ? "noreferrer noopener" : undefined} className="underline underline-offset-2">{source.label || "Open source"}</a>
        : source.label || "Source"}</li>)}</ul>
  </AIActivityDisclosure></ActivityDiagnostics>;
}

function humanField(value) {
  return String(value || "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replaceAll("_", " ");
}

function ProposalDetails({ label, value }) {
  function fields(input, prefix = "") {
    if (!input || typeof input !== "object") return [];
    return Object.entries(input).flatMap(([key, item]) => {
      if (/^(?:operation|idempotencyKey|expectedRevision|revision|entityId|token|password)$/i.test(key)) return [];
      const name = [prefix, humanField(key)].filter(Boolean).join(" · ");
      if (item && typeof item === "object") {
        if (Array.isArray(item)) return item.flatMap((entry, index) =>
          entry && typeof entry === "object" ? fields(entry, `${name} ${index + 1}`) : [[name, entry]]);
        return fields(item, name);
      }
      return [[name, item]];
    });
  }
  const rows = fields(value);
  if (!rows.length) return null;
  return <AIActivityDisclosure label={label}>
    <dl className="space-y-2 text-sm">{rows.map(([key, item], index) => <div key={`${key}-${index}`}>
      <dt className="font-medium capitalize text-slate-700">{key}</dt>
      <dd className="whitespace-pre-wrap break-words text-slate-600">{item == null ? "Empty" : typeof item === "boolean" ? (item ? "Yes" : "No") : String(item)}</dd>
    </div>)}</dl>
  </AIActivityDisclosure>;
}

async function downloadFromPost(url) {
  const response = await fetch(url, { method: "POST" });
  if (!response.ok) return;
  const blob = await response.blob();
  const disposition = response.headers.get("content-disposition") || "";
  const filename = /filename="([^"]+)"/i.exec(disposition)?.[1] || "rebuildit-ai-export.txt";
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}

function TracePanel({ actionProposals = [], sources = [], onClose, onProposalDecision }) {
  return (
    <aside className="fixed inset-y-0 right-0 z-50 flex w-[min(22rem,100vw)] min-h-0 flex-col border-l border-slate-200 bg-white shadow-xl xl:static xl:z-auto xl:w-80 xl:shrink-0 xl:shadow-none">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <h2 className="text-sm font-semibold text-slate-950">Review and activity</h2>
        <IconButton label="Close review panel" onClick={onClose}>
          <X className="h-4 w-4" />
        </IconButton>
      </div>
      <div tabIndex={0} aria-label="Review details" className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-4">
        {sources.length ? (
          <section className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">Sources</p>
            {sources.slice(0, 12).map((source) => (
              <div key={`${source.type}-${source.id}`} className="rounded-lg border border-slate-200 bg-white p-3">
                {source.href ? (
                  <a href={source.href} className="text-sm font-medium text-slate-950 hover:underline">
                    {source.label || source.id}
                  </a>
                ) : (
                  <p className="text-sm font-medium text-slate-950">{source.label || source.id}</p>
                )}
                <p className="mt-1 text-xs text-slate-500">
                  {formatDateTime(source.updatedAt)}
                </p>
              </div>
            ))}
          </section>
        ) : null}
        {actionProposals.length ? (
          <section className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">Changes to review</p>
            {actionProposals.map((proposal) => (
              <div key={proposal.id} className="rounded-lg border border-amber-200 bg-amber-50 p-3">
                <p className="text-sm font-semibold text-slate-950 capitalize">{proposal.entityType === "automation_publish" ? "Publish automation" : proposal.entityType === "automation_status" ? `${proposal.proposedPayload?.operation} automation` : dashboardReviewTypes.includes(proposal.entityType) ? String(proposal.proposedPayload?.operation || "Dashboard action").replace(/^propose_/, "").replaceAll("_", " ") : `${humanField(proposal.actionType)} ${humanField(proposal.entityType)}`}</p>
                <p className="mt-1 text-xs text-slate-600">
                  {proposal.status === "pending" ? "Ready for your review" : humanField(proposal.status)}
                </p>
                <ProposalDetails label="Proposed change" value={proposal.proposedPayload} />
                <ProposalDetails label="Before" value={proposal.beforePayload} />
                <ProposalDetails label="Diff" value={proposal.diff} />
                {proposal.entityType === "automation_publish" ? (
                  <p className="mt-2 text-xs text-slate-700">
                    {proposal.proposedPayload?.enabled ? "The new version will replace the active version immediately. " : "The workflow will stay disabled. "}
                    <a href="/dashboard/?tab=automations" target="_blank" rel="noreferrer" className="font-semibold underline">Review the draft in Automations</a>
                  </p>
                ) : null}
                {proposal.entityType === "automation_status" ? (
                  <p className="mt-2 text-xs text-slate-700">
                    {proposal.proposedPayload?.operation === "enable" ? "The published version can start accepting automatic triggers." : "New automatic triggers will stop. Existing runs are managed separately."}
                  </p>
                ) : null}
                {proposal.entityType === "automation_live_run" ? (
                  <p className="mt-2 text-xs text-slate-700">This will queue one live run. It can change records, contact providers, and incur charges.</p>
                ) : null}
                {proposal.entityType === "installer_dispatch_status" ? (
                  <p className="mt-2 text-xs text-slate-700">
                    {proposal.proposedPayload?.status === "published" ? "Publish" : "Cancel"} {proposal.proposedPayload?.title}. REBUILDIT will update the schedule and queue crew notifications.
                  </p>
                ) : null}
                {proposal.entityType === "installer_delivery_retry" ? (
                  <p className="mt-2 text-xs text-slate-700">Retry failed notifications for {proposal.proposedPayload?.title}. This can send SMS and push notifications.</p>
                ) : null}
                {proposal.entityType === "installer_job_chat_reply" ? (
                  <div className="mt-2 space-y-1 text-xs text-slate-700">
                    <p>Send to everyone in {proposal.proposedPayload?.title}.</p>
                    <p className="whitespace-pre-wrap break-words">{proposal.proposedPayload?.body}</p>
                  </div>
                ) : null}
                {proposal.entityType === "installer_account_review" ? (
                  <p className="mt-2 text-xs text-slate-700">
                    Change {proposal.proposedPayload?.name}’s installer account from {proposal.beforePayload?.status} to {proposal.proposedPayload?.status}.
                  </p>
                ) : null}
                {proposal.entityType === "installer_job_entry" ? (
                  <div className="mt-2 space-y-1 text-xs text-slate-700">
                    <p>Add this {proposal.proposedPayload?.type} to {proposal.proposedPayload?.jobName} and notify the currently assigned crew.</p>
                    <p className="whitespace-pre-wrap break-words">{proposal.proposedPayload?.body}</p>
                  </div>
                ) : null}
                {proposal.entityType === "staff_reentry_review" ? (
                  <p className="mt-2 text-xs text-slate-700">
                    {proposal.proposedPayload?.decision === "approved" ? "Clear the login lock for" : "Reject the re-entry request from"} {proposal.proposedPayload?.requesterName}.
                  </p>
                ) : null}
                {proposal.entityType === "staff_access_review" ? (
                  <p className="mt-2 text-xs text-slate-700">
                    {proposal.proposedPayload?.decision === "approved" ? "Grant" : "Reject the request for"} {proposal.proposedPayload?.permission} for {proposal.proposedPayload?.requesterName}.
                  </p>
                ) : null}
                {proposal.entityType === "recruiting_rejection" ? (
                  <p className="mt-2 text-xs text-slate-700">
                    Reject the pending application from {proposal.proposedPayload?.applicantName} and record the reviewed notes.
                  </p>
                ) : null}
                {proposal.entityType === "recruiting_approval" ? (
                  <div className="mt-2 space-y-1 text-xs text-slate-700">
                    <p>Activate {proposal.proposedPayload?.applicantName}’s staff account and send a password setup email if required.</p>
                    <p>Supervisors {proposal.proposedPayload?.supervisors?.map(({ name, id }) => name || id).join(", ") || "None selected"}</p>
                  </div>
                ) : null}
                {proposal.entityType === "inventory_monday_sync" ? (
                  <p className="mt-2 text-xs text-slate-700">
                    Sync inventory from Monday board {proposal.proposedPayload?.boardId}. Projects missing from the board can become inactive.
                  </p>
                ) : null}
                {proposal.entityType === "library_empty_folder" ? (
                  <p className="mt-2 text-xs text-slate-700">Permanently delete the empty Library folder {proposal.proposedPayload?.name}.</p>
                ) : null}
                {proposal.entityType === "library_file_delete" ? (
                  <p className="mt-2 text-xs text-slate-700">
                    Permanently remove {proposal.proposedPayload?.name} from the Library. Existing Customer and Work Flow attachments retain their document.
                    {proposal.proposedPayload?._execution?.storageCleanup === "failed" ? " The Library entry was removed, but storage cleanup failed." : ""}
                  </p>
                ) : null}
                {proposal.entityType === "invoice_post" ? (
                  <p className="mt-2 text-xs text-slate-700">Post this invoice to QuickBooks. QuickBooks may email the customer based on company settings.</p>
                ) : null}
                {proposal.entityType === "adp_export" ? (
                  <p className="mt-2 text-xs text-slate-700">Queue the reviewed time entries for ADP. Transfer status is available in Payroll.</p>
                ) : null}
                {proposal.entityType === "timecard_ach_payout" ? (
                  <p className="mt-2 text-xs text-slate-700">
                    Submit a {proposal.proposedPayload?.environment === "sandbox" ? "sandbox " : ""}payout of USD {proposal.proposedPayload?.payment?.amount}
                    {" "}to {proposal.proposedPayload?.employeeName}’s bank ending in {proposal.proposedPayload?.payment?.last4}.
                  </p>
                ) : null}
                {proposal.entityType === "quickbooks_approval" ? (
                  <p className="mt-2 text-xs text-slate-700">Approve {proposal.proposedPayload?.summary} for execution from the Accounting queue.</p>
                ) : null}
                {proposal.confirmationRequired ? (
                  <p className="mt-2 text-xs text-amber-800">Explicit confirmation required before execution.</p>
                ) : null}
                {proposal.status === "pending" ? (
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      onClick={() => onProposalDecision?.(proposal, "approve")}
                      className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[#D1B064] bg-[#FFF8E5] px-2.5 text-xs font-semibold text-slate-950 hover:bg-[#F7EAC2]"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {proposal.actionType === "delete" ? "Confirm Delete" : "Approve"}
                    </button>
                    <button
                      type="button"
                      onClick={() => onProposalDecision?.(proposal, "reject")}
                      className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-amber-100"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Reject
                    </button>
                  </div>
                ) : null}
              </div>
            ))}
          </section>
        ) : null}
        {!actionProposals.length && !sources.length ? <p className="text-sm text-slate-500">No actions or sources to review.</p> : null}
      </div>
    </aside>
  );
}

function RegenerateModal({ open, feedback, onFeedbackChange, onClose, onSubmit }) {
  const { playground } = useDashboardTabs();
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/45 px-4">
      <div className="w-full max-w-lg rounded-lg bg-white p-4 shadow-2xl">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-base font-semibold text-slate-950">What should {playground ? "USATII AI" : "REBUILDIT AI"} do differently?</h3>
          <IconButton label="Close" onClick={onClose}>
            <X className="h-4 w-4" />
          </IconButton>
        </div>
        <textarea
          value={feedback}
          onChange={(event) => onFeedbackChange(event.target.value)}
          rows={5}
          className="mt-4 w-full resize-none rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-950 outline-none focus:border-[#D1B064]"
          autoFocus
        />
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-9 items-center rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onSubmit}
            className="inline-flex min-h-9 items-center rounded-lg border border-[#D1B064] bg-[#FFF8E5] px-3 text-sm font-semibold text-slate-950 hover:bg-[#F7EAC2]"
          >
            Regenerate
          </button>
        </div>
      </div>
    </div>
  );
}

const ACTIVE_AI_CONVERSATION_KEY="rebuildit-ai-active-conversation";
const SALES_PHASE_LABELS={
  planned:"Planning sales work",
  recovery_restart:"Recovering the saved workflow",
  RESOLVE_CUSTOMER:"Resolving the Customer",
  PREPARE_CUSTOMER_CONFIRMATION:"Preparing Customer confirmation",
  LOAD_JOB_CONTEXT:"Loading Customer, measurements, and Catalog context",
  BUILD_ESTIMATE_INPUT:"Designing Good, Better, and Best",
  CALCULATE_ESTIMATE_SET:"Calculating the complete estimate set",
  PREPARE_ESTIMATE_CONFIRMATION:"Preparing estimate confirmation",
  EXECUTE_OPERATION:"Completing the requested Customer action",
  RENDER_RESULT:"Preparing the result",
  WAIT:"Waiting for your decision",
  COMPLETE:"Finishing Sales Expert",
};
export function salesThinkingLabel(state={}){
  const continuation=state?.pendingContinuation,pipeline=state?.salesPipeline;
  if(["pending","processing"].includes(continuation?.status)){
    return SALES_PHASE_LABELS[pipeline?.execution?.lastPhase]||"Approved — continuing";
  }
  return SALES_PHASE_LABELS[pipeline?.execution?.lastPhase]||"Starting Sales Expert…";
}
export function ThinkingActivity({label="",onStop,showLabel=true}){
  const { playground } = useDashboardTabs();
  return <div className="mx-auto mb-2 flex w-full max-w-[780px] items-center justify-end gap-3 px-1 py-1 text-sm">
    {showLabel ? <span role="status" className="mr-auto flex min-w-0 items-center gap-2 font-medium text-slate-700">
      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-neutral-400"/>
      <span className="truncate"><AITransitText>{label || (playground ? "Starting USATII AI…" : "Starting REBUILDIT AI…")}</AITransitText></span>
    </span> : null}
    <button type="button" onClick={onStop} className="shrink-0 rounded-md px-2 py-1 text-xs text-neutral-500 transition hover:bg-neutral-100">Stop</button>
  </div>;
}
export function selectResumableConversationId(conversations=[],requestedId=""){
  const requested=String(requestedId||"");
  return (conversations||[]).some((item)=>String(item.id)===requested)?requested:"";
}
export function resumeConversationMessages(messages=[],activeTurn=null){
  const resumed=[...(messages||[])];
  if(activeTurn?.status!=="processing")return resumed;
  if(!resumed.some((message)=>message.role==="user")&&activeTurn.displayMessage)resumed.push({id:`pending-user-${activeTurn.id}`,role:"user",content:activeTurn.displayMessage,attachments:[],createdAt:activeTurn.startedAt});
  if(resumed.at(-1)?.role!=="assistant")resumed.push({id:`assistant-active-${activeTurn.id}`,role:"assistant",content:"",trace:[],createdAt:activeTurn.startedAt});
  return resumed;
}

function ShareChatModal({open,onClose,conversation}){
  const [email,setEmail]=useState(""),[permission,setPermission]=useState("read"),[shares,setShares]=useState([]),[audit,setAudit]=useState([]),[working,setWorking]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const dialogRef=useRef(null);useModalKeyboard(open,onClose,dialogRef);
  useEffect(()=>{if(!open)return;const obsolete=dialogRef.current?.querySelector('option[value="write"]');obsolete?.remove();},[open]);
  const load=useCallback(async()=>{if(!open||!conversation?.id)return;setError("");const response=await fetch(`/api/ai/conversations/${encodeURIComponent(conversation.id)}/shares`,{cache:"no-store"}),data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||"Unable to load sharing settings.");setShares(data.shares||[]);setAudit(data.auditEvents||[]);},[conversation?.id,open]);
  useEffect(()=>{load().catch((cause)=>setError(String(cause?.message||cause)));},[load]);
  async function invite(event){event.preventDefault();setWorking(true);setError("");setNotice("");try{const response=await fetch(`/api/ai/conversations/${encodeURIComponent(conversation.id)}/shares`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email,permission,conversationTitle:conversation.title})}),data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||"Unable to share chat.");setEmail("");setNotice(data.emailSent?"Invitation sent.":`Access granted, but email could not be sent: ${data.emailError||"email is not configured"}`);await load();}catch(cause){setError(String(cause?.message||cause));}finally{setWorking(false);}}
  async function revoke(shareId){setWorking(true);setError("");try{const response=await fetch(`/api/ai/conversations/${encodeURIComponent(conversation.id)}/shares/${encodeURIComponent(shareId)}`,{method:"DELETE"}),data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||"Unable to remove access.");await load();}catch(cause){setError(String(cause?.message||cause));}finally{setWorking(false);}}
  if(!open)return null;
  const labels={read:"Can view",read_write:"Can view and contribute"};
  return <div className="fixed inset-0 z-[80] grid place-items-center bg-slate-950/45 p-4" onMouseDown={(event)=>{if(event.target===event.currentTarget)onClose();}}><section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="share-chat-title" className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-2xl"><header className="flex items-start justify-between gap-4 border-b p-5"><div><h2 id="share-chat-title" className="text-lg font-bold">Share this chat</h2><p className="mt-1 text-xs text-slate-500">Private by default. Only people listed here can access the transcript.</p></div><IconButton label="Close sharing" onClick={onClose}><X className="h-4 w-4"/></IconButton></header><div className="space-y-6 p-5"><form onSubmit={invite} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_190px_auto]"><input type="email" required value={email} onChange={(event)=>setEmail(event.target.value)} placeholder="teammate@example.com" className="min-w-0 rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-[#D1B064]"/><SiteSelect value={permission} onChange={(event)=>setPermission(event.target.value)} className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"><option value="read">Can view</option><option value="write">Can contribute only</option><option value="read_write">Can view and contribute</option></SiteSelect><button disabled={working} className="rounded-xl bg-[#D1B064] px-4 py-2.5 text-sm font-bold disabled:opacity-50">Send invite</button></form>{error?<p className="text-sm text-rose-600">{error}</p>:null}{notice?<p className="text-sm text-emerald-700">{notice}</p>:null}<section><h3 className="text-xs font-black uppercase tracking-wide text-slate-500">People with access</h3><div className="mt-2 divide-y rounded-xl border">{shares.length?shares.map((share)=><div key={share.id} className="flex items-center justify-between gap-3 p-3"><div className="min-w-0"><p className="truncate text-sm font-semibold">{share.email}</p><p className="text-xs text-slate-500">{labels[share.permission]}{share.emailDeliveryError?" · Email delivery failed":""}</p></div><button type="button" disabled={working} onClick={()=>revoke(share.id)} className="text-xs font-bold text-rose-700 disabled:opacity-50">Remove</button></div>):<p className="p-4 text-sm text-slate-500">Nobody else has access.</p>}</div></section><details><summary className="cursor-pointer text-xs font-black uppercase tracking-wide text-slate-500">Activity log · {audit.length}</summary><div className="mt-2 max-h-56 space-y-2 overflow-y-auto">{audit.map((event)=><div key={event.id} className="rounded-lg bg-slate-50 px-3 py-2 text-xs"><p className="font-semibold text-slate-700">{String(event.eventType||"").replaceAll("_"," ")}</p><p className="mt-0.5 text-slate-500">User {event.actorUserId} · {formatDateTime(event.createdAt)}</p></div>)}</div></details></div></section></div>;
}

export function AIChatShell({ onOpenDashboard, contextPages } = {}) {
  const { playground, tabOptions } = useDashboardTabs();
  const aiName = playground ? "USATII AI" : "REBUILDIT AI";
  const [conversations, setConversations] = useState([]);
  const [activeConversationId, setActiveConversationId] = useState("");
  const [messages, setMessages] = useState([]);
  const [composer, setComposer] = useState("");
  const [loading, setLoading] = useState(true);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState("");
  const [agentRuns, setAgentRuns] = useState([]);
  const [sources, setSources] = useState([]);
  const [actionProposals, setActionProposals] = useState([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [chatFolder, setChatFolder] = useState(null);
  const scopePages = useMemo(() => contextPages || Object.fromEntries((tabOptions || []).map(tab => [tab.id, { view: true }])), [contextPages, tabOptions]);
  const defaultScope = defaultAiWorkspaceScope(scopePages);
  const [workspaceScope, setWorkspaceScope] = useState(defaultScope);
  function changeWorkspaceScope(scope) {
    setWorkspaceScope(scope);
    if (activeConversationId) localStorage.setItem(`ai-scope:${activeConversationId}`, scope);
  }
  const [folderRevision, setFolderRevision] = useState(0);
  const [traceOpen, setTraceOpen] = useState(false);
  const [shareTarget,setShareTarget]=useState(null);
  const [streamingAssistantMessageId, setStreamingAssistantMessageId] = useState("");
  const [regenTarget, setRegenTarget] = useState(null);
  const [regenFeedback, setRegenFeedback] = useState("");
  const [proposalDecisionId,setProposalDecisionId]=useState("");
  const [editingMessageId,setEditingMessageId]=useState("");
  const [editDraft,setEditDraft]=useState("");
  const [promptQuota, setPromptQuota] = useState(null);
  const [mode, setMode] = useState(() => {
    if(typeof window==="undefined")return "assistant";
    const requested=new URLSearchParams(window.location.search).get("aiMode");
    return ["sales_expert","bid"].includes(requested)?requested:"assistant";
  });
  const [customerView,setCustomerView]=useState(false);
  const [salesBeforeImages,setSalesBeforeImages]=useState([]);
  const [composerPhotos,setComposerPhotos]=useState([]);
  const [composerDocuments,setComposerDocuments]=useState([]);
  const abortRef = useRef(null);
  const scrollContainerRef = useChatAutoScroll(messages.length > 0);

  const rememberConversation=useCallback((conversationId="")=>{
    if(typeof window==="undefined")return;
    const id=String(conversationId||"");
    if(id)window.localStorage.setItem(ACTIVE_AI_CONVERSATION_KEY,id);
    else window.localStorage.removeItem(ACTIVE_AI_CONVERSATION_KEY);
    const params=new URLSearchParams(window.location.search);
    if(id)params.set("aiConversationId",id);else params.delete("aiConversationId");
    const query=params.toString();
    window.history.replaceState(window.history.state,"",`${window.location.pathname}${query?`?${query}`:""}${window.location.hash}`);
  },[]);

  const activeConversation = useMemo(
    () => conversations.find((item) => item.id === activeConversationId) || null,
    [activeConversationId, conversations],
  );
  const canRead=!activeConversation||["owner","read","read_write"].includes(activeConversation.access||"owner");
  const canWrite=!activeConversation||["owner","read_write"].includes(activeConversation.access||"owner");

  const refreshConversations = useCallback(async () => {
    const response = await fetch("/api/ai/conversations?includeArchived=true&fullHistory=true", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data?.error || "Unable to load conversations.");
    setConversations(data.conversations || []);
    return data.conversations || [];
  }, []);

  const loadConversation = useCallback(async (conversationId, {preserveDraft=false}={}) => {
    if(!preserveDraft){setEditingMessageId("");setEditDraft("");}
    if (!conversationId) {
      setActiveConversationId("");
      setMessages([]);
      setSources([]);
      setActionProposals([]);
      return null;
    }
    const response = await fetch(`/api/ai/conversations/${encodeURIComponent(conversationId)}?fullHistory=true`, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data?.error || "Unable to load conversation.");
    setActiveConversationId(conversationId);
    if (!preserveDraft) {
      const rememberedScope = localStorage.getItem(`ai-scope:${conversationId}`);
      setWorkspaceScope(canUseAiWorkspaceScope(rememberedScope, scopePages) ? rememberedScope : "workspace");
    }
    rememberConversation(conversationId);
    setConversations((current)=>current.some((item)=>item.id===data.conversation?.id)?current.map((item)=>item.id===data.conversation.id?data.conversation:item):data.conversation?[data.conversation,...current]:current);
    const activeTurn=data.conversation?.state?.activeTurn;
    const resumedMessages=resumeConversationMessages(data.messages,activeTurn);
    const pendingContinuation=data.conversation?.state?.pendingContinuation;
    if(activeTurn?.status==="processing"||["pending","processing"].includes(pendingContinuation?.status)){
      setStreaming(true);
      setStreamingAssistantMessageId(activeTurn?.id?`assistant-active-${activeTurn.id}`:`assistant-continuation-${pendingContinuation.id}`);
    }else{
      setStreaming(false);
      setStreamingAssistantMessageId("");
      if(activeTurn?.status==="failed")setError(`${aiName} could not complete this response. Try again.`);
      else if(pendingContinuation?.status==="failed")setError("Sales Expert could not resume the approved work.");
    }
    setMessages(resumedMessages);
    setActionProposals(data.actionProposals || []);
    const sourcePhotos=(data.messages||[]).flatMap((message)=>message.attachments||[]).filter((attachment)=>attachment.type==="sales_before_photo"&&attachment.url).map((attachment)=>attachment.url);
    setSalesBeforeImages(sourcePhotos.slice(-4));
    if(!preserveDraft && data.conversation?.state?.pmDigest)setMode("assistant");
    else if(!preserveDraft && (activeTurn?.mode==="bid"||data.conversation?.state?.bidContext))setMode("bid");
    else if(!preserveDraft && (activeTurn?.mode==="sales_expert"||data.conversation?.state?.salesIntent))setMode("sales_expert");
    const latestAssistant = [...(data.messages || [])].reverse().find((message) => message.role === "assistant") || null;
    setSources(latestAssistant?.sources || []);
    return data;
  }, [aiName, rememberConversation, scopePages]);

  // Background work updates the transcript without resetting an in-progress edit,
  // the selected mode, or the user's position in another conversation.
  const refreshRunTranscript = useCallback(async (signal) => {
    if (!activeConversationId) return;
    const response = await fetch(`/api/ai/conversations/${encodeURIComponent(activeConversationId)}?fullHistory=true`, { cache: "no-store", signal });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Unable to refresh task results.");
    if (signal?.aborted) return;
    setMessages(data.messages || []);
    setActionProposals(data.actionProposals || []);
    setConversations((current) => current.map((chat) => chat.id === data.conversation?.id ? data.conversation : chat));
  }, [activeConversationId]);

  useEffect(()=>subscribeLiveUpdates(()=>refreshConversations(),{feature:'ai'}),[refreshConversations]);

  const refreshCapabilities = useCallback(async () => {
    const response = await fetch("/api/ai/capabilities", { cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (response.ok && data.promptQuota) setPromptQuota(data.promptQuota);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        void refreshCapabilities().catch(()=>{});
        const available=await refreshConversations();
        if (cancelled) return;
        const params=new URLSearchParams(window.location.search);
        const requested=params.get("aiConversationId")||window.localStorage.getItem(ACTIVE_AI_CONVERSATION_KEY)||"";
        const selected = selectResumableConversationId(available.filter(chat => !chat.archivedAt), requested);
        await loadConversation(selected);
        if (!cancelled && requested && selected === requested && params.get("aiActivity") === "1") setTraceOpen(true);
      } catch (loadError) {
        if (!cancelled) setError(String(loadError?.message || `Unable to load ${aiName}.`));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [aiName, loadConversation, refreshCapabilities, refreshConversations]);

  useEffect(()=>{
    if(!activeConversationId||!canRead)return;
    return subscribeLiveUpdates(async()=>{
      if(streamingAssistantMessageId && !String(streamingAssistantMessageId).startsWith('assistant-active-') && !String(streamingAssistantMessageId).startsWith('assistant-continuation-'))return;
      await loadConversation(activeConversationId,{preserveDraft:true});
    },{feature:'ai',roomId:activeConversationId});
  },[activeConversationId,canRead,loadConversation,streamingAssistantMessageId]);

  async function ensureConversation() {
    if (activeConversationId) return activeConversationId;
    const response = await fetch("/api/ai/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "New chat" }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data?.error || "Unable to create conversation.");
    setConversations((current) => [data.conversation, ...current]);
    setActiveConversationId(data.conversation.id);
    localStorage.setItem(`ai-scope:${data.conversation.id}`, workspaceScope);
    rememberConversation(data.conversation.id);
    if (chatFolder?.id) {
      const folderResponse = await fetch("/api/ai/folders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "move", conversationId: data.conversation.id, folderId: chatFolder.id }) });
      const folderData = await folderResponse.json();
      if (!folderResponse.ok) throw new Error(folderData.error || "Chat created, but it could not be added to the folder.");
      setFolderRevision(value => value + 1);
    }
    return data.conversation.id;
  }

  async function readSse(response, assistantDraftId) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const handleFrame = (rawFrame) => {
      const event = rawFrame.split("\n").find((line) => line.startsWith("event:"))?.slice(6).trim() || "message";
      const dataText = rawFrame
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n");
      const data = dataText ? JSON.parse(dataText) : {};
      if (event === "ai.user_message") {
        setMessages((current) => {const existing=current.findIndex((item)=>item.id===data.message?.id);if(existing>=0)return current.map((item)=>item.id===data.message.id?data.message:item);return current.map((item)=>item.id==="pending-user"?data.message:item)});
        const storedPhotos=(data.message?.attachments||[]).filter((attachment)=>attachment.type==="sales_before_photo"&&attachment.url).map((attachment)=>attachment.url);
        if(storedPhotos.length)setSalesBeforeImages(storedPhotos);
      }
      if(event==="ai.branch_pruned"){
        setMessages((current)=>{const index=current.findIndex((item)=>item.id===data.message?.id);return index<0?current:[...current.slice(0,index),data.message,...current.slice(index+1).filter((item)=>String(item.id).startsWith("assistant-"))]});
        setActionProposals([]);
        if(data.preservedExecutedActionCount)setError(`${data.preservedExecutedActionCount} previously executed action${data.preservedExecutedActionCount===1?" was":"s were"} preserved; editing chat history does not undo operational changes.`);
      }
      if (event === "ai.token") {
        setMessages((current) => current.map((item) => (
          item.id === assistantDraftId ? { ...item, content: `${item.content || ""}${data.token || ""}` } : item
        )));
      }
      if (event === "ai.response_reset") {
        setMessages((current) => current.map((item) => (
          item.id === assistantDraftId ? { ...item, content: "", reasoning: "" } : item
        )));
      }
      if (event === "ai.reasoning") {
        setMessages((current) => current.map((item) => (
          item.id === assistantDraftId ? { ...item, reasoning: `${item.reasoning || ""}${data.token || ""}` } : item
        )));
      }
      if (event === "ai.quota" && data.promptQuota) {
        setPromptQuota(data.promptQuota);
      }
      if (event === "ai.assistant_message") {
        setMessages((current) => current.map((item) => item.id === assistantDraftId ? data.message : item));
        setStreamingAssistantMessageId(data.message?.id || assistantDraftId);
        setSources(data.message?.sources || []);
      }
      if (event === "ai.done") {
        setStreamingAssistantMessageId("");
      }
      if (event === "ai.error") {
        setError(data.error || `${aiName} could not complete this response.`);
        setStreamingAssistantMessageId("");
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        if (frame.trim()) handleFrame(frame);
        boundary = buffer.indexOf("\n\n");
      }
    }
  }

  async function sendMessage(overridePrompt = "", options = {}) {
    const action=overridePrompt&&typeof overridePrompt==="object"?overridePrompt:null;
    const outgoingPhotos=Array.isArray(options.images)?options.images:composerPhotos.map((photo)=>photo.url);
    const outgoingDocuments=Array.isArray(options.documents)?options.documents:composerDocuments;
    const outgoingPhotoDrafts=Array.isArray(options.images)?outgoingPhotos.map((url,index)=>({name:`photo-${index+1}`,label:`Uploaded image ${index+1}`,url})):composerPhotos;
    const prompt = String(action?.prompt||overridePrompt||composer).trim()||((outgoingPhotos.length||outgoingDocuments.length)?"Inspect the attached files and describe what you find.":"");
    const displayMessage=String(action?.displayMessage||options.displayMessage||prompt).trim();
    if (!prompt || streaming || !canWrite) return;
    setComposer("");
    setComposerPhotos([]);
    setComposerDocuments([]);
    setError("");
    setSources([]);
    setActionProposals([]);
    setStreaming(true);
    const assistantDraftId = `assistant-${Date.now()}`;
    const pendingUserId = `pending-user-${Date.now()}`;
    setStreamingAssistantMessageId(assistantDraftId);
    const editMessageId=String(options.editMessageId||"");
    const pendingAttachments=[...outgoingPhotos.map((url,index)=>({id:`pending-photo-${index}`,type:"sales_before_photo",url,label:composerPhotos[index]?.label||`Uploaded image ${index+1}`})),...outgoingDocuments.map((document,index)=>({id:`pending-document-${index}`,type:"prompt_document",name:document.name}))];
    setMessages((current) => {if(!editMessageId)return [...current,{id:pendingUserId,role:"user",content:displayMessage,attachments:pendingAttachments,createdAt:new Date().toISOString()},{id:assistantDraftId,role:"assistant",content:"",trace:[],createdAt:new Date().toISOString()}];const index=current.findIndex((item)=>item.id===editMessageId);if(index<0)return current;return [...current.slice(0,index),{...current[index],content:displayMessage,revisionIndex:Number(current[index].revisionIndex||0)+1,updatedAt:new Date().toISOString()},{id:assistantDraftId,role:"assistant",content:"",trace:[],createdAt:new Date().toISOString()}]});

    let streamAccepted=false;
    try {
      const conversationId = await ensureConversation();
      const response = await fetch(`/api/ai/conversations/${encodeURIComponent(conversationId)}/runs`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ objective: prompt, mode: options.mode || mode, workspaceScope, images: outgoingPhotos, documents: outgoingDocuments, editMessageId: editMessageId || undefined }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to queue AI work.");
      streamAccepted = true;
      await loadConversation(conversationId);
    } catch (sendError) {
      setError(String(sendError?.message || "Unable to send message."));
      setMessages((current) => current.filter((item) => item.id !== assistantDraftId&&(streamAccepted||item.id!==pendingUserId)));
      if(outgoingPhotoDrafts.length)setComposerPhotos(outgoingPhotoDrafts);
      if(outgoingDocuments.length)setComposerDocuments(outgoingDocuments);
      if((editMessageId||streamAccepted)&&activeConversationId)await loadConversation(activeConversationId).catch(()=>{});
    } finally {
      setStreaming(false);
      setStreamingAssistantMessageId("");
      abortRef.current = null;
    }
  }

  async function stopCurrentWork(){
    if(!activeConversationId)return;
    setError("");
    abortRef.current?.abort();
    try{
      const response=await fetch(`/api/ai/conversations/${encodeURIComponent(activeConversationId)}/stop`,{method:"POST"});
      const payload=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(payload.error||`Unable to stop ${aiName}.`);
      setStreaming(false);
      setStreamingAssistantMessageId("");
      await loadConversation(activeConversationId);
    }catch(stopError){
      setError(String(stopError?.message||`Unable to stop ${aiName}.`));
    }
  }

  function beginEditMessage(message){if(streaming||message?.role!=="user"||message.id==="pending-user")return;setEditingMessageId(message.id);setEditDraft(message.content||"");setError("");}
  function cancelEditMessage(){setEditingMessageId("");setEditDraft("");}
  function submitEditedMessage(message){const value=editDraft.trim();if(!value||streaming)return;cancelEditMessage();sendMessage(value,{mode,editMessageId:message.id});}

  async function newChat(folder = null) {
    setWorkspaceScope(defaultScope);
    setChatFolder(folder);
    abortRef.current?.abort();
    setActiveConversationId("");
    setMessages([]);
    setSources([]);
    setActionProposals([]);
    setError("");
    setHistoryOpen(false);
    setStreamingAssistantMessageId("");
    setSalesBeforeImages([]);
    setComposerPhotos([]);
    setComposerDocuments([]);
    setEditingMessageId("");
    setEditDraft("");
    rememberConversation("");
  }

  async function addComposerPhotos(fileList){
    setError("");
    try{
      const remaining=Math.max(0,4-composerPhotos.length),files=[...(fileList||[])].filter((file)=>file?.type?.startsWith("image/"));
      if(!remaining)throw new Error("Remove a photo before adding another one.");
      if(!files.length)throw new Error("Choose a JPEG, PNG, or WebP image.");
      const prepared=await Promise.all(files.slice(0,remaining).map(optimizeSalesPhoto));
      setComposerPhotos((current)=>[...current,...prepared.map((photo,index)=>({...photo,label:`Uploaded image ${current.length+index+1}`}))].slice(0,4));
    }catch(photoError){setError(String(photoError?.message||"Unable to prepare that photo."));}
  }

  async function addComposerDocuments(fileList){
    setError("");
    try{
      const remaining=Math.max(0,4-composerDocuments.length),files=[...(fileList||[])];
      if(!remaining)throw new Error("Remove a document before adding another one.");
      const prepared=await Promise.all(files.slice(0,remaining).map(preparePromptDocument));
      if([...composerDocuments,...prepared].reduce((sum,document)=>sum+document.dataUrl.length,0)>3_000_000)throw new Error("The combined document upload must be under 3 MB.");
      setComposerDocuments((current)=>[...current,...prepared].slice(0,4));
    }catch(documentError){setError(String(documentError?.message||"Unable to prepare that document."));}
  }

  async function renameChat(conversationId, title) {
    const response = await fetch(`/api/ai/conversations/${encodeURIComponent(conversationId)}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Unable to rename chat.");
    setConversations((current) => current.map((chat) => chat.id === conversationId ? data.conversation : chat));
  }

  async function toggleStar(chat) {
    const response = await fetch(`/api/ai/conversations/${encodeURIComponent(chat.id)}/${chat.starred ? "unstar" : "star"}`, { method: "POST" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Unable to update pinned chat.");
    setConversations(current => current.map(item => item.id === chat.id ? data.conversation : item));
  }

  async function setChatArchived(chat, archived) {
    const response = await fetch(`/api/ai/conversations/${encodeURIComponent(chat.id)}`, archived ? { method: "DELETE" } : {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ archived: false }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Unable to update archived chat.");
    setConversations(current => current.map(item => item.id === chat.id
      ? (archived ? { ...item, archivedAt: new Date().toISOString() } : data.conversation)
      : item));
    if (archived && activeConversationId === chat.id) await newChat();
  }

  async function decideProposal(proposal, decision, extra = {}) {
    if(proposalDecisionId)return;
    setProposalDecisionId(String(proposal.id));
    setError("");
    let endpoint = "reject";
    if (decision === "approve") {
      endpoint = proposal.actionType === "delete" ? "confirm-delete" : "approve";
    }
    try{
      const response = await fetch(`/api/ai/action-proposals/${encodeURIComponent(proposal.id)}/${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: `Reviewed from ${aiName} chat.`, ...extra }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || "Unable to review action proposal.");
      setActionProposals((current) => current.map((item) => item.id === data.proposal.id ? data.proposal : item));
      if(decision==="approve"&&data.continuationQueued){
        setStreaming(true);
        setStreamingAssistantMessageId(`assistant-continuation-${data.continuationId}`);
      }
      if(activeConversationId)await loadConversation(activeConversationId);
    }catch(decisionError){
      setError(String(decisionError?.message||"Unable to review action proposal."));
    }finally{
      setProposalDecisionId("");
    }
  }

  async function feedback(messageId, type) {
    await fetch(`/api/ai/messages/${encodeURIComponent(messageId)}/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type }),
    });
  }

  async function regenerate(message, feedbackText) {
    const response = await fetch(`/api/ai/messages/${encodeURIComponent(message.id)}/regenerate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ feedback: feedbackText || "" }),
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && data.prompt) sendMessage(uiAction(data.prompt,"Regenerate the response."),{mode});
  }

  const hasMessages = messages.length > 0;
  const analyzeSalesIntake = ({ needs, images }) => {
    setSalesBeforeImages(images);
    return sendMessage(uiAction(
      `Analyze these before photos and act on the salesperson's explicit request.\n\nCUSTOMER NEEDS\n${needs}\n\nResolve the Customer from the supplied clues, perform every safe read needed, and prepare any requested Customer action for confirmation. Ask only one genuinely blocking question. Do not price unless the salesperson asked for pricing, and do not execute a write without approval.`,
      needs,
    ), { mode:"sales_expert",images });
  };


  const renderChatActions = chat => {
    const active = activeConversationId === chat.id;
    const owner = chat.isOwner;
    const url = `/api/ai/conversations/${encodeURIComponent(chat.id)}`;
    const runAction = action => () => action().catch(cause => setError(cause.message));
    return <div className="ai-sidebar-chat-actions">
      <button type="button" disabled={!owner} onClick={runAction(() => toggleStar(chat))}><Star size={14}/>{chat.starred ? "Unpin" : "Pin"}</button>
      <button type="button" disabled={!owner || Boolean(chat.state?.pmDigest)} onClick={() => { setSidebarOpen(false); setShareTarget(chat); }}><Share2 size={14}/>Share</button>
      <button type="button" disabled={!owner} onClick={runAction(() => setChatArchived(chat, true))}><Archive size={14}/>Archive chat</button>
      <button type="button" onClick={() => downloadFromPost(`${url}/export`)}><Download size={14}/>Export</button>
      {active && mode === "sales_expert" ? <><button type="button" onClick={() => { setCustomerView(current => !current); setTraceOpen(false); }}><Eye size={14}/>{customerView ? "Exit customer view" : "Customer view"}</button><button type="button" onClick={() => downloadFromPost(`${url}/consultation-export`)}><FileDown size={14}/>Consultation PDF</button></> : null}
      {active ? <button type="button" onClick={() => { setSidebarOpen(false); setTraceOpen(current => !current); }}><PanelRightOpen size={14}/>Activity</button> : null}
    </div>;
  };

  return (
    <div className="ai-workspace h-[calc(100dvh-65px)] overflow-hidden text-slate-950">
      <div className="flex h-full">

        <RegenerateModal
          open={Boolean(regenTarget)}
          feedback={regenFeedback}
          onFeedbackChange={setRegenFeedback}
          onClose={() => {
            setRegenTarget(null);
            setRegenFeedback("");
          }}
          onSubmit={() => {
            const target = regenTarget;
            setRegenTarget(null);
            setRegenFeedback("");
            if (target) regenerate(target, regenFeedback);
          }}
        />
        <ShareChatModal open={Boolean(shareTarget)} onClose={() => setShareTarget(null)} conversation={shareTarget}/>

        <div className="hidden h-full md:block"><AIChatSidebar title={aiName} conversations={conversations} activeId={activeConversationId} onSelect={(id) => loadConversation(id).catch((cause) => setError(cause.message))} onNew={newChat} onFolderContextChange={setChatFolder} folderRevision={folderRevision} onRename={renameChat} renderChatActions={renderChatActions} onRestore={chat => setChatArchived(chat, false).catch(cause => setError(cause.message))}/></div>
        {sidebarOpen ? <div className="fixed inset-0 z-50 flex bg-slate-950/30 md:hidden"><AIChatSidebar title={aiName} conversations={conversations} activeId={activeConversationId} onSelect={(id) => {setSidebarOpen(false);loadConversation(id).catch((cause) => setError(cause.message));}} onNew={(folder) => {setSidebarOpen(false);newChat(folder);}} onFolderContextChange={setChatFolder} folderRevision={folderRevision} onRename={renameChat} renderChatActions={renderChatActions} onRestore={chat => setChatArchived(chat, false).catch(cause => setError(cause.message))} onClose={() => setSidebarOpen(false)}/><button type="button" aria-label="Close chat history" className="flex-1" onClick={() => setSidebarOpen(false)}/></div> : null}
        <main className={`flex min-w-0 flex-1 flex-col ${!hasMessages && !loading ? "ai-new-chat" : ""}`}>
          <div className="px-3 py-2 md:hidden"><IconButton label="Open chat history" onClick={() => setSidebarOpen(true)}><PanelRightOpen size={18}/></IconButton></div>

          <AIRunTimeline key={activeConversationId} conversationId={activeConversationId} onRunsChange={setAgentRuns}/>
          <div ref={scrollContainerRef} className="ai-scroll-area min-h-0 flex-1 overflow-y-auto">
            {loading ? (
              <div className="flex h-full items-center justify-center text-sm text-slate-500">Loading {aiName}...</div>
            ) : !hasMessages ? (
              <div className="ai-empty-transcript">
                <h2>{workspaceScope !== "workspace" ? <>What would you like to do in {AI_WORKSPACE_SCOPES[workspaceScope]}?</> : "What can we get done today?"}</h2>
                {!canRead ? <p>You can contribute to this chat, but its transcript is hidden by the owner.</p> : null}
                {mode === "sales_expert" ? <details className="mt-6 text-sm text-neutral-500"><summary className="cursor-pointer">Start with customer details and photos</summary><div className="mt-4"><SalesExpertIntake disabled={streaming || !canWrite} onAnalyze={analyzeSalesIntake}/></div></details> : null}
              </div>
            ) : (
              <div className="ai-transcript mx-auto w-full px-4 py-7 sm:px-6">
                <div className="space-y-7">
                  {messages.map((message,index) => {
                    const blockProposalIds=new Set((message.blocks||[]).filter((block)=>block.type==="proposal").map((block)=>block.proposalId));
                    const messageProposals=actionProposals.filter((proposal)=>proposal.messageId===message.id||blockProposalIds.has(proposal.id)||(!proposal.messageId&&index===messages.length-1));
                    const messageRun = message.role === "user" ? agentRuns.find((run) =>
                      run.conversation_id === activeConversationId &&
                      (message.id === run.source_message_id || (!run.source_message_id && message.id === `user-run-${run.id}`))) : null;
                    const liveAnswer = messageRun?.answer_text && !messages.some(item => item.id === `assistant-run-${messageRun.id}`)
                      ? messageRun.answer_text : "";
                    return <div key={message.id}><article className={classNames(message.role === "user" ? "flex justify-end" : "")}>
                      {message.role === "user" ? (
                        <UserMessageBubble message={message} editing={editingMessageId===message.id} draft={editDraft} disabled={streaming||!activeConversation?.isOwner} onBeginEdit={()=>beginEditMessage(message)} onDraftChange={setEditDraft} onCancel={cancelEditMessage} onSubmit={()=>submitEditedMessage(message)}/>
                      ) : (
                        <div className="max-w-none">
                          <ThoughtStatus
                            message={message}
                            isStreamingMessage={streaming && streamingAssistantMessageId === message.id}
                          />
                          {mode === "sales_expert"? ((message.blocks||[]).length?<SalesMessageBlocks blocks={message.blocks} proposals={messageProposals} customerView={customerView} disabled={streaming||Boolean(proposalDecisionId)||!activeConversation?.isOwner} onDecision={decideProposal} onReply={(prompt)=>sendMessage(prompt,{mode:"sales_expert"})}/>:<SalesExpertResponse customerView={customerView} text={message.content || " "} disabled={streaming||Boolean(proposalDecisionId)||!canWrite} onReply={(prompt)=>sendMessage(prompt,{mode:"sales_expert"})}/>) : <><MessageText text={message.content || " "} streaming={streaming && streamingAssistantMessageId === message.id} />{messageProposals.map((proposal)=><div key={proposal.id} className="mt-4"><ProposalBlock block={{proposalId:proposal.id}} proposals={messageProposals} disabled={streaming||Boolean(proposalDecisionId)||!activeConversation?.isOwner} onDecision={decideProposal}/></div>)}</>}
                          {!customerView?<MessageActions
                            message={message}
                            onFeedback={feedback}
                            onRegenerate={(target) => {
                              setRegenTarget(target);
                              setRegenFeedback("");
                            }}
                          />:null}
                        </div>
                      )}
                    </article>{messageRun ? <div className="mt-7"><AIRunProgress run={messageRun} conversationId={activeConversationId}/>{liveAnswer ? <div className="mt-4"><MessageText text={liveAnswer} streaming={messageRun.status === "running"} /></div> : null}{actionProposals.filter((proposal) => proposal.id === messageRun.pending_proposal_id).map((proposal) => <div key={proposal.id} className="mt-4"><ProposalBlock block={{proposalId:proposal.id}} proposals={[proposal]} disabled={Boolean(proposalDecisionId)||!activeConversation?.isOwner} onDecision={decideProposal}/></div>)}</div> : null}</div>;
                  })}
                  <div />
                </div>
              </div>
            )}
          </div>

          <div className="ai-composer-dock">
            {canWrite ? <WorkspaceScope scope={workspaceScope} onChange={changeWorkspaceScope} tabs={tabOptions || []} pages={scopePages} disabled={streaming}/> : null}
              {streaming?<ThinkingActivity label="Working…" onStop={stopCurrentWork} showLabel={!messages.some(message => message.role === "assistant" && message.id === streamingAssistantMessageId)}/>:null}
              {canWrite?<Composer value={composer} tabs={tabOptions || []} onChange={setComposer} onError={setError} onSubmit={() => sendMessage("", { mode })} disabled={streaming} mode={mode} onModeChange={setMode} allowImages images={composerPhotos} onAddImages={addComposerPhotos} onRemoveImage={(index)=>setComposerPhotos((current)=>current.filter((_,itemIndex)=>itemIndex!==index))} documents={composerDocuments} onAddDocuments={addComposerDocuments} onRemoveDocument={(index)=>setComposerDocuments((current)=>current.filter((_,itemIndex)=>itemIndex!==index))}/>:<p className="mx-auto max-w-3xl rounded-xl border border-slate-200 bg-white px-4 py-3 text-center text-sm text-slate-600">Read-only chat. Ask the owner for contribution access to add messages.</p>}

              {error ? <p className="mt-2 text-center text-sm text-rose-600">{error}</p> : null}
          </div>
        </main>

        {traceOpen&&!customerView ? (
          <TracePanel
            actionProposals={actionProposals}
            sources={sources}
            onClose={() => setTraceOpen(false)}
            onProposalDecision={decideProposal}
          />
        ) : null}
      </div>
    </div>
  );
}
