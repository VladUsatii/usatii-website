"use client";
import { installerConversation, installerConversationDetail, installerDispatchId, installerThreadId } from "@/lib/installer-dispatch/conversation";
import {subscribeLiveUpdates} from "@/lib/client/live-updates";
import SiteSelect from "@/components/ui/Selector";


import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ContactProfilePanel } from "@/components/dashboard/communications/ContactProfilePanel";
import { ConversationList } from "@/components/dashboard/communications/ConversationList";
import { ConversationThread } from "@/components/dashboard/communications/ConversationThread";
import { CommunicationsSidebar } from "@/components/dashboard/communications/CommunicationsSidebar";
import { ContactsView } from "@/components/dashboard/communications/ContactsView";
import { ActivityView } from "@/components/dashboard/communications/ActivityView";
import { AnalyticsView } from "@/components/dashboard/communications/AnalyticsView";
import { CommunicationsSettingsView } from "@/components/dashboard/communications/CommunicationsSettingsView";
import { CommunicationsMobileNav } from "@/components/dashboard/communications/CommunicationsMobileNav";
import { ContactEditorModal } from "@/components/dashboard/communications/ContactEditorModal";
import { CallLogModal } from "@/components/dashboard/communications/CallLogModal";
import { DialerModal } from "@/components/dashboard/communications/DialerModal";
import { TranscriptModal } from "@/components/dashboard/communications/TranscriptModal";
import { NewTextComposerModal } from "@/components/dashboard/communications/NewTextComposerModal";
import { useDashboardSoftphone } from "@/components/dashboard/DashboardSoftphoneProvider";

function buildThreadFilters({ tab, quickFilter, inboxId, direction, handledByTeam, dateRange }) {
  const params = new URLSearchParams();
  params.set("tab", tab || "chats");
  params.set("status", "open");
  params.set("limit", "60");
  if (inboxId) params.set("inboxId", inboxId);
  if (direction) params.set("direction", direction);
  if (handledByTeam) params.set("handledByTeam", handledByTeam);
  if (dateRange) params.set("dateRange", dateRange);

  if (quickFilter === "unread") {
    params.set("unread", "true");
  } else if (quickFilter === "missed") {
    params.set("missed", "true");
  } else if (quickFilter === "voicemail") {
    params.set("voicemail", "true");
  } else if (quickFilter === "unresponded") {
    params.set("unresponded", "true");
  }

  return params;
}

