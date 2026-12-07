"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, ChevronDown, X } from "lucide-react";
import { completedGuideSteps } from "@/lib/guide-progress";
import { writeGuideWork } from "@/lib/guide-progress-client";
import styles from "./Docs.module.css";

const normalize = value => String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
const visible = node => Boolean(node?.isConnected && node.getClientRects().length && !node.closest('[hidden], [inert], [aria-hidden="true"]') && getComputedStyle(node).visibility !== "hidden" && ![...ancestors(node)].some(parent => parent.tagName === "DETAILS" && !parent.open && !parent.querySelector("summary")?.contains(node)));
function* ancestors(node) { for (let parent = node.parentElement; parent; parent = parent.parentElement) yield parent; }
export function findGuideTarget(step, root = document) {
  if (!step.label) return root.querySelector("[data-guide-workspace]");
  const nodes = root.querySelectorAll(step.kind === "field" ? "input, textarea, select" : "button, a, summary, [role=tab]");
  return [...nodes].find(node => {
    if (node.closest("#operational-guide") || !visible(node)) return false;
    const labels = [node.getAttribute("aria-label"), node.getAttribute("placeholder"), node.getAttribute("title")];
    if (step.kind === "field") labels.push(...[...(node.labels || [])].map(label => label.textContent));
    else labels.push(node.textContent);
    return labels.some(label => normalize(label) === normalize(step.label));
  }) || null;
}

