"use client";
import {subscribeLiveUpdates} from "@/lib/client/live-updates";

import ActivityDiagnostics from "./ActivityDiagnostics";
import AIActivityDisclosure from "./AIActivityDisclosure";
import { BookOpen, ListChecks, Pencil, Search, Wrench } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

const labels = { queued: "Queued", running: "Working", waiting_for_user: "Needs your input", waiting_for_approval: "Needs approval", waiting_for_auth: "Needs login", waiting_for_browser: "Working in browser", paused: "Paused", completed: "Completed", failed: "Failed", cancelled: "Cancelled" };

export default function AIRunTimeline({ conversationId, onRunsChange }) {
  const [error, setError] = useState("");
  const endpoint = `/api/ai/conversations/${encodeURIComponent(conversationId)}/runs`;
  const load = useCallback(async (signal) => {
    const response = await fetch(endpoint, { cache: "no-store", signal });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Unable to load task progress.");
    if (signal.aborted) return;
    const nextRuns = data.runs || [];
    onRunsChange?.(nextRuns);
    setError("");
  }, [endpoint, onRunsChange]);

  useEffect(() => {
    if (!conversationId) return;
    const controller = new AbortController();
    const stop=subscribeLiveUpdates(async()=>{try{await load(controller.signal);}catch(cause){if(!controller.signal.aborted){setError(cause.message);throw cause;}}},{feature:'ai',roomId:conversationId});
    return()=>{controller.abort();stop();};
  }, [conversationId, load]);

  return error ? <p role="alert" className="mx-auto max-w-4xl px-4 text-sm text-rose-700">{error}</p> : null;
}

function BrowserHandoff({conversationId,runId}){
  const [browser,setBrowser]=useState(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const [username,setUsername]=useState(""),[password,setPassword]=useState(""),[otp,setOtp]=useState("");
  const endpoint=`/api/ai/conversations/${encodeURIComponent(conversationId)}/runs/${encodeURIComponent(runId)}/browser`;
  const refresh=useCallback(async(signal)=>{
    const response=await fetch(endpoint,{cache:"no-store",signal});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||"Unable to load browser progress.");
    setBrowser(data.browser);setError("");
  },[endpoint]);
  useEffect(()=>{
    const controller=new AbortController();
    const stop=subscribeLiveUpdates(async()=>{try{await refresh(controller.signal);}catch(cause){if(!controller.signal.aborted){setError(cause.message);throw cause;}}},{feature:'ai',roomId:conversationId});
    return()=>{controller.abort();stop();};
  },[conversationId,refresh]);
  async function act(payload){
    setBusy(true);setError("");
    try{
      const response=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.error||"Unable to update browser task.");
      setPassword("");setOtp("");await refresh();
    }catch(cause){setError(cause.message);}finally{setBusy(false);}
  }
  if(!browser)return error?<p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>:null;
  return <div className="mt-4 space-y-3 border-t border-neutral-200 pt-3 text-sm">
    <p className="text-neutral-600">Browser: {browser.session.status.replaceAll("_"," ").toLowerCase()}{browser.session.currentUrl?` · ${browser.session.currentUrl}`:""}</p>
    {browser.session.status==="WAITING_FOR_AUTH"?(browser.authRequests||[]).map((request)=><form key={request.id} className="space-y-2" onSubmit={(event)=>{event.preventDefault();act({action:"auth",requestId:request.id,username,password,otp});}}>
      <p>Sign in to {request.portalDomain} to continue.</p>
      <div className="flex flex-wrap gap-2"><input aria-label="Browser username" autoComplete="username" value={username} onChange={(event)=>setUsername(event.target.value)} className="rounded-lg border border-neutral-200 px-3 py-2" placeholder="Username or email"/><input aria-label="Browser password" type="password" autoComplete="current-password" required value={password} onChange={(event)=>setPassword(event.target.value)} className="rounded-lg border border-neutral-200 px-3 py-2" placeholder="Password"/><input aria-label="Browser verification code" autoComplete="one-time-code" value={otp} onChange={(event)=>setOtp(event.target.value)} className="w-36 rounded-lg border border-neutral-200 px-3 py-2" placeholder="Code if needed"/><button disabled={busy} className="rounded-lg border border-neutral-300 px-3 py-2">Continue</button></div>
    </form>):null}
    {(browser.approvals||[]).map((approval)=><div key={approval.id} className="space-y-2"><p>{approval.summary}</p><p className="text-xs text-neutral-500">{approval.actionType.replaceAll("_"," ")}{approval.requestPayload?.pageUrl?` · ${approval.requestPayload.pageUrl}`:""}</p><div className="flex gap-2"><button type="button" disabled={busy} onClick={()=>act({action:"approval",approvalId:approval.id,decision:"APPROVED"})} className="rounded-lg border border-neutral-300 px-3 py-2">Approve</button><button type="button" disabled={busy} onClick={()=>act({action:"approval",approvalId:approval.id,decision:"REJECTED"})} className="rounded-lg border border-neutral-300 px-3 py-2">Reject</button></div></div>)}
    {browser.session.status==="WAITING_FOR_AUTH"&&browser.session.liveViewUrl?<div className="flex flex-wrap items-center gap-2"><a href={browser.session.liveViewUrl} target="_blank" rel="noopener noreferrer" className="underline">Open browser to sign in</a><button type="button" disabled={busy} onClick={()=>act({action:"take_control"})} className="rounded-lg border border-neutral-300 px-3 py-2">Take over login</button></div>:null}
    {browser.session.status==="WAITING_FOR_USER_CONTROL"?<div className="flex flex-wrap items-center gap-2">{browser.session.liveViewUrl?<a href={browser.session.liveViewUrl} target="_blank" rel="noopener noreferrer" className="underline">Open browser</a>:null}<button type="button" disabled={busy} onClick={()=>act({action:"return_control"})} className="rounded-lg border border-neutral-300 px-3 py-2">Continue with Assistant</button></div>:null}
    {error?<p role="alert" className="text-rose-700">{error}</p>:null}
  </div>;
}

