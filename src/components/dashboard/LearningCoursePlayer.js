"use client";
import DateInput from "@/components/ui/DateTimeSelector";


import Link from "next/link";
import { Check, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

let youtubeApiPromise = null;

function loadYouTubeIframeApi() {
  if (typeof window === "undefined") return Promise.reject(new Error("YouTube API can only load in browser."));
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if (youtubeApiPromise) return youtubeApiPromise;

  youtubeApiPromise = new Promise((resolve) => {
    const existingScript = document.querySelector("script[data-youtube-iframe-api='true']");

    window.onYouTubeIframeAPIReady = () => {
      resolve(window.YT);
    };

    if (!existingScript) {
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.dataset.youtubeIframeApi = "true";
      document.head.appendChild(script);
    }
  });

  return youtubeApiPromise;
}

function statusTone(status) {
  const normalized = String(status || "").toLowerCase();
  if (normalized === "completed") return "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200";
  if (normalized === "in_progress") return "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200";
  if (normalized === "available") return "bg-[#D1B064]/15 text-[#8b6f2c] ring-1 ring-[#D1B064]/25";
  return "bg-slate-100 text-slate-500 ring-1 ring-slate-200";
}

function buildSubmissionAnswers(answersByQuestion) {
  return Object.entries(answersByQuestion || {}).map(([questionId, selectedOptionIds]) => ({
    questionId,
    selectedOptionIds: Array.from(new Set(Array.isArray(selectedOptionIds) ? selectedOptionIds : [])).filter(Boolean),
  }));
}

function selectFirstActiveLesson(course) {
  const lessons = Array.isArray(course?.lessons) ? course.lessons : [];
  const preferred = lessons.find((lesson) => lesson?.progress?.status === "in_progress");
  if (preferred) return preferred.key;

  const firstAvailable = lessons.find((lesson) => lesson?.progress?.status === "available");
  if (firstAvailable) return firstAvailable.key;

  return lessons[0]?.key || "";
}

function isAssignmentCompleted(assignment) {
  return String(assignment?.status || "").toLowerCase() === "completed";
}

function formatCompletionDate(value) {
  if (!value) return "just now";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "just now";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function buildCompletionSummary(item) {
  const lessons = Array.isArray(item?.course?.lessons) ? item.course.lessons : [];
  const totalLessons = lessons.length;
  const completedLessons = lessons.filter(
    (lesson) => String(lesson?.progress?.status || "").toLowerCase() === "completed",
  ).length;

  const completionPercent = totalLessons > 0
    ? Math.round((completedLessons / totalLessons) * 100)
    : 100;

  return {
    courseTitle: String(item?.course?.title || "").trim() || "Academy course",
    completedLessons,
    totalLessons,
    completionPercent,
    dueDate: String(item?.assignment?.dueDate || "").trim() || "No due date",
    completedAtLabel: formatCompletionDate(item?.assignment?.completedAt || item?.assignment?.updatedAt),
  };
}

function LessonTextSection({ title, children, defaultOpen = false }) {
  return (
    <details
      open={defaultOpen}
      className="group rounded-2xl border border-slate-200 bg-slate-50/70 shadow-sm"
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-xs font-bold uppercase tracking-[0.12em] text-slate-500 transition hover:text-slate-700 [&::-webkit-details-marker]:hidden">
        <span>{title}</span>
        <span className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 transition group-open:rotate-180">
          ↓
        </span>
      </summary>

      <div className="border-t border-slate-200 px-4 pb-4 pt-3">
        <p className="whitespace-pre-wrap text-sm leading-6 text-slate-700">{children}</p>
      </div>
    </details>
  );
}

function CelebrationConfetti({ active }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    if (!active) return undefined;

    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const context = canvas.getContext("2d");
    if (!context) return undefined;

    const colors = ["#D1B064", "#f0d89f", "#0f172a", "#94a3b8", "#f8fafc"];
    const particles = [];
    const burstTimers = [];
    const activeDurationMs = 5200;
    const startTime = performance.now();
    let animationFrameId = 0;
    let disposed = false;
    let viewportWidth = 0;
    let viewportHeight = 0;

    function resizeCanvas() {
      const rect = canvas.getBoundingClientRect();
      const devicePixelRatio = Math.max(1, window.devicePixelRatio || 1);
      viewportWidth = Math.max(1, rect.width);
      viewportHeight = Math.max(1, rect.height);
      canvas.width = Math.max(1, Math.round(viewportWidth * devicePixelRatio));
      canvas.height = Math.max(1, Math.round(viewportHeight * devicePixelRatio));
      context.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    }

    function spawnBurst({ count, originX, velocityY }) {
      for (let index = 0; index < count; index += 1) {
        const spread = (Math.random() - 0.5) * 12;
        const speed = 2.4 + Math.random() * 4.2;
        const size = 6 + Math.random() * 5;
        const initialLife = 78 + Math.random() * 48;
        particles.push({
          x: originX + spread * 6,
          y: -12 - Math.random() * 24,
          width: size,
          height: size * (0.42 + Math.random() * 0.44),
          vx: spread * 0.4,
          vy: velocityY + speed,
          gravity: 0.08 + Math.random() * 0.05,
          drag: 0.992,
          rotation: Math.random() * Math.PI * 2,
          rotationVelocity: (Math.random() - 0.5) * 0.24,
          wobble: Math.random() * Math.PI * 2,
          wobbleVelocity: 0.08 + Math.random() * 0.11,
          color: colors[index % colors.length],
          life: initialLife,
          initialLife,
        });
      }
    }

    function drawParticle(particle) {
      context.save();
      context.translate(particle.x, particle.y);
      context.rotate(particle.rotation);
      context.globalAlpha = Math.max(0, particle.life / particle.initialLife);
      context.fillStyle = particle.color;
      context.fillRect(
        -particle.width * 0.5,
        -particle.height * 0.5 + Math.sin(particle.wobble) * 1.8,
        particle.width,
        particle.height,
      );
      context.restore();
    }

    function animate(now) {
      if (disposed) return;
      context.clearRect(0, 0, viewportWidth, viewportHeight);

      for (let index = particles.length - 1; index >= 0; index -= 1) {
        const particle = particles[index];
        particle.vx *= particle.drag;
        particle.vy += particle.gravity;
        particle.x += particle.vx;
        particle.y += particle.vy;
        particle.rotation += particle.rotationVelocity;
        particle.wobble += particle.wobbleVelocity;
        particle.life -= 1;

        if (particle.life <= 0 || particle.y > viewportHeight + 24) {
          particles.splice(index, 1);
          continue;
        }

        drawParticle(particle);
      }

      if (now - startTime < activeDurationMs || particles.length > 0) {
        animationFrameId = window.requestAnimationFrame(animate);
      }
    }

    resizeCanvas();
    spawnBurst({ count: 120, originX: viewportWidth * 0.16, velocityY: -5.2 });
    spawnBurst({ count: 120, originX: viewportWidth * 0.84, velocityY: -5.2 });

    burstTimers.push(window.setTimeout(() => {
      spawnBurst({ count: 80, originX: viewportWidth * 0.5, velocityY: -5.8 });
    }, 520));
    burstTimers.push(window.setTimeout(() => {
      spawnBurst({ count: 75, originX: viewportWidth * 0.3, velocityY: -4.9 });
      spawnBurst({ count: 75, originX: viewportWidth * 0.7, velocityY: -4.9 });
    }, 1180));

    animationFrameId = window.requestAnimationFrame(animate);
    window.addEventListener("resize", resizeCanvas);

    return () => {
      disposed = true;
      window.removeEventListener("resize", resizeCanvas);
      for (const timerId of burstTimers) {
        window.clearTimeout(timerId);
      }
      if (animationFrameId) {
        window.cancelAnimationFrame(animationFrameId);
      }
      context.clearRect(0, 0, viewportWidth, viewportHeight);
    };
  }, [active]);

  return <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true" />;
}

