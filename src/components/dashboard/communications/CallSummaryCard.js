"use client";
import { useState } from "react";
import { ConnectionDisclosure } from "../relationships/ConnectionDisclosure";

import { Copy, RefreshCw, Sparkles, ThumbsDown, ThumbsUp, X } from "lucide-react";

function parseBullets(value){return String(value||"").split(/\n+/).map((line)=>line.replace(/^[-*•]\s*/,"").trim()).filter(Boolean);}

function statusLabel(status,hasContent){
  if(hasContent)return "Ready";
  if(["queued","processing","retry"].includes(String(status||"").toLowerCase()))return "Processing";
  if(String(status||"").toLowerCase()==="failed")return "Failed";
  return "Pending";
}
function MutedDetails({title,status,children}){
  return <ConnectionDisclosure title={<span className="flex items-center gap-2"><span>{title}</span><span className="text-[11px] font-normal text-slate-400">{status}</span></span>} className="rounded-xl bg-slate-50/70 px-3.5">
    <div className="border-t border-slate-100 pt-3">{children}</div>
  </ConnectionDisclosure>;
}

export function CallSummaryCard({call,canWrite=false,onViewTranscript=null,onRegenerate=null}){
  const [summarizing,setSummarizing]=useState(false);
  const isQuo=String(call?.externalCallId||"").startsWith("quo:");
  async function summarize(){if(summarizing)return;setSummarizing(true);try{await onRegenerate?.(call);}finally{setSummarizing(false);}}
  const transcript=String(call?.transcriptText||"").trim();
  const summaryBullets=parseBullets(call?.summaryText);
  const nextSteps=Array.isArray(call?.nextStepsJson)?call.nextStepsJson.map((line)=>String(line||"").trim()).filter(Boolean):[];
  const summaryState=statusLabel(call?.summaryStatus,summaryBullets.length>0||nextSteps.length>0);
  const intelligence=call?.intelligenceJson&&typeof call.intelligenceJson==="object"?call.intelligenceJson:{};
  const hasSignals=Boolean(intelligence.sentiment||intelligence.outcome||intelligence.objections?.length||intelligence.topics?.length||intelligence.coachingMarkers?.length);

  async function copySummary(){
    const text=["Call summary",...summaryBullets.map((line)=>`• ${line}`),"","Next steps",...nextSteps.map((line,index)=>`${index+1}. ${line}`)].join("\n").trim();
    if(!text)return;
    try{await navigator.clipboard.writeText(text);}catch{}
  }

  if(isQuo && !summaryBullets.length && !nextSteps.length) return <section className="mt-4" aria-label="Call summary">{canWrite?<button type="button" disabled={summarizing || ["ringing","answered"].includes(call?.status)} onClick={summarize} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm text-slate-500 hover:bg-slate-50 disabled:opacity-50"><Sparkles className={`h-4 w-4 ${summarizing?"animate-pulse":""}`}/>{summarizing?"Summarizing…":"Summarize call"}</button>:<p className="text-xs text-slate-400">No summary yet.</p>}</section>;
  return <section className="mt-4 space-y-2" aria-label="Call intelligence">
    <div className="overflow-hidden rounded-[22px] border border-slate-100 bg-white shadow-[0_1px_2px_rgba(15,23,42,.03)]">
      <div className="px-5 pb-5 pt-4"><div className="flex items-center justify-between gap-4"><p className="text-sm font-medium text-slate-950">Call summary <span className="inline-flex items-center gap-1 font-normal text-violet-500">Powered by AI <Sparkles className="h-3.5 w-3.5"/></span></p>{transcript?<button type="button" onClick={()=>onViewTranscript?.(call)} className="text-sm text-slate-500 hover:text-slate-900">View transcript</button>:null}</div>
      {summaryBullets.length?<ul className="mt-4 space-y-3 text-[15px] leading-5 text-slate-600">{summaryBullets.map((line,index)=><li key={`${line}-${index}`} className="flex gap-3"><span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-violet-500"/><span>{line}</span></li>)}</ul>:<p className="mt-4 text-sm text-slate-400">{call?.processingError||`Summary ${summaryState.toLowerCase()}.`}</p>}
      {nextSteps.length?<div className="mt-5"><p className="text-sm font-medium text-slate-950">Next steps</p><ul className="mt-3 space-y-3 text-[15px] leading-5 text-slate-600">{nextSteps.map((line,index)=><li key={`${line}-${index}`} className="flex gap-3"><span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-violet-500"/><span>{line}</span></li>)}</ul></div>:null}
      <div className="mt-4 flex flex-wrap gap-3">{canWrite&&transcript?<button type="button" onClick={()=>onRegenerate?.(call)} className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-slate-800"><RefreshCw className="h-3.5 w-3.5"/>Regenerate</button>:null}{summaryBullets.length||nextSteps.length?<button type="button" onClick={copySummary} className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-slate-800"><Copy className="h-3.5 w-3.5"/>Copy</button>:null}</div></div>
      <div className="flex items-center gap-4 border-t border-slate-100 px-5 py-3 text-sm text-slate-500"><span>Is this summary accurate?</span><button type="button" aria-label="Summary is accurate" className="hover:text-slate-900"><ThumbsUp className="h-4 w-4"/></button><button type="button" aria-label="Summary is inaccurate" className="hover:text-slate-900"><ThumbsDown className="h-4 w-4"/></button><X className="ml-auto h-4 w-4"/></div>
    </div>
    {hasSignals?<MutedDetails title="Call signals" status={intelligence.sentiment||"Ready"}><div className="space-y-3 text-sm text-slate-600">{intelligence.outcome?<p><span className="font-medium text-slate-800">Outcome:</span> {intelligence.outcome}</p>:null}{intelligence.topics?.length?<p><span className="font-medium text-slate-800">Topics:</span> {intelligence.topics.join(", ")}</p>:null}{intelligence.objections?.length?<div><p className="font-medium text-slate-800">Objections</p><ul className="mt-1 list-disc space-y-1 pl-5">{intelligence.objections.map((item)=><li key={item}>{item}</li>)}</ul></div>:null}{intelligence.coachingMarkers?.length?<div><p className="font-medium text-slate-800">Coaching</p><ul className="mt-1 space-y-1">{intelligence.coachingMarkers.map((item,index)=><li key={`${item.label}-${index}`}>{item.label}{item.note?` · ${item.note}`:""}</li>)}</ul></div>:null}</div></MutedDetails>:null}
  </section>;
}