async function fetchJson(url, init = undefined) {
  const response = await fetch(url, {
    cache: "no-store",
    headers: {
      Accept: "application/json",
      ...(init?.headers || {}),
    },
    ...init,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(String(data?.error || "Request failed."));
  }
  return data;
}

function normalizeThreadDetailPayload(data, fallback = null) {
  return {
    canWrite: data?.canWrite ?? fallback?.canWrite ?? false,
    thread: data?.thread || fallback?.thread || null,
    contact: data?.contact || fallback?.contact || data?.thread?.contact || null,
    messages: Array.isArray(data?.messages)
      ? data.messages
      : Array.isArray(fallback?.messages)
        ? fallback.messages
        : [],
    calls: Array.isArray(data?.calls)
      ? data.calls
      : Array.isArray(fallback?.calls)
        ? fallback.calls
        : [],
    notes: Array.isArray(data?.notes)
      ? data.notes
      : Array.isArray(fallback?.notes)
        ? fallback.notes
        : [],
    activity: Array.isArray(data?.activity)
      ? data.activity
      : Array.isArray(fallback?.activity)
        ? fallback.activity
        : [],
    contactTimeline: Array.isArray(data?.contactTimeline)
      ? data.contactTimeline
      : Array.isArray(fallback?.contactTimeline)
        ? fallback.contactTimeline
        : [],
    tasks: Array.isArray(data?.tasks)
      ? data.tasks
      : Array.isArray(fallback?.tasks)
        ? fallback.tasks
        : [],
    identitySuggestions: Array.isArray(data?.identitySuggestions)
      ? data.identitySuggestions
      : Array.isArray(fallback?.identitySuggestions)
        ? fallback.identitySuggestions
        : [],
    members: Array.isArray(data?.members)
      ? data.members
      : Array.isArray(fallback?.members)
        ? fallback.members
        : [],
  };
}

export function resolveSelectedCommunicationsThread(threads, selectedThreadId, detail) {
  const normalizedId = String(selectedThreadId || "");
  return (
    threads.find((item) => String(item?.id || "") === normalizedId) ||
    (detail && String(detail.thread?.id || "") === normalizedId ? detail.thread : null)
  );
}

const LIVE_SESSION_STATUSES = new Set(["created", "ringing", "accepted", "connecting", "active", "held", "transferring"]);

function normalizeRealtimeSnapshots(snapshot) {
  const activeCalls = Array.isArray(snapshot?.activeCalls) ? snapshot.activeCalls : [];
  return activeCalls
    .filter((item) => item?.callSession?.id && LIVE_SESSION_STATUSES.has(String(item.callSession.status || "").toLowerCase()))
    .sort((a, b) => new Date(b.callSession.updatedAt || b.callSession.createdAt || 0) - new Date(a.callSession.updatedAt || a.callSession.createdAt || 0));
}

function formatCallSessionStatus(status) {
  const normalized = String(status || "").trim().toLowerCase();
  if (normalized === "accepted" || normalized === "connecting") return "Connecting";
  if (normalized === "active") return "Active";
  if (normalized === "held") return "Held";
  if (normalized === "transferring") return "Transferring";
  return "Ringing";
}

function ActiveCallTabs({ snapshots = [], onOpenThread }) {
  if (snapshots.length === 0) return null;
  return (
    <div className="fixed bottom-36 right-4 z-30 flex max-w-[calc(100vw-2rem)] flex-wrap justify-end gap-2 lg:bottom-4 lg:right-[26rem]">
      {snapshots.map(({ callSession, ringAttempts = [] }) => {
        const acceptedAttempt = ringAttempts.find((item) => item.status === "accepted" || item.status === "answered");
        const caller = callSession.callerDisplayName || callSession.fromNumber || "Unknown caller";
        const handler = callSession.answeredByName || acceptedAttempt?.userName || "";
        return (
          <button
            key={callSession.id}
            type="button"
            onClick={() => callSession.threadId && onOpenThread?.(callSession.threadId)}
            disabled={!callSession.threadId}
            className="min-w-0 max-w-56 rounded-t-xl border border-b-0 border-blue-200 bg-white px-3 py-2 text-left shadow-[0_-8px_24px_rgba(15,23,42,0.12)] transition hover:bg-blue-50 disabled:cursor-default"
          >
            <span className="flex items-center gap-2">
              <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-500" />
              <span className="truncate text-xs font-semibold text-slate-950">{caller}</span>
            </span>
            <span className="mt-0.5 block truncate text-[11px] text-slate-500">
              {formatCallSessionStatus(callSession.status)}{handler ? ` · ${handler}` : ""}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function CommunicationsTab() {
  const searchParams = useSearchParams();
  const customerCallOpenedRef = useRef("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [currentUser, setCurrentUser] = useState(null);
  const [permissions, setPermissions] = useState({ canRead: false, canWrite: false, canManageInboxSettings: false });
  const [provider, setProvider] = useState({ name: "asterisk", isManual: false, supportsSmsSend: false });
  const [inboxes, setInboxes] = useState([]);
  const [teamMembers, setTeamMembers] = useState([]);
  const [communicationTeams, setCommunicationTeams] = useState([]);
  const [contactAccounts, setContactAccounts] = useState([]);
  const [customFieldDefinitions, setCustomFieldDefinitions] = useState([]);
  const [duplicateGroups, setDuplicateGroups] = useState([]);
  const [duplicateGroupsLoading, setDuplicateGroupsLoading] = useState(false);
  const [selectedInboxId, setSelectedInboxId] = useState("");

  const requestedView = String(searchParams.get("communicationsView") || "");
  const [activeView, setActiveView] = useState(() => ["threads","contacts","activity","analytics","settings"].includes(requestedView) ? requestedView : "threads");
  const [threadTab, setThreadTab] = useState("chats");
  const [callDetailOpen, setCallDetailOpen] = useState(false);
  const [quickFilter, setQuickFilter] = useState("open");
  const [callDirection, setCallDirection] = useState("");
  const [handledByTeam, setHandledByTeam] = useState("");
  const [threadDateRange, setThreadDateRange] = useState("");

  const [threads, setThreads] = useState([]);
  const [threadsLoading, setThreadsLoading] = useState(false);
  const [threadsStale, setThreadsStale] = useState(false);
  const [selectedThreadId, setSelectedThreadId] = useState("");
  const threadsRequestRef = useRef(0);
  const installerReplyRequests = useRef({});
  const requestedDispatchId = searchParams.get("dispatchId") || "";
  const detailRequestRef = useRef(0);

  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailStale, setDetailStale] = useState(false);

  const [contacts, setContacts] = useState([]);
  const [contactsLoading, setContactsLoading] = useState(false);
  const [contactsSearch, setContactsSearch] = useState(()=>searchParams.get("contactSearch")||"");

  const [activityItems, setActivityItems] = useState([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityRange, setActivityRange] = useState("7d");
  const [activityFilter, setActivityFilter] = useState("all");
  const [activityScope, setActivityScope] = useState("all");

  const [analyticsSnapshot, setAnalyticsSnapshot] = useState(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);

  const [composerEditing, setComposerEditing] = useState(false);
  const [noteEditing, setNoteEditing] = useState(false);

  const [contactEditorOpen, setContactEditorOpen] = useState(false);
  const [contactEditorInitial, setContactEditorInitial] = useState(null);
  const [newTextOpen, setNewTextOpen] = useState(false);

  const [callLogModalOpen, setCallLogModalOpen] = useState(false);
  const [callLogContact, setCallLogContact] = useState(null);
  const [callLogThread, setCallLogThread] = useState(null);
  const [transcriptModalOpen, setTranscriptModalOpen] = useState(false);
  const [transcriptCall, setTranscriptCall] = useState(null);
  const [transcriptSaving, setTranscriptSaving] = useState(false);

  const [dialerOpen, setDialerOpen] = useState(false);
  const [dialerContact, setDialerContact] = useState(null);
  const [dialerThread, setDialerThread] = useState(null);

  useEffect(() => {
    const phone = String(searchParams?.get("callPhone") || "").trim();
    const name = String(searchParams?.get("callName") || "Customer").trim();
    const requestKey = `${phone}:${name}`;
    if (!phone || customerCallOpenedRef.current === requestKey) return;
    customerCallOpenedRef.current = requestKey;
    setActiveView("threads");
    setThreadTab("calls");
    setDialerContact({
      id: "",
      name,
      phone,
      phoneE164: phone,
      source: "customer_workspace",
    });
    setDialerThread(null);
    setDialerOpen(true);
  }, [searchParams]);

  const [settingsDraftInbox, setSettingsDraftInbox] = useState(null);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsActionLoading, setSettingsActionLoading] = useState("");
  const [presenceItems, setPresenceItems] = useState([]);
  const [presenceLoading, setPresenceLoading] = useState(false);
  const [activeCallSnapshots, setActiveCallSnapshots] = useState([]);

  const [aiPanelOpen, setAiPanelOpen] = useState(false);
  const [mobileProfileOpen, setMobileProfileOpen] = useState(false);
  const [mobileThreadPanel, setMobileThreadPanel] = useState("list");

  const canWrite = Boolean(permissions?.canWrite);
  const selectedInbox=useMemo(()=>inboxes.find((item)=>item.id===selectedInboxId)||null,[inboxes,selectedInboxId]);
  const inboxMode=selectedInbox?.provider==="asterisk"?"calls":selectedInbox?.provider==="voipms"?"chats":"both";
  const handleSelectInbox=useCallback((inboxId)=>{
    const next=inboxes.find((item)=>item.id===inboxId);
    threadsRequestRef.current += 1;
    detailRequestRef.current += 1;
    setSelectedInboxId(inboxId);
    setActiveView("threads");
    setThreads([]);
    setSelectedThreadId("");
    setDetail(null);
    setDetailLoading(false);
    setDetailStale(false);
    setMobileProfileOpen(false);
    setMobileThreadPanel("list");
    setCallDetailOpen(false);
    if(next?.provider==="asterisk")setThreadTab("calls");
    else if(next?.provider==="voipms")setThreadTab("chats");
    else if(next?.provider==="quo")setThreadTab("chats");
  },[inboxes]);

  const handleSelectMobileView = useCallback((view) => {
    setActiveView(view);
    setMobileProfileOpen(false);
    if (view === "threads") setMobileThreadPanel("list");
  }, []);

  useEffect(() => {
    if (!mobileProfileOpen) return undefined;
    const closeOnEscape = (event) => { if (event.key === "Escape") setMobileProfileOpen(false); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [mobileProfileOpen]);

  const selectedThread = useMemo(
    () => resolveSelectedCommunicationsThread(threads, selectedThreadId, detail),
    [detail, selectedThreadId, threads],
  );

  const selectedContact = detail?.contact || selectedThread?.contact || null;
  const isEditingAny = composerEditing || noteEditing || contactEditorOpen || callLogModalOpen || transcriptModalOpen;

  const loadBootstrap = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await fetchJson("/api/dashboard/communications/bootstrap");
      setCurrentUser(data.currentUser || null);
      setPermissions(data.permissions || { canRead: false, canWrite: false, canManageInboxSettings: false });
      setProvider(data.provider || { name: "asterisk", isManual: false });
      setInboxes(Array.isArray(data.inboxes) ? data.inboxes : []);
      setTeamMembers(Array.isArray(data.teamMembers) ? data.teamMembers : []);
      setCommunicationTeams(Array.isArray(data.communicationTeams) ? data.communicationTeams : []);
      setContactAccounts(Array.isArray(data.contactAccounts) ? data.contactAccounts : []);
      setCustomFieldDefinitions(Array.isArray(data.customFieldDefinitions) ? data.customFieldDefinitions : []);

      const initialInboxId = String(data.defaultInbox?.id || data.inboxes?.[0]?.id || "");
      setSelectedInboxId(initialInboxId);

      const initialThreads = Array.isArray(data.initialThreads) ? data.initialThreads : [];
      setThreads(initialThreads);

      const firstThreadId = String(initialThreads[0]?.id || "");
      setSelectedThreadId((current) => current || firstThreadId);
      setSettingsDraftInbox(data.defaultInbox || data.inboxes?.[0] || null);
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to load communications snapshot."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!requestedDispatchId) return;
    setActiveView("threads"); setThreadTab("chats");
    setSelectedThreadId(installerThreadId(requestedDispatchId)); setMobileThreadPanel("detail");
  },[requestedDispatchId]);

  const loadThreads = useCallback(
    async ({ silent = false, throwOnError = false } = {}) => {
      const requestId = ++threadsRequestRef.current;
      if (!silent) {
        setThreadsLoading(true);
      }

      try {
        const params = buildThreadFilters({
          tab: threadTab,
          quickFilter,
          inboxId: selectedInboxId,
          direction: callDirection,
          handledByTeam,
          dateRange: threadDateRange,
        });

        const [data, installerInbox] = await Promise.all([
          fetchJson(`/api/dashboard/communications/threads?${params.toString()}`),
          threadTab !== "calls" && selectedInbox?.provider !== "quo" && currentUser?.canViewInstallerChats && !["missed","voicemail"].includes(quickFilter)
            ? fetchJson("/api/dashboard/communications/installer-chats?conversations=1") : Promise.resolve({items:[]}),
        ]);
        if (requestId !== threadsRequestRef.current) return;
        const rooms = installerInbox.items.map(installerConversation).filter(room => (quickFilter !== "unread" || room.unreadCount > 0) && (quickFilter !== "unresponded" || room.lastDirection === "inbound"));
        const nextItems = [...(Array.isArray(data.items) ? data.items : []),...rooms].sort((a,b)=>new Date(b.lastActivityAt || 0)-new Date(a.lastActivityAt || 0));
        setThreads(nextItems);
        setThreadsStale(false);

        setSelectedThreadId((current) => {
          if (installerDispatchId(current) && selectedInbox?.provider !== "quo") return current;
          if (current && nextItems.some((item) => item.id === current)) return current;
          return String(nextItems[0]?.id || "");
        });
      } catch (cause) {
        if (requestId !== threadsRequestRef.current) return;
        setThreadsStale(true);
        if(throwOnError)throw cause;
      } finally {
        if (requestId === threadsRequestRef.current) {
          setThreadsLoading(false);
        }
      }
    },
    [callDirection, handledByTeam, quickFilter, selectedInboxId, selectedInbox?.provider, threadDateRange, threadTab, currentUser?.canViewInstallerChats],
  );

  const loadThreadDetail = useCallback(async (threadId, { silent = false, throwOnError = false } = {}) => {
    const requestId = ++detailRequestRef.current;
    if (!threadId) {
      setDetail(null);
      return;
    }

    if (!silent) {
      setDetailLoading(true);
    }

    try {
      const dispatchId = installerDispatchId(threadId);
      let data;
      if (dispatchId) {
        const result = await fetchJson(`/api/dashboard/communications/installer-chats?conversationId=${encodeURIComponent(dispatchId)}`);
        data = {...installerConversationDetail(result.dispatch, result.currentPmId),canWrite:result.canWrite};
        if (requestId !== detailRequestRef.current) return;
        const received = new Set(result.dispatch.replies.map(reply=>"reply:"+reply.id));
        await Promise.all((result.dispatch.messageReceipts || []).filter(n=>received.has(n.eventKey)).map(n=>fetchJson("/api/dashboard/communications/installer-chats",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({operation:"read_notification",id:n.id})})));
        setThreads(current=>current.map(room=>room.id===threadId?{...room,unreadCount:0}:room));
      } else data = await fetchJson(`/api/dashboard/communications/threads/${threadId}`);
      if (requestId !== detailRequestRef.current) return;
      setDetail(normalizeThreadDetailPayload(data));
      setDetailStale(false);
    } catch (cause) {
      if (requestId !== detailRequestRef.current) return;
      if (!silent) {
        setDetail(null);
      }
      setDetailStale(true);
      if(throwOnError)throw cause;
    } finally {
      if (requestId === detailRequestRef.current) {
        setDetailLoading(false);
      }
    }
  }, []);

  const loadContacts = useCallback(async () => {
    setContactsLoading(true);
    try {
      const params = new URLSearchParams();
      params.set("limit", "200");
      if (contactsSearch) params.set("search", contactsSearch);
      const data = await fetchJson(`/api/dashboard/communications/contacts?${params.toString()}`);
      setContacts(Array.isArray(data.items) ? data.items : []);
    } catch {
      // Ignore to keep UI stable.
    } finally {
      setContactsLoading(false);
    }
  }, [contactsSearch]);

  const loadActivity = useCallback(async () => {
    setActivityLoading(true);
    try {
      const params = new URLSearchParams();
      params.set("limit", "200");
      params.set("range", activityRange);
      params.set("filter", activityFilter);
      params.set("scope", activityScope);
      const data = await fetchJson(`/api/dashboard/communications/activity?${params.toString()}`);
      setActivityItems(Array.isArray(data.items) ? data.items : []);
    } catch {
      // Ignore to keep UI stable.
    } finally {
      setActivityLoading(false);
    }
  }, [activityFilter, activityRange, activityScope]);

  const loadAnalytics = useCallback(async (filters = {}) => {
    setAnalyticsLoading(true);
    try {
      const query = new URLSearchParams(Object.entries(filters || {}).filter(([, value]) => value !== "" && value != null));
      const data = await fetchJson(`/api/dashboard/communications/analytics${query.size ? `?${query}` : ""}`);
      setAnalyticsSnapshot(data.snapshot || null);
    } catch {
      // Ignore to keep UI stable.
    } finally {
      setAnalyticsLoading(false);
    }
  }, []);

  const loadProviderForInbox = useCallback(async (inboxId) => {
    if (!inboxId) return;
    try {
      const data = await fetchJson(`/api/dashboard/communications/provider/softphone?inboxId=${encodeURIComponent(inboxId)}`);
      setProvider((current) => ({
        ...current,
        name: data?.provider?.name || current.name || "asterisk",
        isManual: (data?.provider?.name || current.name || "asterisk") === "manual",
        supportsVoiceDial: Boolean(data?.provider?.supportsVoiceDial),
        supportsWebhook: Boolean(data?.provider?.supportsWebhook),
        supportsBrowserSoftphone: Boolean(data?.provider?.supportsBrowserSoftphone),
        availableProviders: data?.provider?.availableProviders || current.availableProviders || ["asterisk", "manual", "mock"],
        softphone: data?.provider?.softphone || current.softphone || { enabled: false },
        defaultPhoneNumber: data?.provider?.defaultPhoneNumber || current.defaultPhoneNumber || "",
        callCenterConfig: data?.provider?.callCenterConfig || current.callCenterConfig || {},
        callEventWebhook: data?.provider?.callEventWebhook || current.callEventWebhook || null,
        upstreamSources: data?.provider?.upstreamSources || current.upstreamSources || {},
      }));
    } catch {
      // Keep previously loaded provider state.
    }
  }, []);

  const loadPresence = useCallback(async () => {
    setPresenceLoading(true);
    try {
      const data = await fetchJson("/api/dashboard/communications/presence");
      setPresenceItems(Array.isArray(data.items) ? data.items : []);
    } catch {
      // Presence is advisory in MVP, so keep the last snapshot.
    } finally {
      setPresenceLoading(false);
    }
  }, []);

  const loadContactMetadata = useCallback(async () => {
    try {
      const [accountsData, fieldData] = await Promise.all([
        fetchJson("/api/dashboard/communications/accounts"),
        fetchJson("/api/dashboard/communications/custom-fields"),
      ]);
      setContactAccounts(Array.isArray(accountsData.items) ? accountsData.items : []);
      setCustomFieldDefinitions(Array.isArray(fieldData.items) ? fieldData.items : []);
    } catch {
      // Keep the last known metadata snapshot.
    }
  }, []);

  const loadDuplicateGroups = useCallback(async () => {
    setDuplicateGroupsLoading(true);
    try {
      const data = await fetchJson("/api/dashboard/communications/contacts/duplicates?limit=60");
      setDuplicateGroups(Array.isArray(data.items) ? data.items : []);
    } catch {
      // Keep the UI stable if duplicate analysis fails.
    } finally {
      setDuplicateGroupsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    if (!loading && activeView === "threads") {
      loadThreads({ silent: false });
    }
  }, [activeView, loading, loadThreads]);

  useEffect(() => {
    if (activeView === "contacts") {
      loadContacts();
    }
  }, [activeView, loadContacts]);

  useEffect(() => {
    if (activeView === "activity") {
      loadActivity();
    }
  }, [activeView, loadActivity]);

  useEffect(() => { loadPresence(); }, [activeView, loadPresence]);

  useEffect(() => {
    if (activeView === "analytics") {
      loadAnalytics();
    }
  }, [activeView, loadAnalytics]);

  useEffect(() => {
    if (!selectedThreadId || activeView !== "threads") return;
    loadThreadDetail(selectedThreadId, { silent: false });
  }, [activeView, loadThreadDetail, selectedThreadId]);

  useEffect(()=>{
    if(activeView!=="threads")return;
    return subscribeLiveUpdates(async event=>{
      await loadThreads({silent:true,throwOnError:true});
      if(selectedThreadId&&!installerDispatchId(selectedThreadId)&&(!event.roomId||event.roomId===selectedThreadId||['ready','resync','recovery'].includes(event.type)))await loadThreadDetail(selectedThreadId,{silent:true,throwOnError:true});
    },{feature:'communications',roomId:installerDispatchId(selectedThreadId)?'':selectedThreadId});
  },[activeView,selectedThreadId,loadThreadDetail,loadThreads]);

  useEffect(() => {
    if(activeView !== "threads" || selectedInbox?.provider === "quo" || !currentUser?.canViewInstallerChats || threadTab === "calls") return;
    const id = installerDispatchId(selectedThreadId);
    let version = "",cancelled = false;
    const endpoint = "/api/dashboard/communications/installer-chats";
    const sync = async(event)=>{
      const inbox = await fetchJson(endpoint+"?conversations=1");
      if(cancelled)return;
      const rooms=inbox.items.map(installerConversation).filter(room=>(quickFilter!=="unread"||room.unreadCount>0)&&(quickFilter!=="unresponded"||room.lastDirection==="inbound"));
      setThreads(current=>[...current.filter(room=>room.source!=="installer_job"),...rooms].sort((a,b)=>new Date(b.lastActivityAt||0)-new Date(a.lastActivityAt||0)));
      if(!id || (event.roomId && event.roomId!==id))return;
      const update=await fetchJson(`${endpoint}?messages=${id}&version=${version}`);
      if(cancelled)return;
      version=update.version;
      if(!update.unchanged) setDetail(current=>{
        if(current?.thread?.id!==installerThreadId(id))return current;
        const incoming=update.replies.map(r=>({id:r.id,body:r.body,createdAt:r.createdAt,direction:r.author.startsWith("p:")?"outbound":"inbound",authorName:r.authorName||(r.author.startsWith("i:")?current.contact.name:"Project manager"),authorUserId:r.author,status:"sent",channel:"installer_job",photo:r.photo||null}));
        const messages=[...new Map([...(current.messages||[]),...incoming].map(m=>[m.id,m])).values()].sort((a,b)=>new Date(a.createdAt)-new Date(b.createdAt)||a.id.localeCompare(b.id));
        return {...current,messages};
      });
    };
    const stop=subscribeLiveUpdates(sync,{feature:'installer'});
    const timer=setInterval(()=>sync({type:'refresh'}).catch(error=>setError(error.message)),30000);
    return()=>{cancelled=true;stop();clearInterval(timer);};
  },[activeView,selectedInbox?.provider,currentUser?.canViewInstallerChats,selectedThreadId,threadTab,quickFilter]);

  useEffect(() => {
    if (activeView !== "activity") return undefined;

    const intervalId = window.setInterval(() => {
      if (document.hidden || isEditingAny) return;
      loadActivity();
    }, 300_000);

    return () => window.clearInterval(intervalId);
  }, [activeView, isEditingAny, loadActivity]);

  useEffect(() => {
    if (activeView !== "analytics") return undefined;

    const intervalId = window.setInterval(() => {
      if (document.hidden || isEditingAny) return;
      loadAnalytics();
    }, 300_000);

    return () => window.clearInterval(intervalId);
  }, [activeView, isEditingAny, loadAnalytics]);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      if (document.hidden) return;
      loadPresence();
    }, 120_000);

    return () => window.clearInterval(intervalId);
  }, [loadPresence]);

  useEffect(() => {
    if (activeView !== "settings") return;
    loadContactMetadata();
    loadDuplicateGroups();
  }, [activeView, loadContactMetadata, loadDuplicateGroups]);

  useEffect(() => {
    if (!selectedInboxId) return;
    const found = inboxes.find((item) => item.id === selectedInboxId) || null;
    setSettingsDraftInbox(found);
    if(!requestedDispatchId && found?.provider==="asterisk")setThreadTab("calls");
    else if(found?.provider==="voipms")setThreadTab("chats");
    loadProviderForInbox(selectedInboxId);
  }, [inboxes, loadProviderForInbox, selectedInboxId, requestedDispatchId]);

  const handleSendMessage = useCallback(
    async (message) => {
      if (!selectedContact?.id) return false;

      try {
        const dispatchId = installerDispatchId(detail?.thread?.id || selectedThreadId);
        if (dispatchId) {
          const existing = installerReplyRequests.current[dispatchId];
          const requestId = existing?.body === message ? existing.requestId : crypto.randomUUID();
          installerReplyRequests.current[dispatchId] = {body:message,requestId};
          const result = await fetchJson("/api/dashboard/communications/installer-chats",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({operation:"reply",id:dispatchId,requestId,body:message,mentions:[],messageOnly:true})});
          delete installerReplyRequests.current[dispatchId];
          setDetail(current=>{
            if(current?.thread?.id!==installerThreadId(dispatchId))return current;
            if(result.dispatch)return normalizeThreadDetailPayload(installerConversationDetail(result.dispatch));
            const reply=result.reply;if(!reply)return current;
            const message={id:reply.id,body:reply.body,createdAt:reply.createdAt,direction:"outbound",authorName:currentUser?.name,authorUserId:reply.author,status:"sent",channel:"installer_job"};
            return {...current,messages:[...new Map([...(current.messages||[]),message].map(m=>[m.id,m])).values()].sort((a,b)=>new Date(a.createdAt)-new Date(b.createdAt)||a.id.localeCompare(b.id))};
          });
          return true;
        }
        const data = await fetchJson("/api/dashboard/communications/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            threadId: detail?.thread?.id || selectedThreadId || undefined,
            contactId: selectedContact.id,
            inboxId: selectedThread?.inboxId || selectedInboxId || undefined,
            body: message,
            attachments: [],
          }),
        });

        if (data?.detail) {
          setDetail(data.detail);
          setSelectedThreadId(String(data.detail?.thread?.id || selectedThreadId || ""));
        }
        await loadThreads({ silent: true });
        return true;
      } catch (sendError) {
        setError(String(sendError?.message || "Unable to send/log message."));
        return false;
      }
    },
    [currentUser?.name, detail?.thread?.id, loadThreads, selectedContact?.id, selectedInboxId, selectedThread?.inboxId, selectedThreadId],
  );

  const handleSendNewText = useCallback(async ({ name, phone, message }) => {
    if (!selectedInboxId || inboxMode === "calls") return false;
    try {
      const opened = await fetchJson("/api/dashboard/communications/threads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ inboxId: selectedInboxId, recipientName: name || phone, recipientPhone: phone }),
      });
      const thread = opened?.thread;
      if (!thread?.id || !thread?.contactId) throw new Error("Unable to open a conversation for this number.");
      const sent = await fetchJson("/api/dashboard/communications/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ threadId: thread.id, contactId: thread.contactId, inboxId: selectedInboxId, body: message, attachments: [] }),
      });
      setActiveView("threads"); setThreadTab("chats"); setSelectedThreadId(String(thread.id)); setMobileThreadPanel("detail");
      if (sent?.detail) setDetail(sent.detail);
      await loadThreads({ silent: true });
      if (!sent?.detail) await loadThreadDetail(String(thread.id), { silent: false });
      return true;
    } catch (sendError) {
      setError(String(sendError?.message || "Unable to send the text message."));
      return false;
    }
  }, [inboxMode, loadThreadDetail, loadThreads, selectedInboxId]);

  const handleToggleThreadStatus = useCallback(
    async (nextStatus) => {
      if (!selectedThreadId) return;
      try {
        const data = await fetchJson(`/api/dashboard/communications/threads/${selectedThreadId}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ status: nextStatus }),
        });
        setDetail((current) => normalizeThreadDetailPayload(data, current));
        await loadThreads({ silent: true });
      } catch (statusError) {
        setError(String(statusError?.message || "Unable to update thread status."));
      }
    },
    [loadThreads, selectedThreadId],
  );

  const handleAssignThread = useCallback(async (assignedToUserId) => {
    if (!selectedThreadId) return;
    try {
      const data = await fetchJson(`/api/dashboard/communications/threads/${selectedThreadId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assignedToUserId: assignedToUserId || null }) });
      setDetail((current) => normalizeThreadDetailPayload(data, current));
      await loadThreads({ silent: true });
    } catch (assignmentError) { setError(String(assignmentError?.message || "Unable to assign conversation.")); }
  }, [loadThreads, selectedThreadId]);

  const handleAssignThreadTeam = useCallback(async (assignedTeamKey) => {
    if (!selectedThreadId) return;
    try {
      const data = await fetchJson(`/api/dashboard/communications/threads/${selectedThreadId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assignedTeamKey: assignedTeamKey || null }) });
      setDetail((current) => normalizeThreadDetailPayload(data, current));
      await loadThreads({ silent: true });
    } catch (assignmentError) { setError(String(assignmentError?.message || "Unable to assign conversation team.")); }
  }, [loadThreads, selectedThreadId]);

  const handleUpdateThreadMembers = useCallback(async (members) => {
    if (!selectedThreadId) return;
    try {
      const data=await fetchJson(`/api/dashboard/communications/threads/${selectedThreadId}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({members})});
      setDetail((current)=>normalizeThreadDetailPayload(data,current));
    } catch (accessError) { setError(String(accessError?.message||"Unable to update conversation access.")); }
  },[selectedThreadId]);

  const handleOpenThreadFromContact = useCallback(
    async (contact) => {
      if (!contact?.id) return;

      try {
        let threadId = "";

        if (canWrite) {
          const data = await fetchJson("/api/dashboard/communications/threads", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              contactId: contact.id,
              inboxId: selectedInboxId || undefined,
            }),
          });
          threadId = String(data?.thread?.id || "");
        } else {
          const params = new URLSearchParams();
          if (selectedInboxId) params.set("inboxId", selectedInboxId);
          const detail = await fetchJson(`/api/dashboard/communications/contacts/${contact.id}?${params.toString()}`);
          threadId = String(detail?.thread?.id || "");
        }

        if (threadId) {
          setActiveView("threads");
          setMobileThreadPanel("detail");
          setSelectedThreadId(threadId);
          await loadThreads({ silent: true });
          await loadThreadDetail(threadId, { silent: false });
        } else {
          setError("No conversation thread exists for this contact yet.");
        }
      } catch (openError) {
        setError(String(openError?.message || "Unable to open thread."));
      }
    },
    [canWrite, loadThreadDetail, loadThreads, selectedInboxId],
  );

  const handleOpenRealtimeThread = useCallback(
    async (threadId) => {
      const normalizedThreadId = String(threadId || "").trim();
      if (!normalizedThreadId) return;
      setActiveView("threads");
      setMobileThreadPanel("detail");
      setSelectedThreadId(normalizedThreadId);
      await loadThreads({ silent: true });
      await loadThreadDetail(normalizedThreadId, { silent: false });
    },
    [loadThreadDetail, loadThreads],
  );

  const handleSaveContact = useCallback(
    async (draft) => {
      try {
        if (contactEditorInitial?.id) {
          const data = await fetchJson(`/api/dashboard/communications/contacts/${contactEditorInitial.id}`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify(draft),
          });

          if (detail?.contact?.id === data.contact?.id) {
            setDetail((current) => ({ ...current, contact: data.contact }));
          }
        } else {
          const data = await fetchJson("/api/dashboard/communications/contacts", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify(draft),
          });

          if (data?.contact?.id) {
            await handleOpenThreadFromContact(data.contact);
          }
        }

        await loadContacts();
        await loadThreads({ silent: true });
        return true;
      } catch (saveError) {
        setError(String(saveError?.message || "Unable to save contact."));
        return false;
      }
    },
    [contactEditorInitial?.id, detail?.contact?.id, handleOpenThreadFromContact, loadContacts, loadThreads],
  );

  const handleInlineSaveContact = useCallback(async (draft) => {
    if (!selectedContact?.id) return false;
    try {
      const data = await fetchJson(`/api/dashboard/communications/contacts/${selectedContact.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      setDetail((current) => current ? ({ ...current, contact: data.contact }) : current);
      await Promise.all([loadContacts(), loadThreads({ silent: true })]);
      return true;
    } catch (saveError) {
      setError(String(saveError?.message || "Unable to save contact."));
      return false;
    }
  }, [loadContacts, loadThreads, selectedContact?.id]);

  const handleApplyIdentitySuggestion = useCallback(async (suggestion) => {
    if (!selectedContact?.id || !suggestion?.field || !suggestion?.value) return false;
    try {
      const data = await fetchJson(`/api/dashboard/communications/contacts/${selectedContact.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [suggestion.field]: suggestion.value }),
      });
      setDetail((current) => current ? ({
        ...current,
        contact: data.contact,
        identitySuggestions: (current.identitySuggestions || []).filter((item) => item.id !== suggestion.id),
      }) : current);
      await Promise.all([loadContacts(), loadThreads({ silent: true })]);
      return true;
    } catch (saveError) {
      setError(String(saveError?.message || "Unable to update customer identity."));
      return false;
    }
  }, [loadContacts, loadThreads, selectedContact?.id]);

  const handleConvertContactToCustomer = useCallback(async (contact) => {
    if (!contact?.id) return false;
    try {
      const data = await fetchJson(`/api/dashboard/communications/contacts/${contact.id}/customer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (data.contact) setDetail((current) => current ? ({ ...current, contact: data.contact }) : current);
      return true;
    } catch (conversionError) {
      setError(String(conversionError?.message || "Unable to convert this caller to a customer."));
      return false;
    }
  }, []);

  const handleAddNote = useCallback(
    async (noteBody) => {
      if (!selectedContact?.id) return false;

      try {
        await fetchJson("/api/dashboard/communications/notes", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            contactId: selectedContact.id,
            threadId: selectedThreadId || undefined,
            body: noteBody,
            attachments: [],
          }),
        });

        if (selectedThreadId) {
          await loadThreadDetail(selectedThreadId, { silent: true });
        }
        await loadContacts();
        await loadActivity();
        return true;
      } catch (noteError) {
        setError(String(noteError?.message || "Unable to add note."));
        return false;
      }
    },
    [loadActivity, loadContacts, loadThreadDetail, selectedContact?.id, selectedThreadId],
  );

  const handleSaveCallLog = useCallback(
    async (payload) => {
      try {
        const data = await fetchJson("/api/dashboard/communications/calls", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        });

        if (data?.thread?.id) {
          setSelectedThreadId(String(data.thread.id));
          setActiveView("threads");
          setDetail(data.detail || null);
          await loadThreads({ silent: true });
        }
        await loadActivity();
        return true;
      } catch (callError) {
        setError(String(callError?.message || "Unable to save call log."));
        return false;
      }
    },
    [loadActivity, loadThreads],
  );

  const handleRegenerateSummary = useCallback(
    async (call) => {
      if (!call?.id) return null;
      try {
        const data = await fetchJson(`/api/dashboard/communications/calls/${call.id}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ regenerateSummary: true }),
        });
        if (data?.call && transcriptCall?.id === data.call.id) {
          setTranscriptCall(data.call);
        }
        if (selectedThreadId) {
          await loadThreadDetail(selectedThreadId, { silent: true });
        }
        return data?.call || null;
      } catch (summaryError) {
        setError(String(summaryError?.message || "Unable to regenerate summary."));
        return null;
      }
    },
    [loadThreadDetail, selectedThreadId, transcriptCall?.id],
  );

  const handleSaveInboxSettings = useCallback(async (draftInbox) => {
    if (!draftInbox?.id) return false;
    setSettingsSaving(true);
    try {
      const data = await fetchJson("/api/dashboard/communications/inboxes", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          inboxId: draftInbox.id,
          name: draftInbox.name,
          emoji: draftInbox.emoji,
          phoneNumber: draftInbox.phoneNumber || "",
          provider: draftInbox.provider || "asterisk",
          assignedUserIds: draftInbox.assignedUserIds || [],
        }),
      });

      const nextInboxes = Array.isArray(data.inboxes) ? data.inboxes : [];
      setInboxes(nextInboxes);
      setSettingsDraftInbox(nextInboxes.find((item) => item.id === draftInbox.id) || nextInboxes[0] || null);
      return true;
    } catch (saveError) {
      setError(String(saveError?.message || "Unable to save inbox settings."));
      return false;
    } finally {
      setSettingsSaving(false);
    }
  }, []);

  const handleCreateInbox = useCallback(async (draft) => {
    setSettingsSaving(true);
    try {
      const data = await fetchJson("/api/dashboard/communications/inboxes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(draft) });
      const nextInboxes = Array.isArray(data.inboxes) ? data.inboxes : [];
      setInboxes(nextInboxes); setSelectedInboxId(data.inbox?.id || ""); setSettingsDraftInbox(data.inbox || null); return true;
    } catch (saveError) { setError(String(saveError?.message || "Unable to create inbox.")); return false; }
    finally { setSettingsSaving(false); }
  }, []);

  const handleDeleteInbox = useCallback(async (inboxId) => {
    setSettingsSaving(true);
    try {
      const data = await fetchJson("/api/dashboard/communications/inboxes", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ inboxId }) });
      const nextInboxes = Array.isArray(data.inboxes) ? data.inboxes : [];
      setInboxes(nextInboxes); setSelectedInboxId(nextInboxes[0]?.id || ""); setSettingsDraftInbox(nextInboxes[0] || null); return true;
    } catch (saveError) { setError(String(saveError?.message || "Unable to delete inbox.")); return false; }
    finally { setSettingsSaving(false); }
  }, []);

  const handleCreateContactAccount = useCallback(async (draftAccount) => {
    setSettingsActionLoading("account");
    try {
      const data = await fetchJson("/api/dashboard/communications/accounts", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(draftAccount),
      });
      setContactAccounts(Array.isArray(data.items) ? data.items : []);
      return true;
    } catch (saveError) {
      setError(String(saveError?.message || "Unable to create account."));
      return false;
    } finally {
      setSettingsActionLoading("");
    }
  }, []);

  const handleCreateCustomField = useCallback(async (draftField) => {
    setSettingsActionLoading("custom-field");
    try {
      const data = await fetchJson("/api/dashboard/communications/custom-fields", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(draftField),
      });
      setCustomFieldDefinitions(Array.isArray(data.items) ? data.items : []);
      return true;
    } catch (saveError) {
      setError(String(saveError?.message || "Unable to create custom field."));
      return false;
    } finally {
      setSettingsActionLoading("");
    }
  }, []);

  const handleToggleCustomField = useCallback(async (field, patch) => {
    if (!field?.id) return false;
    setSettingsActionLoading(`custom-field-${field.id}`);
    try {
      const data = await fetchJson(`/api/dashboard/communications/custom-fields/${field.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(patch),
      });
      setCustomFieldDefinitions((current) => current.map((item) => (
        item.id === data.field?.id ? data.field : item
      )));
      return true;
    } catch (saveError) {
      setError(String(saveError?.message || "Unable to update custom field."));
      return false;
    } finally {
      setSettingsActionLoading("");
    }
  }, []);

  const handleExportContacts = useCallback(() => {
    window.location.href = "/api/dashboard/communications/contacts/export";
  }, []);

  const handleImportContacts = useCallback(async (csvText) => {
    setSettingsActionLoading("import");
    try {
      const data = await fetchJson("/api/dashboard/communications/contacts/import", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ csvText }),
      });
      await Promise.all([
        loadContacts(),
        loadThreads({ silent: true }),
        loadContactMetadata(),
        loadDuplicateGroups(),
      ]);
      if (data.summary?.failed > 0) {
        setError(`Imported ${data.summary.created + data.summary.updated} contacts with ${data.summary.failed} row errors.`);
      }
      return data.summary || null;
    } catch (importError) {
      setError(String(importError?.message || "Unable to import contacts."));
      return null;
    } finally {
      setSettingsActionLoading("");
    }
  }, [loadContactMetadata, loadContacts, loadDuplicateGroups, loadThreads]);

  const handleMergeDuplicateGroup = useCallback(async (group) => {
    if (!group?.primaryContactId) return false;
    const sourceContactIds = (group.contacts || [])
      .map((item) => item.id)
      .filter((contactId) => contactId && contactId !== group.primaryContactId);
    if (sourceContactIds.length === 0) return false;

    setSettingsActionLoading(`merge-${group.id}`);
    try {
      const data = await fetchJson("/api/dashboard/communications/contacts/merge", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          targetContactId: group.primaryContactId,
          sourceContactIds,
        }),
      });

      if (selectedContact?.id && sourceContactIds.includes(selectedContact.id)) {
        setDetail((current) => ({
          ...current,
          contact: data.contact || current?.contact || null,
        }));
      }

      await Promise.all([
        loadContacts(),
        loadThreads({ silent: true }),
        loadDuplicateGroups(),
      ]);
      return true;
    } catch (mergeError) {
      setError(String(mergeError?.message || "Unable to merge duplicate contacts."));
      return false;
    } finally {
      setSettingsActionLoading("");
    }
  }, [loadContacts, loadDuplicateGroups, loadThreads, selectedContact?.id]);

  const openDialer = useCallback((contact, thread = null) => {
    setDialerContact(contact || selectedContact || null);
    setDialerThread(thread || null);
    setDialerOpen(true);
  }, [selectedContact]);

  const openCallLogModal = useCallback((contact, thread) => {
    setCallLogContact(contact || selectedContact || null);
    setCallLogThread(thread || selectedThread || null);
    setCallLogModalOpen(true);
    setDialerOpen(false);
    setDialerThread(null);
  }, [selectedContact, selectedThread]);

  const handleSoftphoneCallEvent = useCallback(
    async (event) => {
      if (!event || event.type === "state") return;

      if (event.type === "open_thread") {
        const threadId = String(event.call?.thread?.id || "");
        if (threadId) {
          setActiveView("threads");
          setSelectedThreadId(threadId);
          await loadThreads({ silent: true });
          await loadThreadDetail(threadId, { silent: false });
          if (event.call?.isNewContact && event.call?.contact) {
            setContactEditorInitial(event.call.contact);
            setContactEditorOpen(true);
          }
          return;
        }

        if (event.call?.contact?.id) {
          await handleOpenThreadFromContact(event.call.contact);
          if (event.call?.isNewContact) {
            setContactEditorInitial(event.call.contact);
            setContactEditorOpen(true);
          }
        }
        return;
      }

      const nextThreadId = String(event.call?.thread?.id || event.result?.thread?.id || "");
      if (nextThreadId) {
        setSelectedThreadId(nextThreadId);
      }

      if (event.type === "originated" && nextThreadId) {
        setActiveView("threads");
      }

      await loadThreads({ silent: true });

      const detailThreadId = nextThreadId || selectedThreadId;
      if (activeView === "threads" && detailThreadId) {
        await loadThreadDetail(detailThreadId, { silent: true });
      }
    },
    [activeView, handleOpenThreadFromContact, loadThreadDetail, loadThreads, selectedThreadId],
  );

  const {
    softphone,
    realtimeSnapshot,
    lastRealtimeEvent,
    setSoftphoneEventHandler,
  } = useDashboardSoftphone();

  useEffect(() => {
    setActiveCallSnapshots(normalizeRealtimeSnapshots(realtimeSnapshot));
  }, [realtimeSnapshot]);

  useEffect(() => {
    if (!lastRealtimeEvent?.eventType) return;
    if (![
      "call.created",
      "call.ringing",
      "call.accepted",
      "call.connecting",
      "call.active",
      "call.ended",
      "call.missed",
      "call.failed",
      "call.processing.completed",
    ].includes(lastRealtimeEvent.eventType)) {
      return;
    }
    loadThreads({ silent: true }).catch(() => {});
    const eventThreadId = String(lastRealtimeEvent.data?.threadId || lastRealtimeEvent.data?.thread?.id || "");
    const detailThreadId = eventThreadId || selectedThreadId;
    if (activeView === "threads" && detailThreadId) {
      loadThreadDetail(detailThreadId, { silent: true }).catch(() => {});
    }
  }, [activeView, lastRealtimeEvent, loadThreadDetail, loadThreads, selectedThreadId]);

  useEffect(() => (
    setSoftphoneEventHandler(handleSoftphoneCallEvent)
  ), [handleSoftphoneCallEvent, setSoftphoneEventHandler]);

  const handleOriginateProviderCall = useCallback(async (contact, thread) => {
    if (!canWrite || !contact?.id) return false;

    try {
      const data = await softphone.originateDashboardCall({
        contact,
        thread,
        inboxId: thread?.inboxId || selectedInboxId || "",
      });

      if (data?.thread?.id) {
        const nextThreadId = String(data.thread.id);
        setSelectedThreadId(nextThreadId);
        setActiveView("threads");
        await loadThreadDetail(nextThreadId, { silent: false });
        await loadThreads({ silent: true });
      }

      return true;
    } catch (callError) {
      setError(String(callError?.message || "Unable to start provider call."));
      return false;
    }
  }, [canWrite, loadThreadDetail, loadThreads, selectedInboxId, softphone]);

  const handleOpenTranscript = useCallback((call) => {
    setTranscriptCall(call || null);
    setTranscriptModalOpen(Boolean(call));
  }, []);

  const handleSaveTranscript = useCallback(async (call, transcriptText, transcriptSegments = null) => {
    if (!call?.id) return false;
    setTranscriptSaving(true);
    try {
      const data = await fetchJson(`/api/dashboard/communications/calls/${call.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          transcriptText,
          ...(Array.isArray(transcriptSegments) ? { transcriptSegments } : {}),
        }),
      });

      if (data?.call) {
        setTranscriptCall(data.call);
      }
      if (selectedThreadId) {
        await loadThreadDetail(selectedThreadId, { silent: true });
      }
      return true;
    } catch (saveError) {
      setError(String(saveError?.message || "Unable to save transcript."));
      return false;
    } finally {
      setTranscriptSaving(false);
    }
  }, [loadThreadDetail, selectedThreadId]);

  if (loading) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-600">
        Loading communications center…
      </section>
    );
  }

  return (
    <section className="space-y-3 pb-20 xl:h-[calc(100dvh-7.75rem)] xl:min-h-0 xl:overflow-hidden xl:pb-0">
      {error ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          <span>{error}</span>
          <button type="button" onClick={() => setError("")} className="shrink-0 rounded px-2 py-1 font-semibold hover:bg-rose-100" aria-label="Dismiss error">Dismiss</button>
        </div>
      ) : null}

      <ActiveCallTabs
        snapshots={activeCallSnapshots}
        onOpenThread={handleOpenRealtimeThread}
      />

      {activeView === "threads" ? (
        <div className={`grid min-h-0 gap-3 xl:h-full ${threadTab === "calls" && !callDetailOpen ? "xl:grid-cols-[240px_minmax(0,1fr)]" : detail?.thread?.source === "installer_job" ? "xl:grid-cols-[240px_320px_minmax(0,1fr)]" : "xl:grid-cols-[240px_320px_minmax(0,1fr)] 2xl:grid-cols-[240px_340px_minmax(0,1fr)_340px]"}`}>
          <CommunicationsSidebar
            currentUser={currentUser}
            teamMembers={teamMembers}
            communicationTeams={communicationTeams}
            presenceItems={presenceItems}
            inboxes={inboxes}
            activeView={activeView}
            selectedInboxId={selectedInboxId}
            onSelectView={setActiveView}
            onSelectInbox={handleSelectInbox}
            className="hidden xl:flex"
          />

          <div className={`${mobileThreadPanel === "list" ? "block" : "hidden xl:block"} min-h-0`}>
            <label className="mb-2 block rounded-xl border border-slate-200 bg-white px-3 py-2 xl:hidden">
              <span className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500">Company phone line</span>
              <SiteSelect value={selectedInboxId} onChange={(event) => handleSelectInbox(event.target.value)} className="mt-1 w-full bg-white text-sm font-semibold text-slate-900 outline-none">
                {inboxes.map((inbox) => <option key={inbox.id} value={inbox.id}>{inbox.name}</option>)}
              </SiteSelect>
            </label>
            <ConversationList
              threads={threads}
              activeThreadId={selectedThreadId}
              loading={threadsLoading}
              stale={threadsStale}
              tab={threadTab}
              quickFilter={quickFilter}
              onSelectThread={(thread) => {
                setSelectedThreadId(thread.id);
                if (threadTab === "calls") setCallDetailOpen(true);
                setMobileThreadPanel("detail");
              }}
              onTabChange={(nextTab) => {
                setThreadTab(nextTab);
                setCallDetailOpen(false);
                setMobileThreadPanel("list");
              }}
              onQuickFilterChange={setQuickFilter}
              direction={callDirection}
              onDirectionChange={setCallDirection}
              handledByTeam={handledByTeam}
              onHandledByTeamChange={setHandledByTeam}
              communicationTeams={communicationTeams}
              teamMembers={teamMembers}
              dateRange={threadDateRange}
              onDateRangeChange={setThreadDateRange}
              inboxMode={currentUser?.canViewInstallerChats && inboxMode === "calls" ? "both" : inboxMode}
              onNewText={canWrite && inboxMode !== "calls" ? () => setNewTextOpen(true) : null}
              onOpenAdvancedFilters={() => {
                // Advanced filtering is intentionally deferred for MVP.
              }}
            />
          </div>

          <div className={`min-h-0 min-w-0 space-y-2 xl:h-full ${aiPanelOpen ? "2xl:col-span-2" : ""} ${mobileThreadPanel === "detail" ? "block" : "hidden xl:block"} ${threadTab === "calls" && !callDetailOpen ? "xl:hidden" : ""}`}>
            <div className="flex items-center justify-between gap-2 xl:hidden">
              <button type="button" onClick={() => { setMobileThreadPanel("list"); setMobileProfileOpen(false); }} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm">
                ← Conversations
              </button>
              <button type="button" onClick={() => setMobileProfileOpen(true)} disabled={!selectedContact || detail?.thread?.source === "installer_job"} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm disabled:opacity-40">
                Customer details
              </button>
            </div>
            <ConversationThread
              onAiPanelChange={setAiPanelOpen}
              detail={detail}
              canWrite={detail?.thread?.source === "installer_job" ? Boolean(detail?.canWrite && currentUser?.canMessageInstallers) : canWrite}
              provider={provider}
              inboxMode={detail?.thread?.source === "installer_job" ? "chats" : inboxMode}
              teamMembers={teamMembers}
              loading={detailLoading}
              stale={detailStale}
              onSendMessage={handleSendMessage}
              onToggleThreadStatus={handleToggleThreadStatus}
              onAssignThread={handleAssignThread}
              onAssignThreadTeam={handleAssignThreadTeam}
              onUpdateThreadMembers={handleUpdateThreadMembers}
              onOpenContact={() => setMobileProfileOpen(true)}
              onCall={(contact) => openDialer(contact, selectedThread)}
              onMessage={() => {
                setMobileProfileOpen(false);
                window.requestAnimationFrame(() => {
                  document.getElementById("communications-message-composer")?.focus();
                });
              }}
              onLogCall={openCallLogModal}
              onRegenerateSummary={handleRegenerateSummary}
              onViewTranscript={handleOpenTranscript}
              onEditingChange={setComposerEditing}
              onCallChanged={() => selectedThreadId ? loadThreadDetail(selectedThreadId, { silent: true }) : null}
              onApplyIdentitySuggestion={handleApplyIdentitySuggestion}
              onBackToCalls={threadTab === "calls" && callDetailOpen ? () => { setCallDetailOpen(false); setMobileThreadPanel("list"); } : null}
            />
          </div>

          <div className={`hidden min-h-0 min-w-0 ${detail?.thread?.source === "installer_job" || aiPanelOpen ? "2xl:hidden" : "2xl:block"} ${threadTab === "calls" && !callDetailOpen ? "2xl:hidden" : ""}`}>
            <ContactProfilePanel
              contact={selectedContact}
              notes={detail?.notes || []}
              timeline={detail?.contactTimeline || []}
              teamMembers={teamMembers}
              accounts={contactAccounts}
              customFieldDefinitions={customFieldDefinitions}
              canWrite={canWrite}
              onAddNote={handleAddNote}
              onSaveContact={handleInlineSaveContact}
              onConvertCustomer={handleConvertContactToCustomer}
              onCall={(contact) => openDialer(contact, selectedThread)}
              onMessage={() => setActiveView("threads")}
              onOpenEditor={(contact) => {
                setContactEditorInitial(contact);
                setContactEditorOpen(true);
              }}
              onEditingChange={setNoteEditing}
            />
          </div>

          {mobileProfileOpen ? (
            <div className="fixed inset-0 z-50 flex items-end bg-slate-950/45 p-0 backdrop-blur-[2px] 2xl:hidden" role="dialog" aria-modal="true" aria-label="Customer details" onMouseDown={(event) => { if (event.target === event.currentTarget) setMobileProfileOpen(false); }}>
              <div className="max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl bg-white p-3 shadow-2xl sm:mx-auto sm:mb-4 sm:max-w-xl sm:rounded-3xl">
                <div className="sticky top-0 z-10 mb-2 flex items-center justify-between border-b border-slate-100 bg-white px-1 py-2">
                  <p className="text-sm font-semibold text-slate-900">Customer details</p>
                  <button type="button" onClick={() => setMobileProfileOpen(false)} className="rounded-lg bg-slate-100 px-3 py-1.5 text-sm font-semibold text-slate-700">Close</button>
                </div>
                <ContactProfilePanel
                  contact={selectedContact}
                  notes={detail?.notes || []}
                  timeline={detail?.contactTimeline || []}
                  teamMembers={teamMembers}
                  accounts={contactAccounts}
                  customFieldDefinitions={customFieldDefinitions}
                  canWrite={canWrite}
                  onAddNote={handleAddNote}
                  onSaveContact={handleInlineSaveContact}
                  onConvertCustomer={handleConvertContactToCustomer}
                  onCall={(contact) => {
                    setMobileProfileOpen(false);
                    openDialer(contact, selectedThread);
                  }}
                  onMessage={() => {
                    setMobileProfileOpen(false);
                    window.requestAnimationFrame(() => document.getElementById("communications-message-composer")?.focus());
                  }}
                  onOpenEditor={(contact) => {
                    setMobileProfileOpen(false);
                    setContactEditorInitial(contact);
                    setContactEditorOpen(true);
                  }}
                  onEditingChange={setNoteEditing}
                />
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {activeView === "contacts" ? (
        <div className="grid min-h-0 gap-3 xl:h-full xl:grid-cols-[240px_minmax(0,1fr)]">
          <CommunicationsSidebar
            currentUser={currentUser}
            teamMembers={teamMembers}
            communicationTeams={communicationTeams}
            presenceItems={presenceItems}
            inboxes={inboxes}
            activeView={activeView}
            selectedInboxId={selectedInboxId}
            onSelectView={setActiveView}
            onSelectInbox={handleSelectInbox}
            className="hidden xl:flex"
          />
          <ContactsView
            contacts={contacts}
            loading={contactsLoading}
            canWrite={canWrite}
            search={contactsSearch}
            onSearchChange={setContactsSearch}
            onCreateContact={() => {
              setContactEditorInitial(null);
              setContactEditorOpen(true);
            }}
            onEditContact={(contact) => {
              setContactEditorInitial(contact);
              setContactEditorOpen(true);
            }}
            onOpenThread={handleOpenThreadFromContact}
            onCall={(contact) => openDialer(contact, null)}
            onMessage={handleOpenThreadFromContact}
            onExportContacts={handleExportContacts}
          />
        </div>
      ) : null}

      {activeView === "activity" ? (
        <div className="grid min-h-0 gap-3 xl:h-full xl:grid-cols-[240px_minmax(0,1fr)]">
          <CommunicationsSidebar
            currentUser={currentUser}
            teamMembers={teamMembers}
            communicationTeams={communicationTeams}
            presenceItems={presenceItems}
            inboxes={inboxes}
            activeView={activeView}
            selectedInboxId={selectedInboxId}
            onSelectView={setActiveView}
            onSelectInbox={handleSelectInbox}
            className="hidden xl:flex"
          />
          <ActivityView
            items={activityItems}
            loading={activityLoading}
            range={activityRange}
            filter={activityFilter}
            scope={activityScope}
            onChangeRange={setActivityRange}
            onChangeFilter={setActivityFilter}
            onChangeScope={setActivityScope}
            onOpenThread={(threadId) => {
              setActiveView("threads");
              setSelectedThreadId(threadId);
              setMobileThreadPanel("detail");
            }}
          />
        </div>
      ) : null}

      {activeView === "analytics" ? (
        <div className="grid min-h-0 gap-3 xl:h-full xl:grid-cols-[240px_minmax(0,1fr)]">
          <CommunicationsSidebar
            currentUser={currentUser}
            teamMembers={teamMembers}
            communicationTeams={communicationTeams}
            presenceItems={presenceItems}
            inboxes={inboxes}
            activeView={activeView}
            selectedInboxId={selectedInboxId}
            onSelectView={setActiveView}
            onSelectInbox={handleSelectInbox}
            className="hidden xl:flex"
          />
          <AnalyticsView snapshot={analyticsSnapshot} loading={analyticsLoading} inboxes={inboxes} teamMembers={teamMembers} onRefresh={loadAnalytics} onOpenThread={(threadId) => { setActiveView("threads"); setSelectedThreadId(threadId); setMobileThreadPanel("detail"); }} />
        </div>
      ) : null}

      {activeView === "settings" ? (
        <div className="grid min-h-0 gap-3 xl:h-full xl:grid-cols-[240px_minmax(0,1fr)]">
          <CommunicationsSidebar
            currentUser={currentUser}
            teamMembers={teamMembers}
            communicationTeams={communicationTeams}
            presenceItems={presenceItems}
            inboxes={inboxes}
            activeView={activeView}
            selectedInboxId={selectedInboxId}
            onSelectView={setActiveView}
            onSelectInbox={handleSelectInbox}
            className="hidden xl:flex"
          />
          <CommunicationsSettingsView
            canManageInboxSettings={Boolean(permissions?.canManageInboxSettings)}
            canWrite={canWrite}
            provider={provider}
            inboxes={inboxes}
            teamMembers={teamMembers}
            accounts={contactAccounts}
            customFieldDefinitions={customFieldDefinitions}
            duplicateGroups={duplicateGroups}
            duplicateGroupsLoading={duplicateGroupsLoading}
            selectedInboxId={selectedInboxId}
            draftInbox={settingsDraftInbox}
            presenceItems={presenceItems}
            presenceLoading={presenceLoading}
            onSelectInbox={handleSelectInbox}
            onChangeDraft={setSettingsDraftInbox}
            onSaveInbox={handleSaveInboxSettings}
            onCreateInbox={handleCreateInbox}
            onDeleteInbox={handleDeleteInbox}
            saving={settingsSaving}
            settingsActionLoading={settingsActionLoading}
            onCreateAccount={handleCreateContactAccount}
            onCreateCustomField={handleCreateCustomField}
            onToggleCustomField={handleToggleCustomField}
            onImportContacts={handleImportContacts}
            onExportContacts={handleExportContacts}
            onMergeDuplicateGroup={handleMergeDuplicateGroup}
          />
        </div>
      ) : null}

      <CommunicationsMobileNav activeView={activeView} onSelect={handleSelectMobileView} />

      <NewTextComposerModal open={newTextOpen} inboxName={selectedInbox?.name || ""} onClose={() => setNewTextOpen(false)} onSend={handleSendNewText} />

      <ContactEditorModal
        open={contactEditorOpen}
        initialContact={contactEditorInitial}
        canWrite={canWrite}
        teamMembers={teamMembers}
        accounts={contactAccounts}
        customFieldDefinitions={customFieldDefinitions}
        onClose={() => setContactEditorOpen(false)}
        onSave={handleSaveContact}
      />

      <DialerModal
        open={dialerOpen}
        contact={dialerContact || selectedContact}
        thread={dialerThread || selectedThread || null}
        provider={provider}
        canWrite={canWrite}
        originLoading={softphone.isOriginationPending}
        softphoneReady={softphone.isReadyToOriginate}
        softphoneStatusLabel={softphone.statusLabel}
        callerIdLabel={
          dialerThread?.inbox?.phoneNumberE164
          || selectedThread?.inbox?.phoneNumberE164
          || inboxes.find((item) => item.id === selectedInboxId)?.phoneNumberE164
          || provider?.defaultPhoneNumber
          || ""
        }
        onOriginateCall={handleOriginateProviderCall}
        onClose={() => setDialerOpen(false)}
        onLogCall={(contact) => openCallLogModal(contact, dialerThread || selectedThread)}
      />

      <TranscriptModal
        key={transcriptCall?.id || "closed-transcript"}
        open={transcriptModalOpen}
        call={transcriptCall}
        canWrite={canWrite}
        saving={transcriptSaving}
        onClose={() => setTranscriptModalOpen(false)}
        onSave={handleSaveTranscript}
        onRegenerate={handleRegenerateSummary}
      />

      <CallLogModal
        open={callLogModalOpen}
        canWrite={canWrite}
        contact={callLogContact || selectedContact}
        thread={callLogThread || selectedThread}
        inboxId={selectedInboxId}
        onClose={() => setCallLogModalOpen(false)}
        onSave={handleSaveCallLog}
      />
    </section>
  );
}