export function LearningCoursePlayer({ assignmentId }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [data, setData] = useState(null);
  const [activeLessonKey, setActiveLessonKey] = useState("");
  const [attempt, setAttempt] = useState(null);
  const [quizAnswers, setQuizAnswers] = useState({});
  const [quizResult, setQuizResult] = useState(null);
  const [activeView, setActiveView] = useState("lesson");
  const [actionLoading, setActionLoading] = useState(false);
  const [syncingProgress, setSyncingProgress] = useState(false);

  const [scrollCompletedLocal, setScrollCompletedLocal] = useState(false);
  const [videoEndedLocal, setVideoEndedLocal] = useState(false);
  const [videoWatchedPercentLocal, setVideoWatchedPercentLocal] = useState(0);

  const playerRef = useRef(null);
  const playerContainerRef = useRef(null);
  const syncInFlightRef = useRef(false);
  const autoStartLessonKeyRef = useRef("");

  const lessons = useMemo(() => Array.isArray(data?.course?.lessons) ? data.course.lessons : [], [data]);

  const activeLesson = useMemo(
    () => lessons.find((lesson) => lesson.key === activeLessonKey) || null,
    [lessons, activeLessonKey],
  );
  const quizResultByQuestionId = useMemo(() => {
    const map = new Map();
    for (const result of Array.isArray(quizResult?.perQuestion) ? quizResult.perQuestion : []) {
      const questionId = String(result?.questionId || "").trim();
      if (!questionId) continue;
      map.set(questionId, result);
    }
    return map;
  }, [quizResult]);

  const canStartAttempt = useMemo(() => {
    const status = String(activeLesson?.progress?.status || "");
    return status === "available" || status === "in_progress";
  }, [activeLesson]);

  const loadAssignment = useCallback(async ({ autoOpenLesson = true, showLoading = true } = {}) => {
    if (showLoading) {
      setLoading(true);
    }
    setError("");

    try {
      await fetch(`/api/dashboard/learning/assignments/${assignmentId}/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
        }),
      });

      const response = await fetch(`/api/dashboard/learning/assignments/${assignmentId}`, {
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(String(payload?.error || "Unable to load assignment."));
      }

      const item = payload?.item || null;
      setData(item);
      if (isAssignmentCompleted(item?.assignment)) {
        setAttempt(null);
        setActiveView("lesson");
      }

      if (autoOpenLesson) {
        const nextLessonKey = selectFirstActiveLesson(item?.course);
        setActiveLessonKey(nextLessonKey);
      }

      return item;
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to load assignment."));
      return null;
    } finally {
      if (showLoading) {
        setLoading(false);
      }
    }
  }, [assignmentId]);

  const sendProgress = useCallback(
    async ({ immediate = false } = {}) => {
      if (!attempt?.id || !activeLessonKey) return;
      if (syncInFlightRef.current && !immediate) return;
      if (!immediate && typeof document !== "undefined" && document.visibilityState !== "visible") return;

      const player = playerRef.current;
      if (!player || typeof player.getCurrentTime !== "function" || typeof player.getDuration !== "function") {
        return;
      }

      let duration = 0;
      let currentTime = 0;
      try {
        duration = Number(player.getDuration() || 0);
        currentTime = Number(player.getCurrentTime() || 0);
      } catch {
        return;
      }

      const watchedPercent = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
      const elapsedSeconds = Math.max(0, Math.floor(currentTime));
      const completedEnded = videoEndedLocal || (duration > 0 && currentTime >= Math.max(duration - 0.25, 0));

      syncInFlightRef.current = true;
      if (!immediate) {
        setSyncingProgress(true);
      }

      try {
        const response = await fetch(
          `/api/dashboard/learning/assignments/${assignmentId}/lessons/${encodeURIComponent(activeLessonKey)}/progress`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              videoWatchedPercent: watchedPercent,
              videoEnded: completedEnded,
              scrollCompleted: scrollCompletedLocal,
              elapsedSeconds,
              metadata: {
                duration,
                currentTime,
              },
            }),
          },
        );

        if (response.ok) {
          setVideoWatchedPercentLocal(watchedPercent);
        }
      } catch {
        // Best-effort progress sync.
      } finally {
        syncInFlightRef.current = false;
        if (!immediate) {
          setSyncingProgress(false);
        }
      }
    },
    [assignmentId, activeLessonKey, attempt?.id, scrollCompletedLocal, videoEndedLocal],
  );

  const startAttempt = useCallback(
    async (lessonKey, { forceNewAttempt = false, openView = "lesson" } = {}) => {
      if (!lessonKey) return;

      setActionLoading(true);
      setError("");
      setQuizResult(null);
      setQuizAnswers({});
      setActiveView(openView === "quiz" ? "quiz" : "lesson");
      setScrollCompletedLocal(false);
      setVideoEndedLocal(false);
      setVideoWatchedPercentLocal(0);

      try {
        const response = await fetch(
          `/api/dashboard/learning/assignments/${assignmentId}/lessons/${encodeURIComponent(lessonKey)}/start-attempt`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ forceNewAttempt: Boolean(forceNewAttempt) }),
          },
        );

        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(String(payload?.error || "Unable to start lesson attempt."));
        }

        setAttempt(payload?.item?.attempt || null);
        setActiveLessonKey(lessonKey);

        window.scrollTo({ top: 0, behavior: "smooth" });

        await loadAssignment({ autoOpenLesson: false, showLoading: false });
      } catch (attemptError) {
        setError(String(attemptError?.message || "Unable to start lesson attempt."));
      } finally {
        setActionLoading(false);
      }
    },
    [assignmentId, loadAssignment],
  );

  useEffect(() => {
    loadAssignment({ autoOpenLesson: true });
  }, [loadAssignment]);

  useEffect(() => {
    if (!activeLesson || !canStartAttempt) return;
    if (autoStartLessonKeyRef.current === activeLesson.key) return;

    autoStartLessonKeyRef.current = activeLesson.key;
    startAttempt(activeLesson.key, { forceNewAttempt: false, openView: "lesson" });
  }, [activeLesson, canStartAttempt, startAttempt]);

  useEffect(() => {
    if (loading || !activeLesson?.youtubeVideoId || !attempt?.id) {
      if (playerRef.current && typeof playerRef.current.destroy === "function") {
        playerRef.current.destroy();
      }
      playerRef.current = null;
      return undefined;
    }

    if (!playerContainerRef.current) return undefined;

    let disposed = false;

    async function mountPlayer() {
      const yt = await loadYouTubeIframeApi();
      if (disposed || !playerContainerRef.current) return;

      if (playerRef.current && typeof playerRef.current.destroy === "function") {
        playerRef.current.destroy();
      }

      playerRef.current = new yt.Player(playerContainerRef.current, {
        videoId: activeLesson.youtubeVideoId,
        playerVars: {
          rel: 0,
          modestbranding: 1,
          fs: 1,
          playsinline: 1,
        },
        events: {
          onStateChange: (event) => {
            if (!window.YT) return;
            if (event.data === window.YT.PlayerState.ENDED) {
              setVideoEndedLocal(true);
              sendProgress({ immediate: true });
            }
          },
        },
      });
    }

    mountPlayer().catch(() => {
      // Player init best effort.
    });

    return () => {
      disposed = true;
      if (playerRef.current && typeof playerRef.current.destroy === "function") {
        playerRef.current.destroy();
      }
      playerRef.current = null;
    };
  }, [loading, activeLesson?.youtubeVideoId, attempt?.id, sendProgress]);

  useEffect(() => {
    if (!attempt?.id || !activeLessonKey) return undefined;

    const intervalId = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        return;
      }
      sendProgress({ immediate: false });
    }, 30_000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [attempt?.id, activeLessonKey, sendProgress]);

  useEffect(() => {
    if (!attempt?.id || !activeLessonKey) return undefined;

    function onVisibilityChange() {
      const player = playerRef.current;
      if (!player || typeof player.pauseVideo !== "function") return;
      if (document.visibilityState === "hidden") {
        try {
          player.pauseVideo();
        } catch {
          // Best effort pause.
        }
        sendProgress({ immediate: true });
      }
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [attempt?.id, activeLessonKey, sendProgress]);

  useEffect(() => {
    if (activeView === "lesson") return;
    const player = playerRef.current;
    if (!player || typeof player.pauseVideo !== "function") return;
    try {
      player.pauseVideo();
    } catch {
      // Best effort pause.
    }
    sendProgress({ immediate: true });
  }, [activeView, sendProgress]);

  useEffect(() => {
    if (!attempt?.id || !activeLessonKey) return undefined;

    function evaluateScrollCompletion() {
      const root = document.documentElement;
      const body = document.body;
      const totalScrollHeight = Math.max(
        Number(root?.scrollHeight || 0),
        Number(body?.scrollHeight || 0),
      );
      const remainingScrollableDistance = totalScrollHeight - window.innerHeight;
      const noScrollNeeded = remainingScrollableDistance <= 16;
      const scrolledToBottom = window.innerHeight + window.scrollY >= totalScrollHeight - 16;

      if (noScrollNeeded || scrolledToBottom) {
        setScrollCompletedLocal(true);
      }
    }

    evaluateScrollCompletion();
    const rafId = window.requestAnimationFrame(evaluateScrollCompletion);
    window.addEventListener("scroll", evaluateScrollCompletion, { passive: true });
    window.addEventListener("resize", evaluateScrollCompletion);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", evaluateScrollCompletion);
      window.removeEventListener("resize", evaluateScrollCompletion);
    };
  }, [attempt?.id, activeLessonKey]);

  useEffect(() => {
    if (scrollCompletedLocal) {
      sendProgress({ immediate: true });
    }
  }, [scrollCompletedLocal, sendProgress]);

  function setAnswer(questionId, optionId, questionType, checked) {
    setQuizResult(null);
    setQuizAnswers((current) => {
      const next = { ...current };
      const existing = Array.isArray(next[questionId]) ? next[questionId] : [];

      if (questionType === "single_select") {
        next[questionId] = checked ? [optionId] : [];
        return next;
      }

      if (checked) {
        next[questionId] = Array.from(new Set([...existing, optionId]));
      } else {
        next[questionId] = existing.filter((id) => id !== optionId);
      }

      return next;
    });
  }

  function discardQuizAnswers() {
    setQuizAnswers({});
    setQuizResult(null);
  }

  async function submitQuiz() {
    if (!activeLesson) return;

    setActionLoading(true);
    setError("");

    try {
      const response = await fetch(
        `/api/dashboard/learning/assignments/${assignmentId}/lessons/${encodeURIComponent(activeLesson.key)}/submit-quiz`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ answers: buildSubmissionAnswers(quizAnswers) }),
        },
      );

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(String(payload?.error || "Unable to submit quiz."));
      }

      const evaluation = payload?.item?.evaluation || null;
      setQuizResult(evaluation);
      await loadAssignment({ autoOpenLesson: false, showLoading: false });
    } catch (submitError) {
      setError(String(submitError?.message || "Unable to submit quiz."));
    } finally {
      setActionLoading(false);
    }
  }

  async function completeLesson() {
    if (!activeLesson) return;

    setActionLoading(true);
    setError("");

    try {
      await sendProgress({ immediate: true });

      const response = await fetch(
        `/api/dashboard/learning/assignments/${assignmentId}/lessons/${encodeURIComponent(activeLesson.key)}/complete`,
        { method: "POST" },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(String(payload?.error || "Unable to complete lesson."));
      }

      const nextLessonKey = String(payload?.item?.nextLessonKey || "").trim();

      await loadAssignment({ autoOpenLesson: false, showLoading: false });

      if (nextLessonKey) {
        setActiveLessonKey(nextLessonKey);
      }
    } catch (completeError) {
      setError(String(completeError?.message || "Unable to complete lesson."));
    } finally {
      setActionLoading(false);
    }
  }

  async function restartCourse({ showLoading = true } = {}) {
    setActionLoading(true);
    setError("");

    try {
      const response = await fetch(`/api/dashboard/learning/assignments/${assignmentId}/restart`, {
        method: "POST",
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(String(payload?.error || "Unable to restart course."));
      }

      setAttempt(null);
      setActiveLessonKey("");
      setActiveView("lesson");
      setQuizAnswers({});
      setQuizResult(null);

      await loadAssignment({ autoOpenLesson: true, showLoading });
    } catch (restartError) {
      setError(String(restartError?.message || "Unable to restart course."));
    } finally {
      setActionLoading(false);
    }
  }

  if (loading) {
    return (
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
        <p className="animate-pulse text-sm font-medium text-slate-500">Loading course...</p>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-3xl border border-rose-200 bg-rose-50 p-5 shadow-sm">
        <p className="text-sm font-medium text-rose-700">{error}</p>
      </div>
    );
  }

  if (!data?.course) {
    return (
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
        <p className="text-sm font-medium text-slate-500">Course assignment could not be loaded.</p>
      </div>
    );
  }

  if (isAssignmentCompleted(data.assignment)) {
    const completionSummary = buildCompletionSummary(data);

    return (
      <div className="relative overflow-hidden rounded-[2rem] border border-slate-200/80 bg-gradient-to-br from-white via-white to-[#fbf8f0] p-4 shadow-[0_24px_80px_rgba(15,23,42,0.08)] sm:p-6">
        <CelebrationConfetti active />
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(209,176,100,0.22),transparent_55%)]" />

        <section className="relative mx-auto flex min-h-[72vh] max-w-4xl items-center justify-center">
          <div className="w-full overflow-hidden rounded-[1.8rem] border border-[#D1B064]/30 bg-white/95 shadow-[0_24px_60px_rgba(15,23,42,0.12)] backdrop-blur">
            <div className="h-1.5 bg-gradient-to-r from-[#D1B064] via-[#f0d89f] to-white" />
            <div className="space-y-7 p-6 text-center sm:p-10">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#8b6f2c]">Academy Completion</p>
              <h1 className="text-balance uppercase text-3xl font-semibold tracking-[-0.03em] text-slate-950 sm:text-5xl">
                {completionSummary.courseTitle}
              </h1>
              <p className="mx-auto max-w-2xl text-sm leading-6 text-slate-600 sm:text-base">
                You completed {completionSummary.courseTitle}. Your assignment is now fully finished and recorded.
              </p>

              {error ? (
                <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700 shadow-sm">
                  {error}
                </p>
              ) : null}

              <div className="grid gap-3 text-left sm:grid-cols-3">
                <article className="rounded-2xl border border-slate-200 bg-slate-50/80 px-4 py-3">
                  <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500">Progress</p>
                  <p className="mt-1 text-base font-semibold text-slate-950">{completionSummary.completionPercent}% complete</p>
                  <p className="text-xs text-slate-500">{completionSummary.completedLessons}/{completionSummary.totalLessons} lessons</p>
                </article>
                <article className="rounded-2xl border border-slate-200 bg-slate-50/80 px-4 py-3">
                  <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500">Due Date</p>
                  <p className="mt-1 text-base font-semibold text-slate-950">{completionSummary.dueDate}</p>
                </article>
                <article className="rounded-2xl border border-slate-200 bg-slate-50/80 px-4 py-3">
                  <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500">Completed</p>
                  <p className="mt-1 text-base font-semibold text-slate-950">{completionSummary.completedAtLabel}</p>
                </article>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => restartCourse({ showLoading: true })}
                  disabled={actionLoading}
                  className="inline-flex min-h-11 items-center rounded-full border border-slate-200 bg-white px-6 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D1B064]/50 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {actionLoading ? "Restarting..." : "Restart Course"}
                </button>
                <Link
                  href="/dashboard"
                  className="inline-flex min-h-11 items-center rounded-full bg-[#D1B064] px-6 text-sm font-semibold text-black shadow-sm transition hover:bg-[#c6a453] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D1B064]/50"
                >
                  Back to Dashboard
                </Link>
              </div>
            </div>
          </div>
        </section>
      </div>
    );
  }

  const bestQuizPercent = Number(activeLesson?.progress?.bestQuizPercent || 0);
  const bestQuizDisplay = bestQuizPercent.toFixed(2);

  return (
    <div className="rounded-[2rem] border border-slate-200/80 bg-gradient-to-br from-white via-white to-[#fbf8f0] p-3 shadow-[0_24px_80px_rgba(15,23,42,0.08)] sm:p-5">
      <div className="space-y-5">
        <header className="overflow-hidden rounded-[1.75rem] border border-[#D1B064]/20 bg-white shadow-sm">
          {data.course.imageUrl ? (
            <div className="aspect-[16/5] overflow-hidden bg-slate-100">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={data.course.imageUrl} alt={data.course.imageAlt || ""} className="h-full w-full object-cover" />
            </div>
          ) : null}
          <div className="h-1.5 bg-gradient-to-r from-[#D1B064] via-[#ead7a3] to-white" />
          <div className="flex flex-col gap-4 p-5 sm:p-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#8b6f2c]">
                <b>Academy</b> • <span className="font-medium text-slate-500">Due {data.assignment?.dueDate || "-"}</span>
              </p>
              <h1 className="uppercase text-2xl font-semibold tracking-[-0.03em] text-slate-950 sm:text-3xl">
                {data.course.title}
              </h1>
              <p className="max-w-3xl text-sm leading-6 text-slate-600">
                {data.course.description || "No description provided."}
              </p>
            </div>
          </div>
        </header>

        {error ? (
          <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700 shadow-sm">
            {error}
          </p>
        ) : null}

        <div className="grid gap-5 xl:grid-cols-[340px_minmax(0,1fr)]">
          <aside className="h-fit space-y-3 rounded-[1.75rem] border border-slate-200 bg-white p-3 shadow-sm xl:sticky xl:top-4">
            <div className="flex items-center justify-between px-2 pt-1">
              <p className="text-sm font-bold text-slate-900">Progress</p>
            </div>

            <div className="space-y-2">
              {lessons.map((lesson, index) => {
                const status = String(lesson?.progress?.status || "locked");
                const isLocked = status === "locked";
                const isActive = lesson.key === activeLessonKey;

                return (
                  <button
                    key={lesson.key}
                    type="button"
                    disabled={isLocked}
                    onClick={() => {
                      setActiveLessonKey(lesson.key);
                      setActiveView("lesson");
                      setQuizResult(null);
                      setQuizAnswers({});
                    }}
                    className={`cursor-pointer group relative w-full overflow-hidden rounded-2xl border px-3 py-3 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D1B064]/50 ${
                      isActive
                        ? "border-[#D1B064]/40 bg-[#D1B064]/10 text-slate-950 shadow-sm"
                        : isLocked
                          ? "cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400"
                          : "border-slate-200 bg-white text-slate-800 hover:border-[#D1B064]/30 hover:bg-[#D1B064]/5"
                    }`}
                  >
                    <div
                      className={`absolute left-0 top-0 h-full w-1 ${
                        isActive ? "bg-[#D1B064]" : "bg-transparent group-hover:bg-[#D1B064]/40"
                      }`}
                    />
                    <div className="flex items-start gap-3">
                      <span
                        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                          isActive
                            ? "bg-[#D1B064] text-black"
                            : isLocked
                              ? "bg-slate-200 text-slate-400"
                              : "bg-slate-100 text-slate-600 group-hover:bg-[#D1B064]/20 group-hover:text-[#8b6f2c]"
                        }`}
                      >
                        {index + 1}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold leading-5">{lesson.title}</span>
                        <span className={`mt-2 inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.08em] ${statusTone(status)}`}>
                          {status.replace("_", " ")}
                        </span>
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          <section className="min-w-0 rounded-[1.75rem] border border-slate-200 bg-white p-4 shadow-sm sm:p-5 lg:p-6">
            {!activeLesson ? (
              <p className="text-sm font-medium text-slate-500">Select a lesson to begin.</p>
            ) : (
              <>
                <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="uppercase text-xl font-semibold tracking-[-0.02em] text-slate-950 sm:text-2xl">
                        {activeLesson.title}
                      </h2>
                      <span className="text-slate-300">•</span>
                      <span
                        className={`rounded-full px-3 py-1 text-sm font-bold ring-1 ${
                          bestQuizPercent === 100
                            ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                            : "bg-slate-50 text-slate-600 ring-slate-200"
                        }`}
                      >
                        {bestQuizDisplay}%
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        sendProgress({ immediate: true });
                        setActiveView("quiz");
                      }}
                      className="cursor-pointer inline-flex min-h-10 items-center rounded-full border border-[#D1B064]/30 bg-[#D1B064]/10 px-4 text-sm font-semibold text-[#6f551c] transition hover:bg-[#D1B064]/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D1B064]/50"
                    >
                      Go to quiz
                    </button>
                  </div>

                  <div className="inline-grid w-full grid-cols-2 rounded-full border border-slate-200 bg-slate-50 p-1 text-xs font-bold uppercase tracking-[0.08em] text-slate-500 shadow-inner sm:w-auto">
                    <button
                      type="button"
                      onClick={() => setActiveView("lesson")}
                      className={`cursor-pointer rounded-full px-5 py-2 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D1B064]/50 ${
                        activeView === "lesson" ? "bg-white text-slate-950 shadow-sm" : "hover:text-slate-900"
                      }`}
                    >
                      Lesson
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        sendProgress({ immediate: true });
                        setActiveView("quiz");
                      }}
                      className={`cursor-pointer rounded-full px-5 py-2 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D1B064]/50 ${
                        activeView === "quiz" ? "bg-white text-slate-950 shadow-sm" : "hover:text-slate-900"
                      }`}
                    >
                      Quiz
                    </button>
                  </div>
                </div>

                <div className={activeView === "lesson" ? "space-y-5 pt-5" : "hidden"}>
                  <div className="rounded-[1.5rem] border border-slate-200 bg-slate-950 p-2 shadow-sm">
                    <div className="aspect-video w-full overflow-hidden rounded-[1.15rem] bg-black">
                      <div ref={playerContainerRef} className="h-full w-full" />
                    </div>
                  </div>

                  <article className="space-y-3">
                    {activeLesson.transcript ? (
                      <LessonTextSection title="Transcript">
                        {activeLesson.transcript}
                      </LessonTextSection>
                    ) : null}

                    {activeLesson.script ? (
                      <LessonTextSection title="Script">
                        {activeLesson.script}
                      </LessonTextSection>
                    ) : null}

                    {activeLesson.materialsText ? (
                      <LessonTextSection title="Notes">
                        {activeLesson.materialsText}
                      </LessonTextSection>
                    ) : null}

                    {Array.isArray(activeLesson.images) && activeLesson.images.length > 0 ? (
                      <div className="grid gap-3 sm:grid-cols-2">
                        {activeLesson.images.map((image, index) => (
                          <div key={`${image.url}-${index}`} className="overflow-hidden rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={image.url} alt={image.alt || `Lesson image ${index + 1}`} className="h-44 w-full rounded-xl object-cover" />
                            {image.alt ? <p className="mt-2 px-1 text-xs leading-5 text-slate-500">{image.alt}</p> : null}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </article>
                </div>

                {activeView === "quiz" ? (
                  <article className="mt-5 space-y-4 rounded-[1.5rem] border border-slate-200 bg-gradient-to-b from-[#fbfaf7] to-white p-4 shadow-sm">
                    <header className="flex flex-col gap-3 border-b border-slate-200 pb-4 lg:flex-row lg:items-center lg:justify-between">
                      <h3 className="text-sm font-bold text-slate-950">Required Quiz</h3>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">
                          Pass threshold: {Number(activeLesson.quiz?.passThreshold || 80)}%
                        </span>
                        <button
                          type="button"
                          onClick={discardQuizAnswers}
                          aria-label="Discard answers"
                          title="Discard answers"
                          className="cursor-pointer inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:border-[#D1B064]/40 hover:bg-[#D1B064]/10 hover:text-[#6f551c] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D1B064]/50"
                        >
                          <RotateCcw className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </header>

                    {(activeLesson.quiz?.questions || []).map((question, questionIndex) => {
                      const selectedIds = Array.isArray(quizAnswers[question.id]) ? quizAnswers[question.id] : [];
                      const selectedSet = new Set(selectedIds);
                      const questionResult = quizResultByQuestionId.get(question.id) || null;
                      const correctOptionIds = Array.isArray(questionResult?.correctOptionIds)
                        ? questionResult.correctOptionIds.map((value) => String(value))
                        : [];
                      const correctOptionSet = new Set(correctOptionIds);
                      const correctOptionLabels = (question.options || [])
                        .filter((option) => correctOptionSet.has(String(option.id || "")))
                        .map((option) => option.text)
                        .filter(Boolean);

                      return (
                        <div key={question.id} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                          <p className="text-sm font-semibold leading-6 text-slate-950">{questionIndex + 1}. {question.prompt}</p>
                          {question.imageUrl ? (
                            <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={question.imageUrl}
                                alt={question.imageAlt || `Question ${questionIndex + 1} image`}
                                className="max-h-64 w-full object-contain"
                              />
                            </div>
                          ) : null}
                          <div className="grid gap-2">
                            {(question.options || []).map((option, optionIndex) => {
                              const optionId = String(option.id || "");
                              const selected = selectedSet.has(optionId);
                              const optionIsCorrect = correctOptionSet.has(optionId);
                              const optionLabel = String.fromCharCode(65 + optionIndex);
                              const optionTone = questionResult
                                ? optionIsCorrect
                                    ? "border-emerald-300 bg-emerald-50 text-emerald-900 ring-1 ring-emerald-100"
                                    : selected
                                      ? "border-rose-300 bg-rose-50 text-rose-800 ring-1 ring-rose-100"
                                      : "border-slate-200 bg-white text-slate-600"
                                : selected
                                  ? "border-[#D1B064] bg-[#D1B064]/10 text-slate-950 ring-2 ring-[#D1B064]/20"
                                  : "border-slate-200 bg-white text-slate-700 hover:border-[#D1B064]/40 hover:bg-[#D1B064]/5";
                              const indicatorTone = questionResult
                                ? optionIsCorrect
                                    ? "border-emerald-400 bg-emerald-500 text-white"
                                    : selected
                                      ? "border-rose-400 bg-rose-500 text-white"
                                      : "border-slate-200 bg-slate-50 text-slate-500"
                                : selected
                                  ? "border-[#D1B064] bg-[#D1B064] text-black"
                                  : "border-slate-300 bg-white text-slate-500";

                              return (
                                <label
                                  key={option.id}
                                  className={`group flex cursor-pointer items-stretch overflow-hidden rounded-xl border text-sm leading-5 shadow-sm transition focus-within:ring-2 focus-within:ring-[#D1B064]/50 ${optionTone}`}
                                >
                                  <DateInput
                                    type={question.type === "multi_select" ? "checkbox" : "radio"}
                                    name={question.id}
                                    checked={selected}
                                    onChange={(event) =>
                                      setAnswer(question.id, option.id, question.type, event.target.checked)
                                    }
                                    className="sr-only"
                                  />
                                  <span className="flex w-12 shrink-0 items-center justify-center border-r border-inherit bg-slate-50/70">
                                    <span className={`flex h-7 w-7 items-center justify-center rounded-md border text-[11px] font-bold transition ${indicatorTone}`}>
                                      {questionResult ? (
                                        optionIsCorrect ? (
                                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                        ) : selected ? (
                                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                                        ) : (
                                          optionLabel
                                        )
                                      ) : selected ? (
                                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                      ) : (
                                        optionLabel
                                      )}
                                    </span>
                                  </span>
                                  <span className="flex min-h-12 flex-1 items-center px-3 py-2.5 font-medium">
                                    {option.text}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                          {questionResult && !questionResult.isCorrect ? (
                            <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold leading-5 text-amber-700 ring-1 ring-amber-200">
                              Incorrect.
                              {correctOptionLabels.length > 0 ? ` Correct answer: ${correctOptionLabels.join(", ")}.` : ""}
                            </p>
                          ) : null}
                        </div>
                      );
                    })}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={submitQuiz}
                        disabled={actionLoading || !canStartAttempt}
                        className="cursor-pointer inline-flex min-h-10 items-center rounded-full border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D1B064]/50 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        Submit Quiz
                      </button>

                      <button
                        type="button"
                        onClick={completeLesson}
                        disabled={actionLoading || !canStartAttempt}
                        className="cursor-pointer inline-flex min-h-10 items-center rounded-full bg-[#D1B064] px-4 text-sm font-semibold text-black shadow-sm transition hover:bg-[#c6a453] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D1B064]/50 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        Mark Lesson Complete
                      </button>

                      <button
                        type="button"
                        onClick={() => startAttempt(activeLesson.key, { forceNewAttempt: true, openView: "lesson" })}
                        disabled={actionLoading || !canStartAttempt}
                        className="cursor-pointer inline-flex min-h-10 items-center rounded-full border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D1B064]/50 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        Restart Current Lesson
                      </button>
                    </div>

                    {quizResult ? (
                      <p className={`rounded-2xl px-4 py-3 text-sm font-semibold leading-6 ${quizResult.passed ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200" : "bg-amber-50 text-amber-700 ring-1 ring-amber-200"}`}>
                        Quiz score: {Number(quizResult.scorePercent || 0).toFixed(2)}% ({quizResult.correctCount}/{quizResult.totalQuestions}).
                        {quizResult.passed ? " You passed." : " Pass threshold not met yet."}
                      </p>
                    ) : null}
                  </article>
                ) : null}
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
