"use client";
import {
  Check,
  Circle,
  Download,
  FileText,
  LoaderCircle,
  TriangleAlert,
} from "lucide-react";
import { stepActivity } from "./AutomationRunProgress";
import styles from "./AutomationsTab.module.css";

export default function AutomationRunSummary({
  run,
  onResults,
  onReview,
  canWrite,
}) {
  const nodes = run.definition?.nodes || [];
  const done = run.status === "succeeded";
  const invoices =
    done && run.mode !== "simulation" && !run.dataExpiredAt
      ? nodes.filter(
          (n) =>
            n.config?.action === "monday_invoice_preview" &&
            Object.hasOwn(run.state.steps?.[n.id] || {}, "pdfUrl"),
        )
      : [];
  const needsReview = run.status === "awaiting_review";
  const failed = run.status === "failed";
  const title = invoices.length
    ? "Your invoice PDF is ready"
    : done
      ? "Run complete"
      : needsReview
        ? "This run needs your review"
        : failed
          ? "The run stopped"
          : {
              running: "Run in progress",
              queued: "Waiting to start",
              waiting: "Waiting to continue",
              retrying: "Retrying a step",
              paused: "Run paused",
              cancelled: "Run cancelled",
            }[run.status] || run.status.replaceAll("_", " ");
  const Mark = invoices.length
    ? FileText
    : done
      ? Check
      : failed || needsReview
        ? TriangleAlert
        : Circle;
  return (
    <section className={styles.runSummary} aria-label="Run progress and output">
      <div
        className={styles.runHeadline}
        data-status={done ? "done" : failed ? "failed" : "active"}
      >
        <span className={styles.runMark}>
          <Mark aria-hidden="true" size={26} />
        </span>
        <div>
          <h2 aria-live="polite">{title}</h2>
          {run.state.progress?.operation==="social" && <p>{run.state.progress.message} {run.state.progress.needsLogin && <a target="_blank" rel="noreferrer" href={'/api/dashboard/automations/social/?browserLogin=1&run='+encodeURIComponent(run.id)}>Open hosted Chrome</a>}</p>}
          <p>
            {invoices.length
              ? "Download the finished file below."
              : run.dataExpiredAt
                ? "Saved results have expired."
                : failed
                  ? run.state.message
                  : run.state.workflowName}
          </p>
        </div>
        <div className={styles.runActions}>
          {invoices.map((n) => (
            <a
              key={n.id}
              className={styles.resultAction}
              download
              href={
                "/api/dashboard/automations/invoice/?" +
                new URLSearchParams({ run: run.id, step: n.id })
              }
            >
              <Download size={19} />
              Download invoice PDF{invoices.length > 1 ? " · " + n.name : ""}
            </a>
          ))}
          {invoices
            .filter((n) => Object.hasOwn(run.state.steps[n.id], "evidenceId"))
            .map((n) => (
              <a
                key={n.id}
                download
                href={
                  "/api/dashboard/automations/invoice/?" +
                  new URLSearchParams({
                    run: run.id,
                    step: n.id,
                    evidence: "1",
                  })
                }
              >
                Payment evidence
              </a>
            ))}
          {done && !invoices.length && !run.dataExpiredAt && (
            <button onClick={onResults}>View run results</button>
          )}
          {needsReview && canWrite && (
            <button onClick={onReview}>Review this step</button>
          )}
        </div>
      </div>
      <ol className={styles.runTimeline} aria-label="Workflow steps">
        {nodes.map((node) => {
          const step = stepActivity(run, node);
          const Icon =
            step.status === "succeeded"
              ? Check
              : step.status === "failed"
                ? TriangleAlert
                : step.status === "working"
                  ? LoaderCircle
                  : Circle;
          return (
            <li key={node.id} data-status={step.status}>
              <Icon aria-hidden="true" size={17} />
              <span>{node.name}</span>
              <small>
                {step.label}
                {step.detail ? " · " + step.detail : ""}
              </small>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
