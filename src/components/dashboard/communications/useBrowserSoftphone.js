"use client";

import { useEffect, useRef, useState } from "react";
import { Web } from "sip.js";

import { useEffectEvent } from "../useEffectEvent";

const OUTBOUND_CALL_TIMEOUT_MS = 45_000;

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

function normalizePhoneToken(value) {
  const text = String(value || "").trim();
  if (!text) return "";

  return text
    .replace(/^sips?:/i, "")
    .replace(/^tel:/i, "")
    .split(/[;>@]/)[0]
    .trim();
}

function normalizeDigits(value) {
  return String(value || "").replace(/[^\d+]/g, "").trim();
}

function sessionRemoteIdentity(session) {
  const remoteIdentity = session?.remoteIdentity || null;
  const uriUser = normalizePhoneToken(remoteIdentity?.uri?.user || "");
  const uriText = normalizePhoneToken(remoteIdentity?.uri?.toString?.() || "");
  const displayName = String(remoteIdentity?.displayName || "").trim();
  const fallbackNumber = normalizeDigits(displayName);

  return {
    displayName,
    number: uriUser || uriText || fallbackNumber || "",
  };
}

function buildPhoneLabel(call = null) {
  return String(
    call?.fromNumber || call?.toNumber || call?.contact?.phoneE164 || call?.contact?.phone || call?.toExtension || "",
  ).trim();
}

function buildCallLabel(call = null) {
  return String(
    call?.contact?.name || call?.contactName || call?.displayName || buildPhoneLabel(call) || "Unknown caller",
  ).trim();
}

function formatSoftphoneError(error, fallbackMessage) {
  if (!error) return fallbackMessage;
  const message = String(error?.message || error || "").trim();
  if (!message) return fallbackMessage;
  if (/permission|denied|notallowed/i.test(message)) {
    return "Microphone access is blocked for the browser softphone.";
  }
  if (/401|403|unauthorized|forbidden/i.test(message)) {
    return "SIP registration failed. Check this staff member's extension credentials.";
  }
  if (/no staff extension/i.test(message)) {
    return "No staff extension is assigned to this dashboard user.";
  }
  if (/bridge is unreachable|failed to fetch|networkerror|network request failed/i.test(message)) {
    return "PBX bridge is unreachable.";
  }
  if (/no sip trunk configured/i.test(message)) {
    return "No SIP trunk is configured for outbound calls.";
  }
  if (/rejected the call originate request|rejected by asterisk/i.test(message)) {
    return "Asterisk rejected the call request.";
  }
  if (/websocket|disconnect|transport/i.test(message)) {
    return "WebRTC disconnected from the PBX.";
  }
  if (/pbx bridge/i.test(message)) {
    return message;
  }
  return message;
}

function summarizeSipResponse(response) {
  return {
    statusCode: response?.message?.statusCode ?? null,
    reasonPhrase: response?.message?.reasonPhrase || "",
  };
}

