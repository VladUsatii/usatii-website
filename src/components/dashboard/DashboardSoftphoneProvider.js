"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { LoaderCircle, Phone, PhoneIncoming, PhoneOff } from "lucide-react";
import { BrowserSoftphone } from "@/components/dashboard/communications/BrowserSoftphone";
import { useBrowserSoftphone } from "@/components/dashboard/communications/useBrowserSoftphone";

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

const emptySoftphone = {
  visible: false,
  phase: "idle",
  statusLabel: "Offline",
  extension: "",
  isConfigured: false,
  isConnected: false,
  isRegistered: false,
  isReadyToOriginate: false,
  canOriginateFromServer: false,
  isOriginationPending: false,
  incomingCall: null,
  outboundCall: null,
  ringingCall: null,
  activeCall: null,
  currentCall: null,
  currentCallLabel: "No active call",
  currentCallPhone: "",
  callDurationSeconds: 0,
  isMuted: false,
  isHeld: false,
  errorMessage: "",
  remoteAudioRef: { current: null },
  answerCall: async () => false,
  prepareInboundBridgeAnswer: () => {},
  rejectCall: async () => false,
  hangupCall: async () => false,
  toggleMute: () => {},
  toggleHold: async () => false,
  openCallContext: () => {},
  originateDashboardCall: async () => {
    throw new Error("Browser softphone is not available yet.");
  },
};

function urlBase64ToUint8Array(value) {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = `${value}${padding}`.replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  return Uint8Array.from([...raw].map((char) => char.charCodeAt(0)));
}

const DashboardSoftphoneContext = createContext({
  softphone: emptySoftphone,
  realtimeSnapshot: null,
  realtimeError: "",
  lastRealtimeEvent: null,
  refreshRealtimeSnapshot: async () => {},
  setSoftphoneEventHandler: () => () => {},
});

const WEB_RING_STATUSES = new Set(["pending", "push_sent", "ringing", "displayed"]);
const WEB_RING_SURFACES = new Set(["web_active", "browser_softphone", "web"]);

function hasAnswerableWebAudioRoute(ringAttempt) {
  const metadata = ringAttempt?.metadataJson && typeof ringAttempt.metadataJson === "object" ? ringAttempt.metadataJson : {};
  const audioRoute = String(metadata.audioRoute || metadata.audio_route || "").trim().toLowerCase();
  return ["browser_sip", "native_webrtc", "native_sip", "callback"].includes(audioRoute)
    || metadata.nativeInboundAudio === true
    || metadata.native_inbound_audio === true
    || Boolean(String(metadata.callbackNumber || metadata.callback_number || "").trim());
}

function findDashboardIncomingCall(snapshot, currentUser) {
  const userId = String(currentUser?.id || "").trim();
  if (!userId) return null;

  for (const item of snapshot?.activeCalls || []) {
    const callSession = item?.callSession || null;
    if (!callSession || String(callSession.status || "") !== "ringing") continue;

    const ringAttempt = (item?.ringAttempts || []).find((attempt) => (
      String(attempt?.userId || "") === userId
      && WEB_RING_STATUSES.has(String(attempt?.status || ""))
      && WEB_RING_SURFACES.has(String(attempt?.surface || ""))
    ));
    if (!ringAttempt) continue;

    return {
      callSession,
      ringAttempt,
      surface: String(ringAttempt.surface || "web_active"),
      label: callSession.callerDisplayName || callSession.fromNumber || "Unknown caller",
      phone: callSession.fromNumber || "",
      department: callSession.departmentKey || callSession.phoneNumberId || "USATII",
      canAnswer: hasAnswerableWebAudioRoute(ringAttempt),
    };
  }

  return null;
}

export function useDashboardSoftphone() {
  return useContext(DashboardSoftphoneContext);
}

