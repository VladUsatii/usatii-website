"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { useCallback, useEffect, useState } from "react";

function statusTone(status) {
  const normalized = String(status || "").toLowerCase();
  if (normalized === "overdue") return "bg-rose-100/85 text-rose-700";
  if (normalized === "due") return "bg-amber-100/85 text-amber-700";
  if (normalized === "completed late") return "bg-orange-100/85 text-orange-700";
  if (normalized === "completed") return "bg-emerald-100/85 text-emerald-700";
  if (normalized === "in progress") return "bg-indigo-100/85 text-indigo-700";
  return "bg-slate-200/80 text-slate-700";
}

export function LearningAssignmentsTab({ showPmPlaybook = false }) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [items, setItems] = useState([]);
  const [restartingAssignmentId, setRestartingAssignmentId] = useState("");

  const loadAssignments = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const response = await fetch("/api/dashboard/learning/assignments", {
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(String(data?.error || "Unable to load assigned courses."));
      }

      setItems(Array.isArray(data?.items) ? data.items : []);
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to load assigned courses."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAssignments();
  }, [loadAssignments]);

  const restartAssignment = useCallback(async (assignmentId) => {
    const normalizedAssignmentId = String(assignmentId || "").trim();
    if (!normalizedAssignmentId || restartingAssignmentId) return;

    const confirmed = window.confirm(
      "Restart this course?\n\nThis resets all lesson progress, quiz attempts, and completion history for this assignment.",
    );
    if (!confirmed) return;

    setRestartingAssignmentId(normalizedAssignmentId);
    setError("");

    try {
      const response = await fetch(`/api/dashboard/learning/assignments/${normalizedAssignmentId}/restart`, {
        method: "POST",
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(String(data?.error || "Unable to restart course."));
      }

      await loadAssignments();
      router.push(`/dashboard/learning/${normalizedAssignmentId}`);
    } catch (restartError) {
      setError(String(restartError?.message || "Unable to restart course."));
    } finally {
      setRestartingAssignmentId("");
    }
  }, [loadAssignments, restartingAssignmentId, router]);

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      className="space-y-4 rounded-2xl bg-neutral-100/60 p-4 sm:p-5"
    >
      {/* <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-brand type-h2 text-2xl text-slate-900">ACADEMY</h2>
          <p className="mt-1 text-sm text-slate-600">
            Complete assigned courses in sequence. Lessons unlock after required video, quiz, and page-review steps.
          </p>
        </div>
        <button
          type="button"
          onClick={loadAssignments}
          className="h-9 rounded-full bg-white/90 px-3.5 text-xs font-semibold uppercase tracking-[0.08em] text-slate-700 ring-1 ring-slate-300/60 transition hover:bg-white"
        >
          Refresh
        </button>
      </header> */}

      {showPmPlaybook && (
        <Link href="/dashboard/learning/pm-playbook" className="flex items-center justify-between gap-4 rounded-xl bg-white px-4 py-4 text-sm shadow-sm hover:bg-amber-50">
          <strong>Project Manager SOP Playbook</strong><span>Open guide →</span>
        </Link>
      )}
      {loading ? <p className="text-sm text-slate-600">Loading assigned courses...</p> : null}
      {error ? <p className="text-sm text-rose-700">{error}</p> : null}

      {!loading && !error ? (
        items.length === 0 ? (
          <div className="rounded-xl bg-white/75 px-3 py-4 text-sm text-slate-600 ring-1 ring-slate-200/70">
            No assigned courses yet.
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {items.map((item) => {
              const statusLabel = String(item?.metrics?.displayStatus || "Assigned");
              const progressLabel = `${Number(item?.metrics?.completedLessons || 0)}/${Number(item?.metrics?.lessonCount || 0)} lessons`;

              return (
                <article key={item.id} className="overflow-hidden rounded-2xl bg-white/75 ring-1 ring-slate-200/70">
                  {item?.course?.imageUrl ? (
                    <div className="aspect-[16/6] overflow-hidden bg-slate-100">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={item.course.imageUrl} alt={item.course.imageAlt || ""} className="h-full w-full object-cover" />
                    </div>
                  ) : null}
                  <div className="space-y-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold text-slate-900">{item?.course?.title || "Course"}</h3>
                      <p className="mt-1 text-xs text-slate-600">Version {Number(item?.version?.versionNumber || 0)}</p>
                    </div>
                    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] uppercase tracking-[0.09em] ${statusTone(statusLabel)}`}>
                      {statusLabel}
                    </span>
                  </div>

                  <p className="text-sm text-slate-600">{item?.course?.description || "No description provided."}</p>

                  <div className="grid gap-2 text-xs text-slate-700 sm:grid-cols-2">
                    <div className="rounded-xl bg-slate-900/[0.04] px-3 py-2">
                      <p className="uppercase tracking-[0.08em] text-[10px] text-slate-500">Progress</p>
                      <p className="mt-1 font-semibold text-slate-900">{progressLabel}</p>
                    </div>
                    <div className="rounded-xl bg-slate-900/[0.04] px-3 py-2">
                      <p className="uppercase tracking-[0.08em] text-[10px] text-slate-500">Due Date</p>
                      <p className="mt-1 font-semibold text-slate-900">{item?.dueDate || "-"}</p>
                    </div>
                    <div className="rounded-xl bg-slate-900/[0.04] px-3 py-2">
                      <p className="uppercase tracking-[0.08em] text-[10px] text-slate-500">Quiz Avg</p>
                      <p className="mt-1 font-semibold text-slate-900">{Number(item?.metrics?.quizComponent || 0).toFixed(2)}</p>
                    </div>
                    <div className="rounded-xl bg-slate-900/[0.04] px-3 py-2">
                      <p className="uppercase tracking-[0.08em] text-[10px] text-slate-500">Time Spent</p>
                      <p className="mt-1 font-semibold text-slate-900">{Math.round(Number(item?.totalTimeSpentSeconds || 0) / 60)} min</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/dashboard/learning/${item.id}`}
                      className="inline-flex min-h-10 items-center rounded-full bg-[#D1B064] px-3.5 text-sm font-semibold text-black transition hover:bg-[#D1B064]/90"
                    >
                      Open Course
                    </Link>
                    <button
                      type="button"
                      onClick={() => restartAssignment(item.id)}
                      disabled={Boolean(restartingAssignmentId)}
                      className="inline-flex min-h-10 items-center rounded-full border border-slate-300/80 bg-white px-3.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {restartingAssignmentId === String(item.id) ? "Restarting..." : "Restart Course"}
                    </button>
                  </div>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : null}
    </motion.section>
  );
}
