import "server-only";

import {
  acceptCallSessionRingAttempt,
  createCallEventRecord,
  createOrUpdateCallSession,
  createRingAttempt,
  declineCallSessionRingAttempt,
  endCallSession,
  findOrCreateContactByPhone,
  getCallSessionByProviderExternalId,
  getCallSessionById,
  getDefaultInbox,
  listMobileRingAttemptPushTargets,
  listRingAttemptsForCall,
  listSoftphoneRingCandidates,
  isCommunicationNumberBlocked,
  markAcceptedCallAttemptFailed,
  updateSoftphoneRegistration,
  updateCallSessionLifecycle,
  updateRingAttemptPushStatus,
  upsertMobileSoftphoneDevice,
  ensureThreadForContact,
} from "@/lib/communications/store";
import { normalizePhoneToE164 } from "@/lib/communications/normalizePhone";
import { resolveCommunicationsProvider, resolveProviderByName, DEFAULT_COMMUNICATIONS_PROVIDER } from "@/lib/communications/provider";
import { sendWebPushNotification } from "@/lib/communications/webPush";
import { sendApnsVoipNotification } from "@/lib/mobile/device-store";

function text(value, maxLength = 4000) {
  return String(value || "").trim().slice(0, maxLength);
}

function parseJson(value, fallback) {
  if (!value) return fallback;
  if (typeof value === "object") return value;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

const DEFAULT_DEPARTMENT_ROUTES = Object.freeze({
  "main-office": {
    name: "Main Office",
    phoneNumberId: "main-office",
    extensions: ["1001", "1002", "1008", "1009"],
  },
  production: {
    name: "Production",
    phoneNumberId: "production",
    extensions: ["1004", "1005", "1006", "1010", "1011"],
  },
  sales: {
    name: "Sales",
    phoneNumberId: "sales",
    extensions: ["1007", "1003", "1009"],
  },
  commercial: {
    name: "Commercial",
    phoneNumberId: "commercial",
    extensions: ["1001", "1008", "1007", "1004"],
  },
  "manager-on-duty": {
    name: "Manager on Duty",
    phoneNumberId: "manager-on-duty",
    extensions: ["1001", "1008", "1004"],
  },
});

function normalizeRouteKey(value) {
  return text(value, 120)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function normalizeExtensionList(value) {
  const source = Array.isArray(value)
    ? value
    : String(value || "")
      .split(/[,&\s]+/g);
  return Array.from(new Set(
    source
      .map((item) => String(item || "").replace(/[^\d]/g, "").slice(0, 8))
      .filter(Boolean),
  ));
}

function departmentRouteMaps() {
  const configuredRoutes = parseJson(process.env.COMMUNICATIONS_DEPARTMENT_ROUTES_JSON, {});
  return {
    routes: {
      ...DEFAULT_DEPARTMENT_ROUTES,
      ...(configuredRoutes && typeof configuredRoutes === "object" ? configuredRoutes : {}),
    },
    extensions: parseJson(
      process.env.COMMUNICATIONS_DEPARTMENT_EXTENSIONS_JSON
        || process.env.COMMUNICATIONS_DEPARTMENT_PORTS_JSON,
      {},
    ),
  };
}

export function resolveDepartmentRoute({ departmentKey = "", portExtensions = [] } = {}) {
  const normalizedDepartmentKey = normalizeRouteKey(departmentKey || "main-office") || "main-office";
  const maps = departmentRouteMaps();
  const routeConfig = maps.routes?.[normalizedDepartmentKey] || maps.routes?.[departmentKey] || null;
  const hasConfiguredRoute = Boolean(routeConfig && typeof routeConfig === "object");
  const mappedExtensions = routeConfig && typeof routeConfig === "object"
    ? normalizeExtensionList(routeConfig.extensions || routeConfig.ports || routeConfig.portExtensions)
    : normalizeExtensionList(maps.extensions?.[normalizedDepartmentKey] || maps.extensions?.[departmentKey]);
  const effectiveMappedExtensions = normalizedDepartmentKey === "main-office"
    ? Array.from(new Set([...mappedExtensions, "1002"]))
    : mappedExtensions;
  const requestedExtensions = normalizeExtensionList(portExtensions);

  return {
    departmentKey: normalizedDepartmentKey,
    departmentName: text(
      routeConfig && typeof routeConfig === "object"
        ? routeConfig.name || routeConfig.label || normalizedDepartmentKey
        : normalizedDepartmentKey,
      180,
    ),
    phoneNumberId: text(
      routeConfig && typeof routeConfig === "object"
        ? routeConfig.phoneNumberId || routeConfig.phone_number_id || normalizedDepartmentKey
        : normalizedDepartmentKey,
      120,
    ),
    inboxId: text(routeConfig && typeof routeConfig === "object" ? routeConfig.inboxId || routeConfig.inbox_id || "" : "", 40),
    extensionNumbers: hasConfiguredRoute && effectiveMappedExtensions.length > 0
      ? effectiveMappedExtensions
      : requestedExtensions.length > 0 ? requestedExtensions : effectiveMappedExtensions,
  };
}

function normalizeSurface(value, fallback = "mobile") {
  const normalized = text(value, 40).toLowerCase();
  return ["mobile", "web", "web_active", "browser_softphone", "desk_phone", "external", "external_forward", "provider", "pbx", "system"].includes(normalized)
    ? normalized
    : fallback;
}

function buildRingAttemptMetadata(candidate = {}) {
  const surface = String(candidate?.surface || "").trim().toLowerCase();
  const metadata = {
    callbackNumber: candidate?.callbackNumber || "",
    mediaMode: candidate?.mediaMode || "notification_only",
  };

  if (candidate?.mediaMode === "native_sip") {
    metadata.audioRoute = "native_sip";
  } else if (candidate?.callbackNumber) {
    metadata.audioRoute = "callback";
  } else if (["browser_softphone", "web"].includes(surface) && candidate?.extensionNumber) {
    metadata.audioRoute = "browser_sip";
  }

  return metadata;
}

function callSnapshot(callSession, ringAttempts = []) {
  return {
    callSession,
    ringAttempts,
  };
}

function normalizeProviderStatus(value) {
  const normalized = text(value, 40).toLowerCase();
  if (normalized === "answered") return "active";
  if (["ringing", "active", "ended", "missed", "failed"].includes(normalized)) return normalized;
  return "ringing";
}

function ringCandidateKey(candidate = {}) {
  return [
    candidate.userId || "",
    candidate.deviceId || "",
    candidate.surface || "",
    candidate.extensionId || "",
    candidate.extensionNumber || "",
  ].join(":");
}

function withinRecoveryRingTimeout(callSession = {}) {
  const timeoutSeconds = Number(process.env.COMMUNICATIONS_RING_TIMEOUT_SECONDS || 25);
  const boundedTimeout = Number.isFinite(timeoutSeconds) && timeoutSeconds > 0 ? timeoutSeconds : 25;
  const startedAt = callSession.createdAt || callSession.acceptedAt || callSession.updatedAt || null;
  const started = startedAt ? new Date(startedAt).getTime() : 0;
  if (!Number.isFinite(started) || started <= 0) return true;
  return Date.now() - started <= boundedTimeout * 1000;
}

function buildIncomingCallPushPayload({ callSession, ringAttempt, route = {} } = {}) {
  const departmentKey = text(route.departmentKey || callSession?.departmentKey || "", 120);
  const departmentName = text(route.departmentName || departmentKey, 180);
  const expiresAt = new Date(Date.now() + 45_000).toISOString();
  return {
    aps: {
      "content-available": 1,
    },
    type: "incoming_call",
    callSessionId: String(callSession?.id || ""),
    callVersion: Number(callSession?.version || 1),
    workspaceId: callSession?.workspaceId || "usatii",
    inboxId: callSession?.inboxId || null,
    fromNumber: callSession?.fromNumber || "",
    toNumber: callSession?.toNumber || "",
    callerDisplayName: callSession?.callerDisplayName || callSession?.fromNumber || "Unknown caller",
    departmentKey,
    departmentName,
    expiresAt,
    threadId: callSession?.threadId || null,
    contactId: callSession?.contactId || null,
    ringAttemptId: ringAttempt?.id ? String(ringAttempt.id) : null,
    deviceId: ringAttempt?.deviceId ? String(ringAttempt.deviceId) : null,
  };
}

function buildIncomingCallWebPushPayload({ callSession, ringAttempt, route = {} } = {}) {
  const callPayload = buildIncomingCallPushPayload({ callSession, ringAttempt, route });
  const departmentName = callPayload.departmentName || "USATII";
  const caller = callPayload.callerDisplayName || callPayload.fromNumber || "Unknown caller";
  return {
    ...callPayload,
    title: `Incoming ${departmentName} call`,
    body: caller,
    url: `/dashboard?tab=communications&callSessionId=${encodeURIComponent(callPayload.callSessionId)}`,
  };
}

function buildCallCancelledPushPayload({
  callSession,
  ringAttempt = null,
  acceptedAttempt = null,
  reason = "answered_elsewhere",
} = {}) {
  return {
    aps: {
      "content-available": 1,
    },
    type: "call_cancelled",
    callSessionId: String(callSession?.id || ""),
    callVersion: Number(callSession?.version || 1),
    workspaceId: callSession?.workspaceId || "usatii",
    ringAttemptId: ringAttempt?.id ? String(ringAttempt.id) : null,
    deviceId: ringAttempt?.deviceId ? String(ringAttempt.deviceId) : null,
    acceptedRingAttemptId: acceptedAttempt?.id ? String(acceptedAttempt.id) : null,
    acceptedByUserId: callSession?.answeredByUserId ? String(callSession.answeredByUserId) : null,
    reason,
  };
}

async function sendMobileRingPush({ callSession, ringAttempt, candidate, rawProviderPayload = {} } = {}) {
  if (candidate?.surface !== "mobile") return ringAttempt;

  const result = await sendApnsVoipNotification({
    deviceToken: candidate.voipPushToken || "",
    environment: candidate.tokenEnvironment === "production" ? "production" : "development",
    payload: buildIncomingCallPushPayload({
      callSession,
      ringAttempt,
      route: rawProviderPayload,
    }),
  });

  const updatedAttempt = await updateRingAttemptPushStatus({
    ringAttemptId: ringAttempt?.id,
    status: result.ok ? "push_sent" : "failed",
    failureReason: result.ok ? "" : text(result.error || `APNs status ${result.statusCode || 0}`, 300),
  });

  await createCallEventRecord({
    workspaceId: callSession.workspaceId || "usatii",
    inboxId: callSession.inboxId || null,
    phoneNumberId: callSession.phoneNumberId || "",
    threadId: callSession.threadId || null,
    callSessionId: callSession.id,
    callVersion: callSession.version,
    eventType: result.ok ? "call.ring_attempt.push_sent" : "call.ring_attempt.push_failed",
    actorType: "system",
    surface: "mobile",
    deviceId: candidate.deviceId,
    providerPayloadJson: rawProviderPayload,
    payloadJson: {
      ringAttemptId: ringAttempt?.id || null,
      userId: candidate.userId,
      displayName: candidate.displayName,
      apnsId: result.apnsId || "",
      statusCode: result.statusCode || 0,
      error: result.ok ? "" : text(result.error || "VoIP push failed.", 300),
    },
  });

  return updatedAttempt || ringAttempt;
}

async function sendMobileCancelPush({ callSession, target, acceptedAttempt = null, reason = "answered_elsewhere" } = {}) {
  const result = await sendApnsVoipNotification({
    deviceToken: target?.voipPushToken || "",
    environment: target?.tokenEnvironment === "production" ? "production" : "development",
    payload: buildCallCancelledPushPayload({
      callSession,
      ringAttempt: target?.ringAttempt,
      acceptedAttempt,
      reason,
    }),
  });

  await createCallEventRecord({
    workspaceId: callSession.workspaceId || "usatii",
    inboxId: callSession.inboxId || null,
    phoneNumberId: callSession.phoneNumberId || "",
    threadId: callSession.threadId || null,
    callSessionId: callSession.id,
    callVersion: callSession.version,
    eventType: result.ok ? "call.ring_attempt.cancel_push_sent" : "call.ring_attempt.cancel_push_failed",
    actorType: "system",
    surface: "mobile",
    deviceId: target?.deviceId || null,
    payloadJson: {
      ringAttemptId: target?.ringAttempt?.id || null,
      acceptedRingAttemptId: acceptedAttempt?.id || null,
      userId: target?.userId || "",
      apnsId: result.apnsId || "",
      statusCode: result.statusCode || 0,
      error: result.ok ? "" : text(result.error || "VoIP cancel push failed.", 300),
      reason,
    },
  });

  return result;
}

async function sendWebRingPush({ callSession, ringAttempt, candidate, rawProviderPayload = {} } = {}) {
  if (candidate?.surface !== "web_push") return ringAttempt;

  const result = await sendWebPushNotification({
    endpoint: candidate.webPushEndpoint || "",
    authKey: candidate.webPushAuthKey || "",
    p256dhKey: candidate.webPushP256dhKey || "",
    payload: buildIncomingCallWebPushPayload({
      callSession,
      ringAttempt,
      route: rawProviderPayload,
    }),
    ttlSeconds: 60,
  });

  const updatedAttempt = await updateRingAttemptPushStatus({
    ringAttemptId: ringAttempt?.id,
    status: result.ok ? "push_sent" : "failed",
    failureReason: result.ok ? "" : text(result.error || `Web Push status ${result.statusCode || 0}`, 300),
  });

  await createCallEventRecord({
    workspaceId: callSession.workspaceId || "usatii",
    inboxId: callSession.inboxId || null,
    phoneNumberId: callSession.phoneNumberId || "",
    threadId: callSession.threadId || null,
    callSessionId: callSession.id,
    callVersion: callSession.version,
    eventType: result.ok ? "call.ring_attempt.web_push_sent" : "call.ring_attempt.web_push_failed",
    actorType: "system",
    surface: "web_push",
    providerPayloadJson: rawProviderPayload,
    payloadJson: {
      ringAttemptId: ringAttempt?.id || null,
      userId: candidate.userId,
      displayName: candidate.displayName,
      subscriptionId: candidate.webPushSubscriptionId || "",
      statusCode: result.statusCode || 0,
      error: result.ok ? "" : text(result.error || "Web Push failed.", 300),
    },
  });

  return updatedAttempt || ringAttempt;
}

async function broadcastRingCancellation({
  callSession,
  acceptedAttempt = null,
  reason = "answered_elsewhere",
} = {}) {
  if (!callSession?.id) return { cancelledAttempts: [], mobilePushResults: [] };

  const attempts = await listRingAttemptsForCall(callSession.id);
  const cancelledAttempts = attempts.filter((attempt) => (
    String(attempt.status || "") === "cancelled"
    && (!acceptedAttempt?.id || String(attempt.id) !== String(acceptedAttempt.id))
  ));

  for (const attempt of cancelledAttempts) {
    await createCallEventRecord({
      workspaceId: callSession.workspaceId || "usatii",
      inboxId: callSession.inboxId || null,
      phoneNumberId: callSession.phoneNumberId || "",
      threadId: callSession.threadId || null,
      callSessionId: callSession.id,
      callVersion: callSession.version,
      eventType: "call.ring_attempt.cancelled",
      actorType: "system",
      surface: attempt.surface || "system",
      deviceId: attempt.deviceId || null,
      payloadJson: {
        ringAttemptId: attempt.id,
        userId: attempt.userId || null,
        acceptedRingAttemptId: acceptedAttempt?.id || null,
        acceptedByUserId: callSession.answeredByUserId || null,
        reason,
      },
    });
  }

  const mobileTargets = await listMobileRingAttemptPushTargets({
    callSessionId: callSession.id,
    statuses: ["cancelled"],
  });
  const mobilePushResults = [];
  for (const target of mobileTargets) {
    if (acceptedAttempt?.id && String(target.ringAttempt?.id || "") === String(acceptedAttempt.id)) continue;
    mobilePushResults.push(await sendMobileCancelPush({
      callSession,
      target,
      acceptedAttempt,
      reason,
    }));
  }

  return { cancelledAttempts, mobilePushResults };
}

async function recoverAcceptedBridgeFailure({
  callSession,
  providerPayload = {},
  failureReason = "bridge_failed",
  occurredAt = null,
} = {}) {
  if (!callSession?.id || !["accepted", "connecting"].includes(String(callSession.status || ""))) {
    return null;
  }

  const currentAttempts = await listRingAttemptsForCall(callSession.id);
  const failedKeys = new Set(
    currentAttempts
      .filter((attempt) => ["accepted", "answered", "failed"].includes(attempt.status))
      .map((attempt) => ringCandidateKey(attempt)),
  );
  const candidates = withinRecoveryRingTimeout(callSession)
    ? (await listSoftphoneRingCandidates({
        workspaceId: callSession.workspaceId || "usatii",
        inboxId: callSession.inboxId || null,
      })).filter((candidate) => !failedKeys.has(ringCandidateKey(candidate)))
    : [];
  const nextStatus = candidates.length > 0 ? "ringing" : "missed";
  const recovery = await markAcceptedCallAttemptFailed({
    callSessionId: callSession.id,
    nextStatus,
    failureReason,
    occurredAt,
  });
  const recoveredSession = recovery?.callSession || callSession;

  for (const failedAttempt of recovery?.failedAttempts || []) {
    await createCallEventRecord({
      workspaceId: recoveredSession.workspaceId || "usatii",
      inboxId: recoveredSession.inboxId || null,
      phoneNumberId: recoveredSession.phoneNumberId || "",
      threadId: recoveredSession.threadId || null,
      callSessionId: recoveredSession.id,
      callVersion: recoveredSession.version,
      eventType: "call.ring_attempt.failed",
      actorType: "provider",
      surface: failedAttempt.surface || "system",
      deviceId: failedAttempt.deviceId || null,
      providerPayloadJson: providerPayload,
      payloadJson: {
        ringAttemptId: failedAttempt.id,
        userId: failedAttempt.userId,
        reason: failureReason,
      },
      occurredAt,
    });
  }

  await createCallEventRecord({
    workspaceId: recoveredSession.workspaceId || "usatii",
    inboxId: recoveredSession.inboxId || null,
    phoneNumberId: recoveredSession.phoneNumberId || "",
    threadId: recoveredSession.threadId || null,
    callSessionId: recoveredSession.id,
    callVersion: recoveredSession.version,
    eventType: "call.accept_failed",
    actorType: "provider",
    surface: "provider",
    providerPayloadJson: providerPayload,
    payloadJson: {
      reason: failureReason,
      recoveredTo: nextStatus,
      candidateCount: candidates.length,
    },
    occurredAt,
  });

  for (const candidate of candidates) {
    const attempt = await createRingAttempt({
      workspaceId: recoveredSession.workspaceId || "usatii",
      callSessionId: recoveredSession.id,
      userId: candidate.userId,
      deviceId: candidate.deviceId,
      extensionId: candidate.extensionId,
      extensionNumber: candidate.extensionNumber,
      surface: candidate.surface,
      status: candidate.surface === "mobile" ? "pending" : "ringing",
      metadataJson: {
        ...buildRingAttemptMetadata(candidate),
      },
    });

    if (candidate.surface === "mobile") {
      await sendMobileRingPush({
        callSession: recoveredSession,
        ringAttempt: attempt,
        candidate,
        rawProviderPayload: providerPayload,
      });
    } else {
      await createCallEventRecord({
        workspaceId: recoveredSession.workspaceId || "usatii",
        inboxId: recoveredSession.inboxId || null,
        phoneNumberId: recoveredSession.phoneNumberId || "",
        threadId: recoveredSession.threadId || null,
        callSessionId: recoveredSession.id,
        callVersion: recoveredSession.version,
        eventType: "call.ring_attempt.created",
        actorType: "system",
        surface: candidate.surface,
        deviceId: candidate.deviceId,
        payloadJson: {
          ringAttemptId: attempt?.id || null,
          userId: candidate.userId,
          displayName: candidate.displayName,
          recovery: true,
        },
      });
    }
  }

  await createCallEventRecord({
    workspaceId: recoveredSession.workspaceId || "usatii",
    inboxId: recoveredSession.inboxId || null,
    phoneNumberId: recoveredSession.phoneNumberId || "",
    threadId: recoveredSession.threadId || null,
    callSessionId: recoveredSession.id,
    callVersion: recoveredSession.version,
    eventType: nextStatus === "ringing" ? "call.ringing" : "call.missed",
    actorType: "system",
    surface: "system",
    providerPayloadJson: providerPayload,
    payloadJson: {
      recovery: true,
      candidateCount: candidates.length,
      reason: failureReason,
    },
    occurredAt,
  });

  return callSnapshot(recoveredSession, await listRingAttemptsForCall(recoveredSession.id));
}

export async function registerMobileSoftphoneDevice({
  user,
  platform = "ios",
  appInstallId,
  deviceName = "",
  systemVersion = "",
  appVersion = "",
  apnsToken = "",
  voipPushToken = "",
  tokenEnvironment = "sandbox",
  callbackNumber = "",
  mediaMode = "notification_only",
} = {}) {
  return upsertMobileSoftphoneDevice({
    userId: user?.id,
    platform,
    appInstallId,
    deviceName,
    systemVersion,
    appVersion,
    apnsToken,
    voipPushToken,
    tokenEnvironment,
    callbackNumber,
    mediaMode,
  });
}

export async function updateMobileSoftphonePresence({
  user,
  deviceId = null,
  extensionId = "",
  extensionNumber = "",
  presenceStatus = "offline",
  currentCallSessionId = null,
} = {}) {
  const providerState = resolveCommunicationsProvider({ user });
  const authoritativeExtension = text(providerState?.softphone?.extension, 30).replace(/[^\d]/g, "");
  if (!authoritativeExtension) {
    const error = new Error("No staff extension is assigned for this employee.");
    error.code = "SOFTPHONE_EXTENSION_REQUIRED";
    throw error;
  }
  return updateSoftphoneRegistration({
    userId: user?.id,
    deviceId,
    extensionId: `ext_${authoritativeExtension}`,
    extensionNumber: authoritativeExtension,
    surface: "mobile",
    presenceStatus,
    currentCallSessionId,
  });
}

export async function createInboundCallSession({
  workspaceId = "usatii",
  inboxId = null,
  phoneNumberId = "",
  departmentKey = "",
  departmentName = "",
  targetExtensionNumbers = [],
  provider = "",
  providerCallId = "",
  externalCallId = "",
  pbxChannelId = "",
  bridgeId = "",
  fromNumber = "",
  toNumber = "",
  callerDisplayName = "",
  rawProviderPayload = {},
} = {}) {
  const liveExternalCallId = externalCallId || providerCallId;
  const existingLiveSession = liveExternalCallId
    ? await getCallSessionByProviderExternalId({
        provider,
        externalCallId: liveExternalCallId,
      })
    : null;
  const inbox = inboxId ? null : await getDefaultInbox();
  const resolvedInboxId = inboxId || inbox?.id || null;
  const normalizedDepartmentKey = normalizeRouteKey(departmentKey);
  const normalizedTargetExtensionNumbers = normalizeExtensionList(targetExtensionNumbers);
  const normalizedFrom = normalizePhoneToE164(fromNumber) || text(fromNumber, 80);
  const normalizedTo = normalizePhoneToE164(toNumber) || text(toNumber, 80);
  const callerIsBlocked = await isCommunicationNumberBlocked(normalizedFrom);
  if (callerIsBlocked) {
    const blockedSession = await createOrUpdateCallSession({
      workspaceId,
      inboxId: resolvedInboxId,
      phoneNumberId,
      departmentKey: normalizedDepartmentKey,
      provider,
      providerCallId,
      externalCallId: externalCallId || providerCallId,
      pbxChannelId,
      bridgeId,
      direction: "inbound",
      status: "failed",
      fromNumber: normalizedFrom,
      toNumber: normalizedTo,
      callerDisplayName,
    });
    await createCallEventRecord({
      workspaceId,
      inboxId: resolvedInboxId,
      phoneNumberId,
      callSessionId: blockedSession.id,
      callVersion: blockedSession.version,
      eventType: "call.blocked",
      actorType: "system",
      surface: "system",
      providerPayloadJson: rawProviderPayload,
      payloadJson: {
        reason: "blocked_number",
        departmentKey: normalizedDepartmentKey,
      },
    });
    return {
      ...callSnapshot(blockedSession, []),
      blocked: true,
      blockReason: "blocked_number",
    };
  }
  const contact = await findOrCreateContactByPhone({
    phoneNumber: normalizedFrom,
    fallbackName: callerDisplayName || normalizedFrom || "Unknown caller",
    callerIdentityJson: {
      callerName: callerDisplayName || "",
      source: provider || "provider",
    },
  });
  const thread = contact?.id
    ? await ensureThreadForContact({
        contactId: contact.id,
        inboxId: resolvedInboxId,
      })
    : null;

  const callSession = await createOrUpdateCallSession({
    workspaceId,
    inboxId: resolvedInboxId,
    phoneNumberId,
    departmentKey: normalizedDepartmentKey,
    threadId: thread?.id || null,
    contactId: contact?.id || null,
    provider,
    providerCallId,
    externalCallId: externalCallId || providerCallId,
    pbxChannelId,
    bridgeId,
    direction: "inbound",
    status: "created",
    fromNumber: normalizedFrom,
    toNumber: normalizedTo,
    callerDisplayName,
  });

  let candidateCount = 0;
  if (!existingLiveSession) {
    await createCallEventRecord({
      workspaceId,
      inboxId: resolvedInboxId,
      phoneNumberId,
      threadId: thread?.id || null,
      callSessionId: callSession.id,
      callVersion: callSession.version,
      eventType: "call.created",
      actorType: "provider",
      surface: "provider",
      providerPayloadJson: rawProviderPayload,
    });

    let candidates = await listSoftphoneRingCandidates({
      workspaceId,
      inboxId: resolvedInboxId,
      extensionNumbers: normalizedTargetExtensionNumbers,
    });
    candidateCount = candidates.length;
    for (const candidate of candidates) {
      const attempt = await createRingAttempt({
        workspaceId,
        callSessionId: callSession.id,
        userId: candidate.userId,
        deviceId: candidate.deviceId,
        extensionId: candidate.extensionId,
        extensionNumber: candidate.extensionNumber,
        surface: candidate.surface,
        status: candidate.surface === "mobile" ? "pending" : "ringing",
        metadataJson: {
          ...buildRingAttemptMetadata(candidate),
        },
      });
      if (candidate.surface === "mobile") {
        await sendMobileRingPush({
          callSession,
          ringAttempt: attempt,
          candidate,
          rawProviderPayload,
        });
      } else if (candidate.surface === "web_push") {
        await sendWebRingPush({
          callSession,
          ringAttempt: attempt,
          candidate,
          rawProviderPayload,
        });
      } else {
        await createCallEventRecord({
          workspaceId,
          inboxId: resolvedInboxId,
          phoneNumberId,
          threadId: thread?.id || null,
          callSessionId: callSession.id,
          callVersion: callSession.version,
          eventType: "call.ring_attempt.created",
          actorType: "system",
          surface: candidate.surface,
          deviceId: candidate.deviceId,
          payloadJson: {
            ringAttemptId: attempt?.id || null,
            userId: candidate.userId,
            displayName: candidate.displayName,
            departmentKey: normalizedDepartmentKey,
            departmentName: departmentName || normalizedDepartmentKey,
          },
        });
      }
    }
  } else {
    await createCallEventRecord({
      workspaceId,
      inboxId: resolvedInboxId,
      phoneNumberId,
      threadId: thread?.id || null,
      callSessionId: callSession.id,
      callVersion: callSession.version,
      eventType: "call.ringing",
      actorType: "provider",
      surface: "provider",
      providerPayloadJson: rawProviderPayload,
      payloadJson: {
        duplicateExternalCallId: externalCallId || providerCallId,
        ringAttemptsReused: true,
      },
    });
  }

  const ringingSession = await createOrUpdateCallSession({
    workspaceId,
    inboxId: resolvedInboxId,
    phoneNumberId,
    departmentKey: normalizedDepartmentKey,
    threadId: thread?.id || null,
    contactId: contact?.id || null,
    provider,
    providerCallId,
    externalCallId: externalCallId || providerCallId,
    direction: "inbound",
    status: "ringing",
    fromNumber: normalizedFrom,
    toNumber: normalizedTo,
    callerDisplayName,
  });

  await createCallEventRecord({
    workspaceId,
    inboxId: resolvedInboxId,
    phoneNumberId,
    threadId: thread?.id || null,
    callSessionId: ringingSession.id,
    callVersion: ringingSession.version,
    eventType: "call.ringing",
    actorType: "system",
    surface: "system",
    payloadJson: {
      candidateCount,
      departmentKey: normalizedDepartmentKey,
      departmentName: departmentName || normalizedDepartmentKey,
      targetExtensionNumbers: normalizedTargetExtensionNumbers,
    },
  });

  return callSnapshot(ringingSession, await listRingAttemptsForCall(ringingSession.id));
}

export async function routeInboundIvrCall({
  workspaceId = "usatii",
  asteriskChannelId = "",
  providerCallId = "",
  callerNumber = "",
  departmentKey = "main-office",
  did = "",
  portExtensions = [],
  rawPayload = {},
} = {}) {
  const route = resolveDepartmentRoute({ departmentKey, portExtensions });
  const channelId = text(asteriskChannelId, 300);
  const uniqueProviderCallId = text(providerCallId, 300) || channelId;
  if (!channelId) {
    const error = new Error("Asterisk channel id is required.");
    error.code = "PBX_IVR_ROUTE_INVALID_CHANNEL";
    throw error;
  }

  return createInboundCallSession({
    workspaceId,
    inboxId: route.inboxId || null,
    phoneNumberId: route.phoneNumberId || route.departmentKey,
    departmentKey: route.departmentKey,
    departmentName: route.departmentName,
    provider: "asterisk",
    providerCallId: uniqueProviderCallId,
    externalCallId: uniqueProviderCallId,
    pbxChannelId: channelId,
    fromNumber: callerNumber,
    toNumber: did,
    callerDisplayName: callerNumber,
    targetExtensionNumbers: route.extensionNumbers,
    rawProviderPayload: {
      ...rawPayload,
      source: "pbx_ivr_route",
      departmentKey: route.departmentKey,
      departmentName: route.departmentName,
      targetExtensionNumbers: route.extensionNumbers,
    },
  });
}

export async function ingestProviderRuntimeEvents({
  payload = {},
  providerName = "",
} = {}) {
  const preferredProviderName = text(
    providerName
      || payload?.provider
      || payload?.providerName
      || process.env.COMMUNICATIONS_PROVIDER
      || DEFAULT_COMMUNICATIONS_PROVIDER,
    80,
  ) || DEFAULT_COMMUNICATIONS_PROVIDER;
  const provider = resolveProviderByName(preferredProviderName);
  const normalizedEvents = provider?.normalizeWebhookPayload?.(payload || {}) || [];
  const results = [];

  for (const event of normalizedEvents) {
    if (String(event?.kind || "call").trim().toLowerCase() !== "call") continue;

    const status = normalizeProviderStatus(event?.status);
    const direction = text(event?.direction, 30).toLowerCase() === "outbound" ? "outbound" : "inbound";
    const externalCallId = text(event?.externalCallId || event?.callId || "", 300);
    const providerCallId = text(event?.providerCallId || event?.callId || externalCallId, 300);
    const occurredAt = event?.occurredAt || event?.createdAt || new Date().toISOString();
    const failureReason = text(event?.metadata?.dialStatus || event?.metadata?.cause || event?.failureReason || "provider_failed", 300);

    if (status === "ringing" && direction === "inbound") {
      const snapshot = await createInboundCallSession({
        provider: provider.id,
        providerCallId,
        externalCallId,
        pbxChannelId: event?.metadata?.channelId || event?.metadata?.raw?.Channel || "",
        bridgeId: event?.metadata?.bridgeId || "",
        fromNumber: event?.fromNumber || "",
        toNumber: event?.toNumber || "",
        callerDisplayName: event?.contactName || event?.callerName || "",
        rawProviderPayload: payload,
      });
      results.push({ status, callSessionId: snapshot?.callSession?.id || null });
      continue;
    }

    if (status === "failed" && externalCallId) {
      const existingSession = await getCallSessionByProviderExternalId({
        provider: provider.id,
        externalCallId,
      });
      const recovered = await recoverAcceptedBridgeFailure({
        callSession: existingSession,
        providerPayload: payload,
        failureReason,
        occurredAt,
      });
      if (recovered?.callSession?.id) {
        results.push({
          status: recovered.callSession.status,
          callSessionId: recovered.callSession.id,
          recovered: recovered.callSession.status === "ringing",
        });
        continue;
      }
    }

    const baseSession = await createOrUpdateCallSession({
      provider: provider.id,
      providerCallId,
      externalCallId,
      direction,
      status,
      fromNumber: event?.fromNumber || "",
      toNumber: event?.toNumber || "",
      callerDisplayName: event?.contactName || event?.callerName || "",
      recordingStatus: event?.recordingStatus || "",
      recordingUrl: event?.recordingUrl || "",
      transcriptStatus: event?.transcriptText ? "ready" : "",
      summaryStatus: event?.summaryText ? "ready" : "",
    });

    const session = await updateCallSessionLifecycle({
      callSessionId: baseSession?.id,
      provider: provider.id,
      externalCallId,
      status,
      pbxChannelId: event?.metadata?.channelId || event?.metadata?.raw?.Channel || "",
      bridgeId: event?.metadata?.bridgeId || "",
      failureReason,
      occurredAt,
    }) || baseSession;

    if (session?.id) {
      await createCallEventRecord({
        workspaceId: session.workspaceId || "usatii",
        inboxId: session.inboxId || null,
        phoneNumberId: session.phoneNumberId || "",
        threadId: session.threadId || null,
        callSessionId: session.id,
        callVersion: session.version,
        eventType: status === "active" ? "call.active" : `call.${status}`,
        actorType: "provider",
        surface: "provider",
        providerPayloadJson: payload,
        payloadJson: {
          externalCallId,
          provider: provider.id,
          occurredAt,
        },
        occurredAt,
      });
    }
    results.push({ status, callSessionId: session?.id || null });
  }

  return {
    provider: provider.id,
    eventsProcessed: results.length,
    results,
  };
}

export async function acceptCall({ user, callSessionId, deviceId = null, ringAttemptId = null, surface = "mobile" } = {}) {
  const snapshot = await acceptCallSessionRingAttempt({
    callSessionId,
    userId: user?.id,
    deviceId,
    ringAttemptId,
    surface: normalizeSurface(surface, "mobile"),
  });

  const callSession = snapshot?.callSession;
  const acceptedAttempt = snapshot?.acceptedAttempt;
  if (!callSession?.pbxChannelId) {
    const cancellation = await broadcastRingCancellation({
      callSession,
      acceptedAttempt,
      reason: "answered_elsewhere",
    });
    return {
      ...snapshot,
      cancellation,
    };
  }

  const provider = resolveProviderByName(callSession.provider || DEFAULT_COMMUNICATIONS_PROVIDER);
  if (typeof provider?.answerInboundCall !== "function") {
    const failure = await markAcceptedCallAttemptFailed({
      callSessionId: callSession.id,
      nextStatus: "ringing",
      failureReason: "PBX_BRIDGE_NOT_CONFIGURED",
    });
    const error = new Error("PBX bridge is not configured for inbound call answers.");
    error.code = "ASTERISK_BRIDGE_REQUIRED";
    error.details = failure;
    throw error;
  }

  try {
    const bridgeResponse = await provider.answerInboundCall({
      callSession,
      acceptedAttempt,
      user,
      metadata: {
        surface: normalizeSurface(surface, "mobile"),
        departmentKey: callSession.departmentKey || "",
      },
    });
    const bridgeId = String(
      bridgeResponse?.bridgeId
        || bridgeResponse?.bridge_id
        || bridgeResponse?.id
        || bridgeResponse?.callId
        || "",
    ).trim();
    const connectingSession = await updateCallSessionLifecycle({
      callSessionId: callSession.id,
      status: "connecting",
      bridgeId,
      occurredAt: new Date().toISOString(),
    });
    await createCallEventRecord({
      workspaceId: callSession.workspaceId,
      inboxId: callSession.inboxId,
      threadId: callSession.threadId,
      callSessionId: callSession.id,
      callVersion: connectingSession?.version || callSession.version,
      eventType: "call.bridge_requested",
      actorType: "system",
      surface: "system",
      payloadJson: {
        bridgeId,
        bridgeResponse,
        acceptedByUserId: user?.id || null,
        ringAttemptId: acceptedAttempt?.id || null,
      },
    });

    const cancellation = await broadcastRingCancellation({
      callSession: connectingSession || callSession,
      acceptedAttempt,
      reason: "answered_elsewhere",
    });

    return {
      ...snapshot,
      callSession: connectingSession || snapshot.callSession,
      bridge: bridgeResponse,
      cancellation,
    };
  } catch (error) {
    const failure = await markAcceptedCallAttemptFailed({
      callSessionId: callSession.id,
      nextStatus: "ringing",
      failureReason: String(error?.code || error?.message || "PBX_BRIDGE_FAILED").slice(0, 300),
    });
    const bridgeError = new Error(String(error?.message || "Unable to bridge inbound call."));
    bridgeError.code = String(error?.code || "ASTERISK_BRIDGE_FAILED");
    bridgeError.cause = error;
    bridgeError.details = failure;
    throw bridgeError;
  }
}

export async function declineCall({ user, callSessionId, deviceId = null, ringAttemptId = null, surface = "mobile" } = {}) {
  return declineCallSessionRingAttempt({
    callSessionId,
    userId: user?.id,
    deviceId,
    ringAttemptId,
    surface: normalizeSurface(surface, "mobile"),
  });
}

export async function hangupCall({ user, callSessionId, deviceId = null, surface = "mobile", reason = "hangup" } = {}) {
  const callSession = await getCallSessionById(callSessionId);
  if (!callSession || String(callSession.answeredByUserId || "") !== String(user?.id || "")) {
    const error = new Error("Only the person handling this call can end it.");
    error.code = "CALL_HANGUP_NOT_ALLOWED";
    throw error;
  }
  return endCallSession({
    callSessionId,
    userId: user?.id || null,
    deviceId,
    surface: normalizeSurface(surface, "mobile"),
    reason,
  });
}

export async function sendCallDtmf({ user, callSessionId, deviceId = null, surface = "mobile", digit = "" } = {}) {
  const callSession = await getCallSessionById(callSessionId);
  if (!callSession) {
    const error = new Error("Call session not found.");
    error.code = "CALL_SESSION_NOT_FOUND";
    throw error;
  }

  const normalizedDigit = text(digit, 1);
  if (!/^[0-9*#]$/.test(normalizedDigit)) {
    const error = new Error("A valid DTMF digit is required.");
    error.code = "CALL_DTMF_INVALID";
    throw error;
  }

  const userId = String(user?.id || "");
  const isHandler = userId && String(callSession.answeredByUserId || "") === userId;
  if (!["accepted", "connecting", "active", "held"].includes(String(callSession.status || "")) || !isHandler) {
    const error = new Error("Only the active call handler can send DTMF for this call.");
    error.code = "CALL_DTMF_NOT_ALLOWED";
    throw error;
  }

  await createCallEventRecord({
    workspaceId: callSession.workspaceId || "usatii",
    inboxId: callSession.inboxId || null,
    phoneNumberId: callSession.phoneNumberId || "",
    threadId: callSession.threadId || null,
    callSessionId: callSession.id,
    callVersion: callSession.version,
    eventType: "call.dtmf.sent",
    actorType: "user",
    actorUserId: user?.id || null,
    surface: normalizeSurface(surface, "mobile"),
    deviceId,
    payloadJson: {
      digit: normalizedDigit,
    },
  });

  return getCanonicalCallSnapshot(callSession.id);
}

export async function getCanonicalCallSnapshot(callSessionId) {
  const callSession = await getCallSessionById(callSessionId);
  return callSession ? callSnapshot(callSession, await listRingAttemptsForCall(callSession.id)) : null;
}