export function DashboardSoftphoneProvider({ children, browserSoftphoneEnabled = false, showBrowserSoftphone = false, onOpenCommunications = null }) {
  const eventHandlerRef = useRef(null);
  const [provider, setProvider] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);
  const [permissions, setPermissions] = useState(null);
  const [webPush, setWebPush] = useState(null);
  const [realtimeSnapshot, setRealtimeSnapshot] = useState(null);
  const [realtimeError, setRealtimeError] = useState("");
  const [lastRealtimeEvent, setLastRealtimeEvent] = useState(null);
  const [dashboardCallControl, setDashboardCallControl] = useState({ pending: false, error: "" });

  useEffect(() => {
    if (!browserSoftphoneEnabled) return undefined;
    let cancelled = false;
    fetchJson("/api/dashboard/communications/bootstrap?mode=softphone")
      .then((data) => {
        if (cancelled) return;
        setProvider(data?.provider || null);
        setCurrentUser(data?.currentUser || null);
        setPermissions(data?.permissions || null);
        setWebPush(data?.webPush || null);
      })
      .catch(() => {
        if (cancelled) return;
        setProvider(null);
        setCurrentUser(null);
        setPermissions(null);
        setWebPush(null);
      });
    return () => {
      cancelled = true;
    };
  }, [browserSoftphoneEnabled]);

  useEffect(() => {
    if (!browserSoftphoneEnabled || !permissions?.canRead || !webPush?.enabled || !webPush?.publicKey) return undefined;
    if (typeof window === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      return undefined;
    }

    let cancelled = false;
    const register = async () => {
      let permission = Notification.permission;
      if (permission === "default") {
        permission = await Notification.requestPermission();
      }
      if (cancelled || permission !== "granted") return;

      const registration = await navigator.serviceWorker.register("/usatii-communications-sw.js");
      const existing = await registration.pushManager.getSubscription();
      const subscription = existing || await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(webPush.publicKey),
      });
      const payload = subscription.toJSON();
      await fetchJson("/api/dashboard/communications/web-push/subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          endpoint: payload.endpoint,
          keys: payload.keys,
          userAgent: navigator.userAgent || "",
          extensionId: provider?.softphone?.extension ? `ext_${provider.softphone.extension}` : "",
          extensionNumber: provider?.softphone?.extension || "",
        }),
      });
    };

    register().catch(() => {
      // Web Push is opportunistic; active-session SSE and SIP registration keep working.
    });
    return () => {
      cancelled = true;
    };
  }, [browserSoftphoneEnabled, permissions?.canRead, provider?.softphone?.extension, webPush?.enabled, webPush?.publicKey]);

  const refreshRealtimeSnapshot = useCallback(async () => {
    if (!permissions?.canRead) return null;
    const data = await fetchJson("/api/dashboard/communications/realtime?once=true");
    const snapshot = data?.snapshot || null;
    setRealtimeSnapshot(snapshot);
    setRealtimeError("");
    return snapshot;
  }, [permissions?.canRead]);

  useEffect(() => {
    if (!browserSoftphoneEnabled || !permissions?.canRead) return undefined;
    let closed = false;
    let inFlight = false;
    const refresh = async () => {
      if (closed || inFlight || document.hidden) return;
      inFlight = true;
      try {
        await refreshRealtimeSnapshot();
      } catch (error) {
        if (!closed) setRealtimeError(String(error?.message || "Realtime snapshot failed."));
      } finally {
        inFlight = false;
      }
    };
    void refresh();
    const intervalId = window.setInterval(refresh, 60_000);
    const onVisibilityChange = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      closed = true;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [browserSoftphoneEnabled, permissions?.canRead, refreshRealtimeSnapshot]);

  const handleSoftphoneEvent = useCallback(async (event) => {
    if (eventHandlerRef.current) {
      await eventHandlerRef.current(event);
      return;
    }
    if (event?.type === "open_thread") {
      onOpenCommunications?.();
    }
  }, [onOpenCommunications]);

  const softphone = useBrowserSoftphone({
    enabled: browserSoftphoneEnabled,
    provider,
    currentUser,
    selectedInboxId: "",
    onCallEvent: handleSoftphoneEvent,
  });

  const dashboardIncomingCall = useMemo(
    () => (softphone?.ringingCall ? null : findDashboardIncomingCall(realtimeSnapshot, currentUser)),
    [currentUser, realtimeSnapshot, softphone?.ringingCall],
  );

  const controlDashboardCall = useCallback(async (action) => {
    if (!dashboardIncomingCall?.callSession?.id || !dashboardIncomingCall?.ringAttempt?.id) return;
    setDashboardCallControl({ pending: true, error: "" });
    if (action === "accept") {
      softphone.prepareInboundBridgeAnswer?.(true);
    }
    try {
      await fetchJson(`/api/dashboard/communications/calls/${encodeURIComponent(dashboardIncomingCall.callSession.id)}/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ringAttemptId: dashboardIncomingCall.ringAttempt.id,
          surface: dashboardIncomingCall.surface,
          callVersion: dashboardIncomingCall.callSession.version || 0,
        }),
      });
      await refreshRealtimeSnapshot();
      if (action === "accept") {
        onOpenCommunications?.();
      }
      setDashboardCallControl({ pending: false, error: "" });
    } catch (error) {
      if (action === "accept") {
        softphone.prepareInboundBridgeAnswer?.(false);
      }
      setDashboardCallControl({
        pending: false,
        error: String(error?.message || `Unable to ${action} call.`),
      });
    }
  }, [dashboardIncomingCall, onOpenCommunications, refreshRealtimeSnapshot, softphone]);

  const setSoftphoneEventHandler = useCallback((handler) => {
    eventHandlerRef.current = typeof handler === "function" ? handler : null;
    return () => {
      if (eventHandlerRef.current === handler) {
        eventHandlerRef.current = null;
      }
    };
  }, []);

  const contextValue = useMemo(() => ({
    softphone: softphone || emptySoftphone,
    realtimeSnapshot,
    realtimeError,
    lastRealtimeEvent,
    refreshRealtimeSnapshot,
    setSoftphoneEventHandler,
  }), [lastRealtimeEvent, realtimeError, realtimeSnapshot, refreshRealtimeSnapshot, setSoftphoneEventHandler, softphone]);

  return (
    <DashboardSoftphoneContext.Provider value={contextValue}>
      {children}
      {dashboardIncomingCall ? (
        <div className="fixed bottom-40 right-4 z-50 w-[min(92vw,24rem)] rounded-2xl border border-[#D1B064]/50 bg-white p-4 shadow-[0_20px_60px_rgba(15,23,42,0.18)]">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="inline-flex items-center gap-1 rounded-full border border-[#D1B064]/40 bg-[#D1B064]/12 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-800">
                <PhoneIncoming className="h-3 w-3" />
                Incoming call
              </p>
              <p className="text-base font-semibold text-slate-900">{dashboardIncomingCall.label}</p>
              <p className="text-sm text-slate-500">{dashboardIncomingCall.phone || "Unknown number"}</p>
              <p className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-400">{dashboardIncomingCall.department}</p>
            </div>
          </div>

          {dashboardCallControl.error ? (
            <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {dashboardCallControl.error}
            </p>
          ) : null}

          <div className="mt-4 flex flex-wrap gap-2">
            {dashboardIncomingCall.canAnswer ? (
              <button
                type="button"
                onClick={() => controlDashboardCall("accept")}
                disabled={dashboardCallControl.pending}
                className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#D1B064] px-3 py-2 text-sm font-semibold text-slate-950 hover:bg-[#c6a452] disabled:cursor-not-allowed disabled:opacity-70"
              >
                {dashboardCallControl.pending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Phone className="h-4 w-4" />}
                Answer
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => controlDashboardCall("decline")}
              disabled={dashboardCallControl.pending}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 hover:border-slate-300 disabled:cursor-not-allowed disabled:opacity-70"
            >
              <PhoneOff className="h-4 w-4" />
              Decline
            </button>
            <button
              type="button"
              onClick={() => onOpenCommunications?.()}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 hover:border-slate-300"
            >
              Open
            </button>
          </div>
        </div>
      ) : null}
      {browserSoftphoneEnabled && showBrowserSoftphone ? <BrowserSoftphone softphone={softphone} /> : null}
    </DashboardSoftphoneContext.Provider>
  );
}