const toolLabels = {
  list_monday_boards: "Find Monday.com boards",
  read_monday_board: "Read Monday.com board",
  read_monday_inventory_board: "Read Monday.com inventory",
  propose_monday_item_create: "Prepare a Monday.com item",
  propose_monday_item_update: "Prepare a Monday.com update",
  propose_monday_item_archive: "Prepare a Monday.com archive",
  list_workflow_v1_boards: "Find Work boards",
  read_workflow_v1_board: "Read Work board",
  read_workflow_installs: "Read the Work Installs board",
  read_workflow_recent_clients: "Read recent Work clients",
  query_workflow_v1_items: "Query Work records",
};

function formatDuration(milliseconds) {
  const seconds = Number.isFinite(milliseconds) ? Math.max(0, Math.floor(milliseconds / 1000)) : 0;
  return seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`;
}

function useRunClock(active) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(clock);
  }, [active]);
  return now;
}

export function RunToolActivity({ steps = [], active, now }) {
  if (!steps.length) return null;
  return <ol aria-label="Tool activity" className="ml-2 mt-1 space-y-1.5 border-l border-neutral-200 pl-3.5 text-sm leading-5 text-neutral-600">
    {steps.map(step => {
      const finished = step.finishedAt ? Date.parse(step.finishedAt) : now;
      const duration = step.status !== "started" || active ? formatDuration(finished - Date.parse(step.startedAt)) : "";
      const title = toolLabels[step.operation] || step.label || "Workspace tool";
      const action = step.action || step.operation?.split("_")[0];
      const Icon = ["search", "query", "list"].includes(action) ? Search
        : action === "read" ? BookOpen
          : ["create", "update", "propose"].includes(action) ? Pencil : Wrench;
      const status = step.status === "completed"
        ? step.records == null ? "Completed" : `${step.records} ${step.countOnly ? "matches" : "returned"}`
        : step.status === "failed" ? "Failed"
          : step.status === "uncertain" ? "Needs verification" : active ? "In progress" : "Interrupted";
      return <li key={step.id}><ActivityDiagnostics data={step}><div className="flex items-start gap-2 py-0.5">
        <Icon size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-neutral-400"/>
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
          <span className="break-words text-neutral-700">{title}{step.target ? <span className="text-neutral-500"> · {step.target}</span> : null}</span>
          {step.source && !title.includes(step.source) ? <span className="text-xs">{step.source}</span> : null}
          <span className="text-xs text-neutral-500">{status}</span>
        </div>
        {duration ? <span className="shrink-0 text-xs tabular-nums text-neutral-500">{duration}</span> : null}
      </div></ActivityDiagnostics></li>;
    })}
  </ol>;
}

export function AIRunProgress({ run, conversationId }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [answer, setAnswer] = useState("");
  const active = ["queued", "running", "waiting_for_browser"].includes(run?.status);
  const now = useRunClock(active);
  if (!run) return null;
  const writingAnswer = run.status === "running" && Boolean(run.answer_text);
  const end = active ? Math.max(now, Date.parse(run.updated_at)) : Date.parse(run.updated_at);
  const duration = formatDuration(end - Date.parse(run.created_at));
  const stage = writingAnswer ? "Writing answer" : run.status === "waiting_for_browser" ? labels[run.status]
    : run.checking_answer ? "Checking the answer" : toolLabels[run.pending_operation] || run.pending_label || "Thinking";
  const label = active ? `${stage} · ${duration}` : run.status === "completed" ? `Worked for ${duration}` : labels[run.status] || "Task activity";
  async function control(action) {
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/ai/conversations/${encodeURIComponent(conversationId)}/runs`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: run.id, action, instruction: answer }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to update task.");
      setAnswer("");
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  return <section className="ai-run-progress" aria-label="Assistant progress">
    <ActivityDiagnostics data={{stage,duration,...run}}><AIActivityDisclosure inTransit={active && !writingAnswer} label={label} icon={ListChecks}>
      <RunToolActivity steps={run.tool_activity} active={active} now={now}/>
      <div className="mt-3 flex gap-4 text-xs text-neutral-500">
        {active ? <button disabled={busy} onClick={() => control("pause")}>Pause</button> : null}
        {["paused", "failed"].includes(run.status) && run.error?.code !== "AI_MONDAY_SCOPE_CHANGED" ? <button disabled={busy} onClick={() => control("resume")}>Resume</button> : null}
        {!["completed", "cancelled"].includes(run.status) ? <button disabled={busy} onClick={() => control("cancel")}>Stop</button> : null}
      </div>

    </AIActivityDisclosure></ActivityDiagnostics>
    {run.status === "waiting_for_user" && run.response ? <p className="mt-4 whitespace-pre-wrap leading-7">{run.response}</p> : null}
    {run.error && run.status === "failed" ? <p role="alert" className="mt-3 text-sm text-rose-700">{run.error.code === "AI_MONDAY_SCOPE_CHANGED" ? "Send the question again to rerun it against Monday.com." : run.error.code === "AI_PAGINATION_EXHAUSTED" ? "The lookup could not advance beyond the saved pages. The retrieved records are saved." : "This task could not finish. Resume it or try again."}</p> : null}
    {error ? <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p> : null}
    {run.status === "waiting_for_user" && run.reconciliation ? <p className="mt-4 text-sm leading-6 text-neutral-700">The last change could not be verified. Tell the assistant what happened or ask it to check the record before continuing.</p> : null}
    {run.status === "waiting_for_user" ? <form className="mt-4 flex gap-3" onSubmit={(event) => { event.preventDefault(); control("respond"); }}><textarea aria-label="Reply to assistant" required value={answer} onChange={(event) => setAnswer(event.target.value)} className="min-w-0 flex-1 rounded-xl border border-neutral-200 p-3"/><button disabled={busy} className="self-end rounded-lg border px-3 py-2">Reply</button></form> : null}
    {run.status==="waiting_for_browser"&&run.browser_session_id?<BrowserHandoff conversationId={conversationId} runId={run.id}/>:null}
  </section>;
}
