"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useEffectEvent } from "./useEffectEvent";
import { motion, useMotionValue, useReducedMotion } from "framer-motion";
import { useBrowserSoftphone } from "./communications/useBrowserSoftphone";
import { OM_TEST_DIAL } from "@/lib/workflow-platform/om-test-dial";
import styles from "./OmCallStation.module.css";

async function json(url, body) {
  const response = await fetch(url, body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : { cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "Call request failed.");
  return data;
}

async function saveRecording(callId, blob) {
  if (!callId) throw Error("Calls did not return a recording destination.");
  const endpoint = "/api/dashboard/communications/calls/" + encodeURIComponent(callId) + "/recording";
  const type = blob.type.split(";")[0];
  const upload = await json(endpoint, { action: "prepare", type });
  if (upload.saved) return;
  const response = await fetch(upload.url, { method: "PUT", headers: { "Content-Type": type }, body: blob });
  if (!response.ok) throw Error("Recording upload failed.");
  await json(endpoint, { action: "complete", type });
}

export default function OmCallBar({ onBusy, onMiss, onClose, authorizeDial, recordDial, onPhase }) {
  const [config, setConfig] = useState(null);
  const [error, setError] = useState("");
  const [devices, setDevices] = useState([]);
  const [mic, setMic] = useState("");
  const [ended, setEnded] = useState(false);
  const [recording, setRecording] = useState("");
  const [blob, setBlob] = useState(null);
  const [callId, setCallId] = useState("");
  const [sending, setSending] = useState(false);
  const [opening, setOpening] = useState(false);
  const initiated = useRef(false);
  const alive = useRef(false);
  const recorder = useRef(null);
  const mixer = useRef(null);
  const changedTrack = useRef(null);
  const level = useMotionValue(0);
  const reduced = useReducedMotion();
  const phone = useBrowserSoftphone({
    enabled: Boolean(config?.permissions?.canWrite),
    provider: config?.provider, currentUser: config?.currentUser, selectedInboxId: config?.defaultInbox?.id,
    onCallEvent(event) {
      if (event.type === "ended" && event.call?.direction === "outbound") {
        if (recorder.current?.state === "recording") recorder.current.stop();
        changedTrack.current?.stop();
        if (event.call.noAnswer) onMiss();
        setEnded(true);
      }
    },
  });
  const recordingEnabled = config?.provider?.callCenterConfig?.recordingEnabled !== false &&
    config?.defaultInbox?.callSettings?.recordingEnabled !== false;
  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();
    async function list() {
      const inputs = await navigator.mediaDevices?.enumerateDevices();
      if (!controller.signal.aborted) setDevices((inputs || []).filter(d => d.kind === "audioinput"));
    }
    list().catch(() => {});
    navigator.mediaDevices?.addEventListener("devicechange", list);
    json("/api/dashboard/communications/bootstrap?mode=softphone").then(data => {
      if (controller.signal.aborted) return;
      setConfig(data);
      if (!data.permissions?.canWrite || !data.provider?.supportsBrowserSoftphone || !data.provider?.softphone?.canOriginateFromServer)
        setError("Your Calls account needs outbound browser calling enabled.");
    }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => {
      alive.current = false;
      controller.abort();
      navigator.mediaDevices?.removeEventListener("devicechange", list);
      changedTrack.current?.stop();
    };
  }, []);

  async function dial() {
    if (initiated.current || !config?.provider?.softphone?.canOriginateFromServer) return;
    initiated.current = true;
    setOpening(true);
    setError("");
    try {
      const probe = await navigator.mediaDevices.getUserMedia({ audio: mic ? { deviceId: { exact: mic } } : true });
      probe.getTracks().forEach(track => track.stop());
      const inputs = await navigator.mediaDevices.enumerateDevices();
      if (!alive.current) return;
      setDevices(inputs.filter(d => d.kind === "audioinput"));
      const params = new URLSearchParams({ phone: OM_TEST_DIAL.number, name: OM_TEST_DIAL.name, createThread: "true", inboxId: config.defaultInbox.id });
      const {contact, thread} = await json("/api/dashboard/communications/provider/caller-context?" + params);
      if (!alive.current) return;
      await authorizeDial();
      if (!alive.current) return;
      const result = await phone.originateDashboardCall({ contact: { ...contact, phoneE164: OM_TEST_DIAL.number }, source: "om_queue_test", thread, inboxId: config.defaultInbox.id });
      if (alive.current) setCallId(result.call?.id || "");
      await recordDial();
    } catch (e) { if (alive.current) setError(e.message); }
    finally { if (alive.current) setOpening(false); }
  }
  const startWhenReady = useEffectEvent(dial);
  useEffect(() => {
    if (phone.isReadyToOriginate) void startWhenReady();
  }, [phone.isReadyToOriginate]);

  const peer = phone.activeCall?.direction === "outbound" ? phone.peerConnection : null;
  useEffect(() => {
    if (!peer) return;
    const context = new AudioContext();
    const mix = context.createMediaStreamDestination();
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    function connect(track) {
      if (!track || track.kind !== "audio") return;
      const source = context.createMediaStreamSource(new MediaStream([track]));
      source.connect(mix);
      source.connect(analyser);
      return source;
    }
    const input = peer.getSenders().find(sender => sender.track?.kind === "audio");
    mixer.current = { source: connect(input?.track), connect };
    peer.getReceivers().forEach(receiver => connect(receiver.track));
    const onTrack = event => connect(event.track);
    peer.addEventListener("track", onTrack);
    context.resume().catch(e => setError(e.message));
    const samples = new Uint8Array(analyser.fftSize);
    const meter = setInterval(() => {
      analyser.getByteTimeDomainData(samples);
      level.set(Math.min(1, Math.max(...samples.map(v => Math.abs(v - 128))) / 42));
    }, 80);
    if (recordingEnabled) {
      try {
        const mimeType = ["audio/webm;codecs=opus","audio/mp4"].find(t => MediaRecorder.isTypeSupported(t));
        const capture = new MediaRecorder(mix.stream, { mimeType });
        const chunks = [];
        capture.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
        capture.onstop = () => {
          setBlob(new Blob(chunks, { type: capture.mimeType }));
          setRecording("Saving recording…");
        };
        capture.start(1000);
        recorder.current = capture;
        setRecording("Recording");
      } catch (e) { setError("Recording unavailable: " + e.message); }
    }
    return () => {
      if (recorder.current?.state === "recording") recorder.current.stop();
      peer.removeEventListener("track", onTrack);
      clearInterval(meter);
      level.set(0);
      mixer.current = null;
      void context.close();
    };
  }, [peer, recordingEnabled, level]);

  async function changeMic(value) {
    try {
      if (peer) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: value ? { deviceId: { exact: value } } : true });
        const track = stream.getAudioTracks()[0];
        const sender = peer.getSenders().find(s => s.track?.kind === "audio");
        const old = sender?.track;
        try { await sender.replaceTrack(track); }
        catch (e) { track.stop(); throw e; }
        track.enabled = !phone.isMuted;
        old?.stop();
        changedTrack.current = track;
        if (mixer.current) {
          mixer.current.source?.disconnect();
          mixer.current.source = mixer.current.connect(track);
        }
      }
      setMic(value);
    } catch (e) { setError(e.message); }
  }

  const upload = useCallback(async () => {
    setSending(true);
    try {
      await saveRecording(callId, blob);
      setBlob(null);
      setRecording("Recording saved to Calls");
      setError("");
    } catch (e) { setRecording("Recording upload failed"); setError(e.message); }
    finally { setSending(false); }
  }, [blob, callId]);
  useEffect(() => { if (blob && callId) void upload(); }, [blob, callId, upload]);
  const suggestMiss = useEffectEvent(onMiss);
  useEffect(() => {
    if (!ended || !callId) return;
    let cancelled = false;
    let timer;
    async function check(attempt = 0) {
      try {
        const {call} = await json("/api/dashboard/communications/calls/" + encodeURIComponent(callId));
        if (cancelled) return;
        if (["missed","no_answer","voicemail"].includes(call.status) || call.callType === "voicemail") { suggestMiss(); return; }
      } catch { /* A manual disposition remains available. */ }
      if (!cancelled && attempt < 5) timer = setTimeout(() => check(attempt + 1), 2000);
    }
    void check();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [ended, callId]);
  const missingRecord = Boolean(blob && !callId && !opening);
  const active = Boolean((!ended && phone.outboundCall) || peer || opening);
  const phase = ended ? "Wrap-up" : error || phone.errorMessage ? "Call unavailable" : peer ? "Connected" : callId || phone.outboundCall ? "Dialing" : "Preparing call";
  useEffect(() => { onPhase(phase); }, [onPhase, phase]);
  const locked = (!ended && !error && !phone.errorMessage) || active || sending || Boolean(blob) || recording === "Recording" || recording === "Saving recording…";
  useEffect(() => { onBusy(locked); }, [locked, onBusy]);
  return <motion.div className={styles.callBar} initial={reduced ? false : {opacity:0,y:-6}} animate={{opacity:1,y:0}} aria-label="Lead call controls">
    <audio autoPlay playsInline ref={phone.remoteAudioRef} />
    <span role="status">{ended ? "Call ended" : phone.statusLabel || "Connecting"}{recording && " · " + recording}</span>
    <span className={styles.meter} aria-label="Speech level"><motion.i style={{scaleX:level}} /></span>
    <label>Microphone <select value={mic} onChange={e => changeMic(e.target.value)}>
      <option value="">System default</option>
      {devices.filter(d => d.deviceId && d.deviceId !== "default").map((d,i) => <option key={d.deviceId} value={d.deviceId}>{d.label || "Microphone " + (i+1)}</option>)}
    </select></label>
    {error && !ended && !active && phone.isReadyToOriginate && <button className="work-flow-tool" onClick={() => { initiated.current = false; void dial(); }}>Try call again</button>}
    {phone.ringingCall?.direction === "outbound" && <button className="work-flow-primary" onClick={() => phone.answerCall(mic)}>Connect audio</button>}
    {peer && <button className="work-flow-tool" onClick={phone.toggleMute}>{phone.isMuted ? "Unmute" : "Mute"}</button>}
    {(peer || phone.ringingCall?.direction === "outbound") && <button className="work-flow-tool" onClick={peer ? phone.hangupCall : phone.rejectCall}>Hang up</button>}
    {blob && !sending && callId && <button className="work-flow-tool" onClick={upload}>Retry recording upload</button>}
    {!active && !sending && (missingRecord || (recording !== "Recording" && recording !== "Saving recording…")) && <button className="work-flow-tool" onClick={onClose}>{blob ? "Discard unsaved recording" : "Close"}</button>}
    {missingRecord && <span role="alert">Calls did not return a record for this recording.</span>}
    {(error || phone.errorMessage) && <span role="alert">{error || phone.errorMessage}</span>}
  </motion.div>;
}
