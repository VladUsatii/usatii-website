"use client";

import { Phone, X } from "lucide-react";

export function DialerModal({
  open = false,
  contact = null,
  thread = null,
  provider = null,
  canWrite = false,
  originLoading = false,
  softphoneReady = false,
  softphoneStatusLabel = "Offline",
  callerIdLabel = "",
  onClose = null,
  onLogCall = null,
  onOriginateCall = null,
}) {
  if (!open) return null;

  const phone = contact?.phone || contact?.phoneE164 || "";
  const providerIsManual = Boolean(provider?.isManual);
  const supportsVoiceDial = Boolean(provider?.supportsVoiceDial);
  const supportsBrowserSoftphone = Boolean(provider?.supportsBrowserSoftphone);
  const softphoneConfig = provider?.softphone || {};
  const canOriginateFromServer = Boolean(softphoneConfig?.canOriginateFromServer && supportsBrowserSoftphone);
  const configurationError = String(softphoneConfig?.configurationError || "").trim();

  function handleDial() {
    if (!phone) return;
    window.location.href = `tel:${phone}`;
  }

  async function handleOriginate() {
    if (!canWrite || originLoading) return;
    const ok = await onOriginateCall?.(contact, thread);
    if (ok !== false) {
      onClose?.();
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-md space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
        <header className="flex items-center justify-between">
          <h3 className="text-lg font-semibold text-slate-900">Place call</h3>
          <button
            type="button"
            onClick={() => onClose?.()}
            className="rounded-lg border border-slate-200 bg-slate-50 p-1.5 text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <p className="text-sm text-slate-600">
          Calling <span className="font-semibold text-slate-900">{contact?.name || "Contact"}</span>
        </p>
        <p className="text-xl font-semibold text-slate-900">{phone || "No phone number"}</p>
        {callerIdLabel ? (
          <p className="text-sm text-slate-600">
            Calling from Rebuildit: <span className="font-semibold text-slate-900">{callerIdLabel}</span>
          </p>
        ) : null}

        {providerIsManual ? (
          <p className="text-sm text-amber-700">Manual provider mode: this opens your device dialer. Log the call after it ends.</p>
        ) : supportsVoiceDial ? (
          <p className="text-sm text-slate-600">
            Dashboard calling uses the embedded browser phone
            {softphoneConfig?.extension ? ` (extension ${softphoneConfig.extension})` : ""}.
            Browser phone status: <span className="font-semibold text-slate-900">{softphoneStatusLabel}</span>.
          </p>
        ) : (
          <p className="text-sm text-slate-600">No direct call bridge is configured for this inbox yet.</p>
        )}

        <div className="flex flex-wrap gap-2">
          {supportsVoiceDial && canOriginateFromServer ? (
            <button
              type="button"
              disabled={!canWrite || originLoading || !softphoneReady}
              onClick={handleOriginate}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white disabled:bg-slate-300"
            >
              <Phone className="h-4 w-4" />
              {originLoading ? "Starting call…" : "Call from dashboard"}
            </button>
          ) : null}

          <button
            type="button"
            disabled={!phone}
            onClick={handleDial}
            className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 disabled:opacity-50"
          >
            <Phone className="h-4 w-4" />
            Use device dialer
          </button>

          <button
            type="button"
            onClick={() => onLogCall?.(contact)}
            className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900"
          >
            Log call manually
          </button>
        </div>

        {supportsVoiceDial && canOriginateFromServer && !softphoneReady ? (
          <p className="text-xs text-amber-700">
            {configurationError || "The embedded browser phone needs to be registered before dashboard calls can start."}
          </p>
        ) : null}
        {supportsVoiceDial && !canOriginateFromServer ? (
          <p className="text-xs text-amber-700">No PBX bridge or SIP trunk path is configured for dashboard-originated outbound calls.</p>
        ) : null}
      </div>
    </div>
  );
}