export function useBrowserSoftphone({
  enabled = true,
  provider = null,
  currentUser = null,
  selectedInboxId = "",
  onCallEvent = null,
} = {}) {
  const managerRef = useRef(null);
  const currentSessionRef = useRef(null);
  const currentCallRef = useRef(null);
  const pendingOutboundRef = useRef(null);
  const pendingInboundBridgeAnswerRef = useRef(0);
  const outboundTimeoutRef = useRef(null);
  const remoteAudioRef = useRef(null);
  const mountedRef = useRef(true);

  const [phase, setPhase] = useState("idle");
  const [isConnected, setIsConnected] = useState(false);
  const [isRegistered, setIsRegistered] = useState(false);
  const [incomingCall, setIncomingCall] = useState(null);
  const [outboundCall, setOutboundCall] = useState(null);
  const [activeCall, setActiveCall] = useState(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isHeld, setIsHeld] = useState(false);
  const [callStartedAt, setCallStartedAt] = useState("");
  const [callDurationSeconds, setCallDurationSeconds] = useState(0);
  const [connectionError, setConnectionError] = useState("");
  const [microphoneError, setMicrophoneError] = useState("");
  const [callError, setCallError] = useState("");
  const [isOriginationPending, setIsOriginationPending] = useState(false);

  const softphoneConfig = provider?.softphone || {};
  const extension = String(softphoneConfig?.extension || "").trim();
  const sipDomain = String(softphoneConfig?.sipDomain || "").trim();
  const websocketUrl = String(softphoneConfig?.websocketUrl || "").trim();
  const authorizationUsername = String(softphoneConfig?.authorizationUsername || extension).trim();
  const sipPassword = String(softphoneConfig?.sipPassword || "").trim();
  const displayName = String(softphoneConfig?.displayName || currentUser?.name || currentUser?.email || "").trim();
  const configurationError = String(softphoneConfig?.configurationError || "").trim();
  const supportsBrowserSoftphone = Boolean(enabled && provider?.supportsBrowserSoftphone);
  const canOriginateFromServer = Boolean(softphoneConfig?.canOriginateFromServer);
  const isConfigured = Boolean(
    supportsBrowserSoftphone && extension && sipDomain && websocketUrl && authorizationUsername && sipPassword && !configurationError,
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  function clearOutboundTimer() {
    if (outboundTimeoutRef.current) {
      window.clearTimeout(outboundTimeoutRef.current);
      outboundTimeoutRef.current = null;
    }
  }

  function resetCallState(nextPhase = "registered") {
    currentSessionRef.current = null;
    currentCallRef.current = null;
    pendingOutboundRef.current = null;
    clearOutboundTimer();
    setIncomingCall(null);
    setOutboundCall(null);
    setActiveCall(null);
    setIsMuted(false);
    setIsHeld(false);
    setIsOriginationPending(false);
    setCallStartedAt("");
    setCallDurationSeconds(0);
    setCallError("");
    setPhase(nextPhase);
  }

  const emitCallEvent = useEffectEvent((event) => {
    Promise.resolve(onCallEvent?.(event)).catch(() => {
      // Parent listeners are best-effort so softphone state keeps running.
    });
  });

  const validateMicrophone = useEffectEvent(async ({ silent = false } = {}) => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      if (mountedRef.current) {
        setMicrophoneError("");
      }
    } catch (error) {
      if (!mountedRef.current) return;
      const message = formatSoftphoneError(error, "Microphone access is required for calls.");
      setMicrophoneError(message);
      if (!silent) {
        throw new Error(message);
      }
    }
  });

  const resolveCallerContext = useEffectEvent(async ({ phone = "", name = "" } = {}) => {
    const normalizedPhone = String(phone || "").trim();
    if (!normalizedPhone) return { contact: null, thread: null };

    const params = new URLSearchParams();
    params.set("phone", normalizedPhone);
    params.set("createThread", "true");
    if (selectedInboxId) params.set("inboxId", selectedInboxId);
    if (name) params.set("name", name);

    try {
      const data = await fetchJson(`/api/dashboard/communications/provider/caller-context?${params.toString()}`);
      return {
        contact: data?.contact || null,
        thread: data?.thread || null,
        isNewContact: Boolean(data?.isNewContact),
      };
    } catch {
      return { contact: null, thread: null, isNewContact: false };
    }
  });

  const handleIncomingSession = useEffectEvent(async (session) => {
    const pendingOutbound = pendingOutboundRef.current;
  const remote = sessionRemoteIdentity(session);
  const fallbackName = remote.displayName || "Unknown caller";
    const callContext = pendingOutbound
      ? {
          contact: pendingOutbound.contact || null,
          thread: pendingOutbound.thread || null,
        }
      : await resolveCallerContext({
          phone: remote.number,
          name: fallbackName,
        });

    if (!mountedRef.current) return;

    const call = {
      externalCallId: session.id,
      sessionId: session.id,
      direction: pendingOutbound ? "outbound" : "inbound",
      fromNumber: remote.number || pendingOutbound?.toNumber || "",
      toNumber: pendingOutbound?.toNumber || "",
      toExtension: extension,
      displayName: remote.displayName || "",
      contactName: callContext.contact?.name || pendingOutbound?.contact?.name || fallbackName,
      contact: callContext.contact || pendingOutbound?.contact || null,
      thread: callContext.thread || pendingOutbound?.thread || null,
      isNewContact: Boolean(callContext.isNewContact),
      startedAt: new Date().toISOString(),
    };

    currentSessionRef.current = session;
    currentCallRef.current = call;
    setCallError("");

    if (pendingOutbound) {
      setOutboundCall({
        ...call,
        state: "ringing_bridge",
      });
      setIncomingCall(null);
      setPhase("outgoing");
    } else {
      setIncomingCall(call);
      setOutboundCall(null);
      setPhase("incoming");
      const shouldAutoAnswer = pendingInboundBridgeAnswerRef.current > Date.now();
      pendingInboundBridgeAnswerRef.current = 0;
      if (shouldAutoAnswer) {
        try {
          await validateMicrophone();
          await managerRef.current?.answer(session);
        } catch (error) {
          if (mountedRef.current) {
            setCallError(formatSoftphoneError(error, "Unable to connect microphone audio."));
          }
        }
      }
    }

    emitCallEvent({
      type: pendingOutbound ? "outgoing_ringing" : "incoming",
      call,
    });
  });

  const handleAnsweredSession = useEffectEvent((session, manager) => {
    clearOutboundTimer();

    const currentCall = currentCallRef.current || {
      externalCallId: session.id,
      sessionId: session.id,
      direction: pendingOutboundRef.current ? "outbound" : "inbound",
      fromNumber: sessionRemoteIdentity(session).number,
      toExtension: extension,
      contactName: sessionRemoteIdentity(session).displayName || "Active call",
      contact: pendingOutboundRef.current?.contact || null,
      thread: pendingOutboundRef.current?.thread || null,
      startedAt: new Date().toISOString(),
    };

    currentSessionRef.current = session;
    currentCallRef.current = currentCall;
    pendingOutboundRef.current = null;
    setIncomingCall(null);
    setOutboundCall(null);
    setActiveCall(currentCall);
    setIsMuted(manager.isMuted(session));
    setIsHeld(manager.isHeld(session));
    setCallStartedAt(new Date().toISOString());
    setCallDurationSeconds(0);
    setPhase("in_call");
    setIsOriginationPending(false);
    setCallError("");

    emitCallEvent({
      type: "answered",
      call: currentCall,
    });
  });

  const handleEndedSession = useEffectEvent((session) => {
    const endedCall = currentCallRef.current || {
      externalCallId: session.id,
      sessionId: session.id,
      direction: pendingOutboundRef.current ? "outbound" : "inbound",
      fromNumber: sessionRemoteIdentity(session).number,
      toExtension: extension,
      contactName: sessionRemoteIdentity(session).displayName || "Call ended",
      contact: pendingOutboundRef.current?.contact || null,
      thread: pendingOutboundRef.current?.thread || null,
      startedAt: new Date().toISOString(),
    };

    setPhase("ending");
    emitCallEvent({
      type: "ended",
      call: {
        ...endedCall,
        endedAt: new Date().toISOString(),
      },
    });

    window.setTimeout(() => {
      if (!mountedRef.current) return;
      resetCallState(isRegistered ? "registered" : "idle");
    }, 250);
  });

  useEffect(() => {
    if (typeof window === "undefined") return undefined;

    console.log("[softphone] config", {
      enabled: supportsBrowserSoftphone,
      isConfigured,
      extension,
      sipDomain,
      websocketUrl,
      authorizationUsername,
      hasPassword: Boolean(sipPassword),
    });

    if (!supportsBrowserSoftphone) {
      console.log("[softphone] browser softphone disabled by provider");
      resetCallState("idle");
      setConnectionError("");
      setMicrophoneError("");
      setIsConnected(false);
      setIsRegistered(false);
      return undefined;
    }

    if (!isConfigured) {
      console.log("[softphone] browser softphone not configured", {
        configurationError: configurationError || null,
      });
      resetCallState(configurationError ? "error" : "idle");
      setConnectionError(configurationError || "");
      setIsConnected(false);
      setIsRegistered(false);
      return undefined;
    }

    let disposed = false;
    let manager = null;
    let registererStateListener = null;
    const attachRegistererLogger = () => {
      if (!manager?.registerer || registererStateListener) return;
      registererStateListener = (state) => {
        console.log("[softphone] registerer state", state);
      };
      manager.registerer.stateChange.addListener(registererStateListener);
    };

    console.log("[softphone] creating user agent");
    manager = new Web.SessionManager(websocketUrl, {
      aor: `sip:${extension}@${sipDomain}`,
      maxSimultaneousSessions: 1,
      media: {
        constraints: { audio: true, video: false },
        remote: () => (remoteAudioRef.current ? { audio: remoteAudioRef.current } : {}),
      },
      userAgentOptions: {
        authorizationUsername,
        authorizationPassword: sipPassword,
        contactName: extension,
        displayName,
        logBuiltinEnabled: false,
        logConfiguration: false,
      },
      delegate: {
        onServerConnect: () => {
          console.log("[softphone] server connected");
          window.setTimeout(() => {
            if (!disposed) {
              attachRegistererLogger();
            }
          }, 0);
          if (disposed || !mountedRef.current) return;
          setIsConnected(true);
          setConnectionError("");
          if (!currentSessionRef.current && !pendingOutboundRef.current) {
            setPhase("connecting");
          }
        },
        onServerDisconnect: (error) => {
          console.log("[softphone] server disconnected", error);
          if (disposed || !mountedRef.current) return;
          setIsConnected(false);
          setIsRegistered(false);
          setConnectionError(formatSoftphoneError(error, "Browser softphone disconnected from the PBX."));
          if (!currentSessionRef.current) {
            setPhase("error");
          }
        },
        onRegistered: () => {
          console.log("[softphone] registered");
          if (disposed || !mountedRef.current) return;
          setIsConnected(true);
          setIsRegistered(true);
          setConnectionError("");
          if (!currentSessionRef.current && !pendingOutboundRef.current) {
            setPhase("registered");
          }
          void validateMicrophone({ silent: true });
        },
        onUnregistered: () => {
          console.log("[softphone] unregistered");
          if (disposed || !mountedRef.current) return;
          setIsRegistered(false);
          if (!currentSessionRef.current && !pendingOutboundRef.current) {
            setPhase("idle");
          }
        },
        onCallReceived: (session) => {
          console.log("[softphone] call received", {
            sessionId: session?.id || "",
          });
          void handleIncomingSession(session);
        },
        onCallAnswered: (session) => {
          if (disposed || !mountedRef.current) return;
          handleAnsweredSession(session, manager);
        },
        onCallHangup: (session) => {
          if (disposed || !mountedRef.current) return;
          handleEndedSession(session);
        },
        onCallHold: (_session, held) => {
          if (disposed || !mountedRef.current) return;
          setIsHeld(Boolean(held));
        },
      },
    });

    const userAgentStateListener = (state) => {
      console.log("[softphone] userAgent state", state);
    };
    const transportStateListener = (state) => {
      console.log("[softphone] transport state", state);
    };

    manager.userAgent.stateChange.addListener(userAgentStateListener);
    manager.userAgent.transport.stateChange.addListener(transportStateListener);

    managerRef.current = manager;
    setPhase("connecting");
    setConnectionError("");

    const connectAndRegister = async () => {
      try {
        console.log("[softphone] connecting");
        await manager.connect();
        if (disposed) return;

        console.log("[softphone] registering");
        const registerPromise = manager.register({
          requestDelegate: {
            onTrying: (response) => {
              console.log("[softphone] register request trying", summarizeSipResponse(response));
            },
            onProgress: (response) => {
              console.log("[softphone] register request progress", summarizeSipResponse(response));
            },
            onAccept: (response) => {
              console.log("[softphone] register request accepted", summarizeSipResponse(response));
            },
            onReject: (response) => {
              console.log("[softphone] register request rejected", summarizeSipResponse(response));
            },
            onRedirect: (response) => {
              console.log("[softphone] register request redirected", summarizeSipResponse(response));
            },
          },
        });
        attachRegistererLogger();
        await registerPromise;
        if (disposed) return;
        console.log("[softphone] register() resolved");
      } catch (error) {
        console.log("[softphone] connect/register failed", error);
        if (disposed || !mountedRef.current) return;
        setIsConnected(false);
        setIsRegistered(false);
        setConnectionError(formatSoftphoneError(error, "Unable to connect the browser softphone."));
        setPhase("error");
      }
    };

    void connectAndRegister();

    return () => {
      disposed = true;
      console.log("[softphone] cleanup");
      clearOutboundTimer();
      manager.userAgent.stateChange.removeListener(userAgentStateListener);
      manager.userAgent.transport.stateChange.removeListener(transportStateListener);
      if (registererStateListener && manager.registerer) {
        manager.registerer.stateChange.removeListener(registererStateListener);
      }
      managerRef.current = null;
      currentSessionRef.current = null;
      currentCallRef.current = null;
      pendingOutboundRef.current = null;
      setIncomingCall(null);
      setOutboundCall(null);
      setActiveCall(null);
      setIsMuted(false);
      setIsHeld(false);
      setCallStartedAt("");
      setCallDurationSeconds(0);
      setIsOriginationPending(false);
      setIsConnected(false);
      setIsRegistered(false);
      void manager.disconnect().catch((error) => {
        console.log("[softphone] disconnect cleanup failed", error);
      });
    };
  }, [
    authorizationUsername,
    configurationError,
    displayName,
    extension,
    isConfigured,
    sipDomain,
    sipPassword,
    supportsBrowserSoftphone,
    websocketUrl,
  ]);

  useEffect(() => {
    if (!callStartedAt || phase !== "in_call") {
      setCallDurationSeconds(0);
      return undefined;
    }

    const tick = () => {
      const started = new Date(callStartedAt).getTime();
      if (!Number.isFinite(started)) {
        setCallDurationSeconds(0);
        return;
      }
      setCallDurationSeconds(Math.max(0, Math.floor((Date.now() - started) / 1000)));
    };

    tick();
    const intervalId = window.setInterval(tick, 1_000);
    return () => window.clearInterval(intervalId);
  }, [callStartedAt, phase]);

  useEffect(() => {
    emitCallEvent({
      type: "state",
      state: {
        phase,
        isConnected,
        isRegistered,
        isMuted,
        isHeld,
        extension,
        error: configurationError || callError || microphoneError || connectionError || "",
      },
    });
  }, [
    callError,
    configurationError,
    connectionError,
    extension,
    isConnected,
    isHeld,
    isMuted,
    isRegistered,
    microphoneError,
    phase,
  ]);

  const sendPresenceHeartbeat = useEffectEvent(async () => {
    if (!currentUser?.id) return;

    const presenceStatus = phase === "in_call" || phase === "incoming" || phase === "outgoing"
      ? "on_call"
      : phase === "registered"
        ? "available"
        : "offline";

    try {
      await fetchJson("/api/dashboard/communications/presence", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          extension,
          status: presenceStatus,
          sipRegisteredAt: isRegistered ? new Date().toISOString() : "",
        }),
      });
    } catch {
      // Presence is advisory only for MVP.
    }
  });

  const [sitePresencePaused,setSitePresencePaused]=useState(()=>typeof document!=="undefined"&&document.documentElement.dataset.presencePaused==="true");
  useEffect(()=>{
    const update=(event)=>setSitePresencePaused(Boolean(event.detail?.paused));
    window.addEventListener("dashboard-presence-idle-change",update);
    return()=>window.removeEventListener("dashboard-presence-idle-change",update);
  },[]);

  useEffect(() => {
    if (!supportsBrowserSoftphone || !currentUser?.id || sitePresencePaused) return undefined;

    void sendPresenceHeartbeat();

    const intervalId = window.setInterval(() => {
      if (document.hidden) return;
      void sendPresenceHeartbeat();
    }, 60_000);

    return () => window.clearInterval(intervalId);
  }, [currentUser?.id, extension, isRegistered, phase, sitePresencePaused, supportsBrowserSoftphone]);

  async function originateDashboardCall({ contact = null, thread = null, inboxId = "" } = {}) {
    if (!contact?.id) {
      throw new Error("A contact is required to place a dashboard call.");
    }
    if (!managerRef.current || !isConfigured || !isRegistered) {
      throw new Error("Browser softphone is not available yet.");
    }

    const phoneNumber = String(contact.phoneE164 || contact.phone || "").trim();
    if (!phoneNumber) {
      throw new Error("This contact does not have a phone number.");
    }

    setCallError("");
    setIsOriginationPending(true);
    setPhase("outgoing");

    const pendingCall = {
      direction: "outbound",
      contact,
      contactName: contact.name || "Customer",
      thread: thread || null,
      toNumber: phoneNumber,
      toExtension: extension,
      startedAt: new Date().toISOString(),
      state: "dialing",
    };

    pendingOutboundRef.current = pendingCall;
    setOutboundCall(pendingCall);

    clearOutboundTimer();
    outboundTimeoutRef.current = window.setTimeout(() => {
      if (!mountedRef.current || currentSessionRef.current || !pendingOutboundRef.current) return;
      pendingOutboundRef.current = null;
      setOutboundCall(null);
      setIsOriginationPending(false);
      setCallError("The PBX did not ring your browser extension in time.");
      setPhase(isRegistered ? "registered" : "error");
    }, OUTBOUND_CALL_TIMEOUT_MS);

    try {
      const data = await fetchJson("/api/dashboard/communications/provider/call", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          contactId: contact.id,
          threadId: thread?.id || undefined,
          inboxId: inboxId || thread?.inboxId || selectedInboxId || undefined,
          toNumber: phoneNumber,
          metadata: {
            source: "dashboard_click_to_call",
          },
        }),
      });

      if (!mountedRef.current) return data;

      pendingOutboundRef.current = {
        ...pendingCall,
        externalCallId: data?.call?.externalCallId || data?.providerResponse?.externalCallId || "",
        thread: data?.thread || thread || null,
        contact: data?.contact || contact,
      };

      setOutboundCall((current) => ({
        ...(current || pendingCall),
        externalCallId: data?.call?.externalCallId || data?.providerResponse?.externalCallId || "",
        thread: data?.thread || thread || null,
        contact: data?.contact || contact,
      }));
      setCallError("");

      emitCallEvent({
        type: "originated",
        call: pendingOutboundRef.current,
        result: data,
      });

      return data;
    } catch (error) {
      clearOutboundTimer();
      pendingOutboundRef.current = null;
      if (mountedRef.current) {
        setOutboundCall(null);
        setIsOriginationPending(false);
        setCallError(formatSoftphoneError(error, "Unable to start the dashboard call."));
        setPhase(isRegistered ? "registered" : "error");
      }
      emitCallEvent({
        type: "originate_failed",
        error: formatSoftphoneError(error, "Unable to start the dashboard call."),
      });
      throw error;
    }
  }

  async function answerCall() {
    if (!managerRef.current || !currentSessionRef.current) return false;
    try {
      await validateMicrophone();
      setCallError("");
      await managerRef.current.answer(currentSessionRef.current);
      return true;
    } catch (error) {
      if (mountedRef.current) {
        setCallError(formatSoftphoneError(error, "Unable to answer this call."));
      }
      return false;
    }
  }

  function prepareInboundBridgeAnswer(enabled = true) {
    pendingInboundBridgeAnswerRef.current = enabled ? Date.now() + 20_000 : 0;
  }

  async function rejectCall() {
    if (!managerRef.current || !currentSessionRef.current) return false;
    try {
      setPhase("ending");
      await managerRef.current.decline(currentSessionRef.current);
      emitCallEvent({
        type: "rejected",
        call: currentCallRef.current,
      });
      return true;
    } catch (error) {
      if (mountedRef.current) {
        setCallError(formatSoftphoneError(error, "Unable to reject this call."));
      }
      return false;
    }
  }

  async function hangupCall() {
    if (!managerRef.current || !currentSessionRef.current) return false;
    try {
      setPhase("ending");
      await managerRef.current.hangup(currentSessionRef.current);
      return true;
    } catch (error) {
      if (mountedRef.current) {
        setCallError(formatSoftphoneError(error, "Unable to end this call."));
      }
      return false;
    }
  }

  async function toggleHold() {
    if (!managerRef.current || !currentSessionRef.current || phase !== "in_call") return false;
    try {
      if (isHeld) {
        await managerRef.current.unhold(currentSessionRef.current);
      } else {
        await managerRef.current.hold(currentSessionRef.current);
      }
      return true;
    } catch (error) {
      if (mountedRef.current) {
        setCallError(formatSoftphoneError(error, "Unable to change hold state."));
      }
      return false;
    }
  }

  function toggleMute() {
    if (!managerRef.current || !currentSessionRef.current || phase !== "in_call") return;
    if (isMuted) {
      managerRef.current.unmute(currentSessionRef.current);
      setIsMuted(false);
      return;
    }
    managerRef.current.mute(currentSessionRef.current);
    setIsMuted(true);
  }

  function openCallContext(call = null) {
    const nextCall = call || incomingCall || outboundCall || activeCall || null;
    if (!nextCall) return;
    emitCallEvent({
      type: "open_thread",
      call: nextCall,
    });
  }

  const errorMessage = configurationError || callError || microphoneError || connectionError || "";
  const ringingCall = incomingCall || (outboundCall?.state === "ringing_bridge" ? outboundCall : null);
  const currentCall = activeCall || ringingCall || outboundCall || null;
  const shouldShowWidget = Boolean(
    supportsBrowserSoftphone
      && (isConfigured || isConnected || isRegistered || currentCall || isOriginationPending),
  );
  const statusLabel = phase === "in_call"
    ? "On call"
    : phase === "incoming"
      ? "Incoming call"
      : phase === "outgoing"
        ? "Connecting call"
        : phase === "registered"
          ? "Available"
          : phase === "connecting"
            ? "Connecting"
            : "Offline";

  return {
    visible: shouldShowWidget,
    phase,
    statusLabel,
    extension,
    isConfigured,
    isConnected,
    isRegistered,
    isReadyToOriginate: Boolean(isConfigured && isRegistered && phase === "registered"),
    canOriginateFromServer,
    isOriginationPending,
    incomingCall,
    outboundCall,
    ringingCall,
    activeCall,
    currentCall,
    currentCallLabel: buildCallLabel(currentCall),
    currentCallPhone: buildPhoneLabel(currentCall),
    callDurationSeconds,
    isMuted,
    isHeld,
    errorMessage,
    remoteAudioRef,
    answerCall,
    prepareInboundBridgeAnswer,
    rejectCall,
    hangupCall,
    toggleMute,
    toggleHold,
    openCallContext,
    originateDashboardCall,
  };
}