export function LiveOperationalGuide({ guide, activeTab, onNavigate, onClose, onViewProgress }) {
  const [index, setIndex] = useState(0);
  const [anchor, setAnchor] = useState(null);
  const [ready, setReady] = useState(false);
  const [position, setPosition] = useState({ right: 16, bottom: 16 });
  const [finished, setFinished] = useState(false);
  const [restored, setRestored] = useState(false);
  const [saveState, setSaveState] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState([]);
  const [loadError, setLoadError] = useState(false);
  const [failedStep, setFailedStep] = useState(null);
  const busy = useRef(false);
  const tip = useRef(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/dashboard/guides", { cache: "no-store" }).then(r => { if (!r.ok) throw new Error(); return r.json(); }).then(data => {
      const record = data.records.find(r => r.guide_id === guide.id && r.user_id === data.userId);
      if (!cancelled && record) {
        const steps = completedGuideSteps(record, guide);
        setCompleted(steps); setFinished(steps.length === guide.steps.length);
        setIndex(Math.max(0, guide.steps.findIndex((_, i) => !steps.includes(i))));
      }
    }).catch(() => { if (!cancelled) { setLoadError(true); setSaveState("Progress could not be loaded. Reopen the guide to retry."); } }).finally(() => { if (!cancelled) setRestored(true); });
    return () => { cancelled = true; };
  }, [guide]);

  const completeStep = useCallback(async (stepIndex = index, checked = true) => {
    if (busy.current || !restored || loadError) return;
    busy.current = true; setSubmitting(true); setSaveState(""); setFailedStep(null);
    try {
      const record = await writeGuideWork({ action: "step", guideId: guide.id, stepIndex, completed: checked });
      const next = Array.isArray(record?.completed_steps) ? completedGuideSteps(record, guide) :
        checked ? [...new Set([...completed, stepIndex])] : completed.filter(i => i !== stepIndex);
      setCompleted(next); setFinished(next.length === guide.steps.length);
      if (!checked) setIndex(stepIndex);
      if (checked && stepIndex === index && next.length !== guide.steps.length) {
        const remaining = guide.steps.findIndex((_, i) => i > stepIndex && !next.includes(i));
        setIndex(remaining >= 0 ? remaining : guide.steps.findIndex((_, i) => !next.includes(i)));
      }
    } catch (error) { setSaveState(error.message); setFailedStep({ stepIndex, checked }); }
    finally { busy.current = false; setSubmitting(false); }
  }, [index, restored, loadError, guide, completed]);
  const percent = Math.round(completed.length / guide.steps.length * 100);
  const step = guide.steps[index];
  const inWorkspace = activeTab === guide.tab;

  useEffect(() => {
    const previous = document.activeElement;
    const escape = event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); } };
    document.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("keydown", escape, true); if (previous?.isConnected) previous.focus({ preventScroll: true }); };
  }, [onClose]);

  useEffect(() => {
    if (finished || !restored || loadError) return;
    let current, frame, seen = false;
    function clean() {
      if (!current) return;
      current.removeAttribute("data-operational-guide-active");
      current.classList.remove(styles.activeTarget);
      const ids = (current.getAttribute("aria-describedby") || "").split(/\s+/).filter(id => id && id !== "operational-guide-instruction");
      if (ids.length) current.setAttribute("aria-describedby", ids.join(" ")); else current.removeAttribute("aria-describedby");
    }
    function update() {
      const node = inWorkspace ? findGuideTarget(step) : null;
      if (node !== current) {
        clean(); current = node;
        if (node && step.label) {
          node.setAttribute("data-operational-guide-active", "true");
          node.classList.add(styles.activeTarget);
          node.setAttribute("aria-describedby", `${node.getAttribute("aria-describedby") || ""} operational-guide-instruction`.trim());
          node.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "instant" });
        }
      }
      if (node) seen = true;
      setAnchor(node);
      const disabled = node?.matches(":disabled") || node?.getAttribute("aria-disabled") === "true";
      setReady(Boolean(inWorkspace && !disabled && (step.kind === "work" ? seen : step.kind === "field" && node && String(node.value || "").trim() && node.validity?.valid !== false)));
      const viewport = window.visualViewport;
      const left = viewport?.offsetLeft || 0, top = viewport?.offsetTop || 0;
      const width = viewport?.width || window.innerWidth, height = viewport?.height || window.innerHeight;
      const box = tip.current?.getBoundingClientRect();
      if (!box) return;
      const rect = step.label && node?.getBoundingClientRect();
      const x = rect ? Math.max(left + 12, Math.min(rect.left, left + width - box.width - 12)) : left + width - box.width - 16;
      const y = rect ? (rect.top - box.height - 12 >= top + 12 ? rect.top - box.height - 12 : rect.bottom + 12) : top + height - box.height - 16;
      const next = { left: Math.max(left + 12, x), top: Math.max(top + 12, Math.min(y, top + height - box.height - 12)) };
      setPosition(old => old.left === next.left && old.top === next.top ? old : next);
    }
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(update); };
    function activate(event) {
      if (event.target.closest?.("#operational-guide")) return;
      if (event.type === "click" && step.kind === "action" && current && (current === event.target || current.contains(event.target)) && !current.matches(":disabled") && current.getAttribute("aria-disabled") !== "true") {
        if (!busy.current) void completeStep();
      }
      schedule();
    }
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "aria-disabled", "hidden", "open", "aria-expanded", "aria-hidden"] });
    const resize = new ResizeObserver(schedule);
    if (tip.current) resize.observe(tip.current);
    for (const event of ["click", "input", "change"]) document.addEventListener(event, activate, true);
    window.addEventListener("scroll", schedule, true); window.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("resize", schedule); window.visualViewport?.addEventListener("scroll", schedule);
    update();
    return () => {
      clean(); cancelAnimationFrame(frame); observer.disconnect(); resize.disconnect();
      for (const event of ["click", "input", "change"]) document.removeEventListener(event, activate, true);
      window.removeEventListener("scroll", schedule, true); window.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("resize", schedule); window.visualViewport?.removeEventListener("scroll", schedule);
    };
  }, [step, guide, inWorkspace, finished, restored, loadError, completeStep]);

  return createPortal(<aside id="operational-guide" ref={tip} className={styles.tip} style={position} role="region" aria-label="On-screen task guide">
    <h2>{guide.title}</h2><button className={styles.close} aria-label="Exit guide" onClick={onClose}><X size={18}/></button>
    {saveState && <p role="alert">{saveState}{failedStep && <button className={styles.textButton} disabled={submitting} onClick={() => completeStep(failedStep.stepIndex, failedStep.checked)}> Retry saving</button>}</p>}
    <p className={styles.progress}>{finished ? "Guide complete" : `Step ${index + 1} of ${guide.steps.length}`} · {percent}%</p>
    <div className={styles.progressTrack} role="progressbar" aria-label="Guide completion" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><span style={{ width: `${percent}%` }}/></div>
    {finished ? <><p className={styles.guideCelebration}><CheckCircle2 size={24} aria-hidden="true"/>Every step complete. You earned {guide.steps.length * 10 + 50} XP!</p><div className={styles.actions}><button onClick={() => { setFinished(false); setIndex(0); }}>Revisit steps</button>{onViewProgress && <button onClick={onViewProgress}>View progress</button>}<button onClick={onClose}>Close</button></div></> : !restored ? <p role="status">Loading your progress…</p> : loadError ? null : <>
      <p id="operational-guide-instruction" aria-live="polite">{step.text}</p>
      {!inWorkspace ? <><p className={styles.hint}>Your place is kept. Return to the task workspace to continue.</p><button className={styles.return} onClick={() => onNavigate(guide.tab)}>Return to task</button></> : !anchor && !(ready && step.kind === "work") ? <p className={styles.hint} role="status">{step.label ? `Find “${step.label}” in the selected record or section. If it is unavailable, check the required record, access, and loading errors. You can go back or exit without losing your work.` : "Waiting for the task workspace to load."}</p> : <p className={styles.hint}>{step.kind === "action" ? "Use the highlighted control to continue." : step.kind === "field" ? "Fill in the highlighted field, then choose Next." : "Complete the step in the workspace, then choose Next."}</p>}
      <div className={styles.actions}><button disabled={index === 0 || submitting} onClick={() => setIndex(value => value - 1)}>Back</button><button disabled={!ready || submitting || !restored || loadError} onClick={() => completeStep()}>{index === guide.steps.length - 1 ? "Finish guide" : "Next"}</button></div>
    </>}
    <details className={styles.checklist}><summary><span>Checklist · {completed.length} of {guide.steps.length}</span><ChevronDown size={16} aria-hidden="true"/></summary>
      <ol>{guide.steps.map((item, i) => <li key={i} className={i === index && !finished ? styles.currentStep : undefined}>
        <label><input type="checkbox" aria-label={`Step ${i + 1}: ${item.label || item.text}`} checked={completed.includes(i)} disabled={submitting || !restored || loadError || (!completed.includes(i) && (i !== index || !ready))} onChange={event => completeStep(i, event.target.checked)}/><span>{item.text}</span></label>
      </li>)}</ol>
    </details>
  </aside>, anchor?.closest("dialog[open]") || document.body);
}
