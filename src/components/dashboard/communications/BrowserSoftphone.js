"use client";

import {
  LoaderCircle,
  Mic,
  MicOff,
  Pause,
  Phone,
  PhoneIncoming,
  PhoneOff,
  Play,
} from "lucide-react";
import { formatDuration } from "@/components/dashboard/communications/ui";

function badgeClassForPhase(phase) {
  if (phase === "registered") return "border-emerald-300 bg-emerald-50 text-emerald-700";
  if (phase === "incoming" || phase === "outgoing" || phase === "in_call") {
    return "border-blue-300 bg-blue-50 text-blue-700";
  }
  if (phase === "connecting") return "border-amber-300 bg-amber-50 text-amber-700";
  return "border-slate-300 bg-slate-100 text-slate-700";
}

export function BrowserSoftphone({ softphone = null }) {
  if (!softphone?.visible) return null;

  const ringingCall = softphone.ringingCall || null;
  const activeCall = softphone.activeCall || null;
  const currentCallLabel = softphone.currentCallLabel || "No active call";
  const currentCallPhone = softphone.currentCallPhone || "";
  const ringingLabel = ringingCall?.contact?.name || ringingCall?.contactName || "Unknown caller";
  const ringingPhone = ringingCall?.fromNumber || ringingCall?.toNumber || ringingCall?.contact?.phone || "";
  const isOutboundBridge = ringingCall?.direction === "outbound";
  const isNewContact = Boolean(ringingCall?.isNewContact);

  return (
    <>
      {ringingCall ? (
        <div className="fixed bottom-40 right-4 z-50 w-[min(92vw,24rem)] rounded-2xl border border-blue-200 bg-white p-4 shadow-[0_20px_60px_rgba(15,23,42,0.18)]">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-blue-700">
                <PhoneIncoming className="h-3 w-3" />
                {isOutboundBridge ? "Connect call" : "Incoming call"}
              </p>
              {isNewContact ? (
                <p className="mt-1 inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-emerald-700">
                  New contact
                </p>
              ) : null}
              <p className="text-base font-semibold text-slate-900">{ringingLabel}</p>
              <p className="text-sm text-slate-500">{ringingPhone || "Unknown number"}</p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => softphone.answerCall()}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-500"
            >
              <Phone className="h-4 w-4" />
              Answer
            </button>
            <button
              type="button"
              onClick={() => softphone.rejectCall()}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 hover:border-slate-300"
            >
              <PhoneOff className="h-4 w-4" />
              {isOutboundBridge ? "Cancel" : "Reject"}
            </button>
            <button
              type="button"
              onClick={() => softphone.openCallContext(ringingCall)}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 hover:border-slate-300"
            >
              {isNewContact ? "Save caller as contact" : "Open contact"}
            </button>
          </div>
        </div>
      ) : null}

      <div className="fixed bottom-4 right-4 z-40 w-[min(92vw,24rem)] rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_20px_60px_rgba(15,23,42,0.18)]">
        <audio ref={softphone.remoteAudioRef} className="hidden" autoPlay playsInline />

        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-slate-900">Browser phone</p>
            <p className="text-xs text-slate-500">Extension {softphone.extension || "unassigned"}</p>
          </div>
          <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${badgeClassForPhase(softphone.phase)}`}>
            {softphone.statusLabel}
          </span>
        </div>

        <div className="mt-3 space-y-1">
          <p className="text-sm font-semibold text-slate-900">{currentCallLabel}</p>
          <p className="text-xs text-slate-500">
            {softphone.phase === "in_call"
              ? `${formatDuration(softphone.callDurationSeconds)}${currentCallPhone ? ` · ${currentCallPhone}` : ""}`
              : softphone.phase === "outgoing" && !ringingCall
                ? `Waiting for your extension to ring${currentCallPhone ? ` · ${currentCallPhone}` : ""}`
                : currentCallPhone || "Ready for inbound and click-to-call traffic"}
          </p>
        </div>

        {softphone.errorMessage ? (
          <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {softphone.errorMessage}
          </p>
        ) : null}

        <div className="mt-4 flex flex-wrap gap-2">
          {softphone.phase === "connecting" ? (
            <span className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700">
              <LoaderCircle className="h-4 w-4 animate-spin" />
              Connecting
            </span>
          ) : null}

          {activeCall ? (
            <>
              <button
                type="button"
                onClick={() => softphone.toggleMute()}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 hover:border-slate-300"
              >
                {softphone.isMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                {softphone.isMuted ? "Unmute" : "Mute"}
              </button>
              <button
                type="button"
                onClick={() => softphone.toggleHold()}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 hover:border-slate-300"
              >
                {softphone.isHeld ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                {softphone.isHeld ? "Resume" : "Hold"}
              </button>
              <button
                type="button"
                onClick={() => softphone.hangupCall()}
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-500"
              >
                <PhoneOff className="h-4 w-4" />
                Hang up
              </button>
              <button
                type="button"
                onClick={() => softphone.openCallContext(activeCall)}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 hover:border-slate-300"
              >
                {activeCall?.isNewContact ? "Save caller as contact" : "Open contact"}
              </button>
            </>
          ) : null}
        </div>
      </div>
    </>
  );
}
