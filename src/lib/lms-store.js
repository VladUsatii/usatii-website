import "server-only";
import { neon } from "@/lib/database";
import { portalDatabaseUrl } from "@/lib/portal/database";
import { ensurePortalTables as ensureStaffSchema } from "@/lib/portal/schema";
import { timedSqlClient } from "@/lib/mobile/timing";
import { isRuntimeSchemaCurrent, markRuntimeSchemaCurrent } from "@/lib/runtime-schema-version";
import { createStaffAccountChangeLog } from "@/lib/staff-account-security";

const QUIZ_TYPE_SET = new Set(["single_select", "multi_select"]);
const LESSON_PROGRESS_STATUS_SET = new Set(["locked", "available", "in_progress", "completed"]);
const ASSIGNMENT_STATUS_SET = new Set(["assigned", "in_progress", "completed"]);
// Bump whenever this function's DDL changes.
const LMS_SCHEMA_VERSION = 2;

export const DEFAULT_LESSON_PASS_THRESHOLD = 80;
export const VIDEO_WATCH_COMPLETE_THRESHOLD = 95;

let sqlClient = null;
let lmsSchemaReady = false;
let lmsSchemaReadyPromise = null;

function getSqlClient() {
  if (sqlClient) return sqlClient;

  const databaseUrl = portalDatabaseUrl();
  if (!databaseUrl) {
    throw new Error("DATABASE_URL (or POSTGRES_URL) is required.");
  }

  sqlClient = timedSqlClient(neon(databaseUrl));
  return sqlClient;
}

function createLmsError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isBigIntId(value) {
  return /^\d+$/.test(String(value || "").trim());
}

async function resolveExistingStaffUserId(value) {
  const normalizedId = String(value || "").trim();
  if (!isBigIntId(normalizedId)) return null;

  await ensureStaffSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT id
    FROM portal_users
    WHERE id = ${normalizedId}
    LIMIT 1
  `;

  return rows[0]?.id ? String(rows[0].id) : null;
}

function normalizeString(value, { max = 200, fallback = "" } = {}) {
  const normalized = String(value || "").trim();
  if (!normalized) return fallback;
  return normalized.slice(0, max);
}

function normalizeLongText(value, { max = 10000, fallback = "" } = {}) {
  const normalized = String(value || "").trim();
  if (!normalized) return fallback;
  return normalized.slice(0, max);
}

function toNullableString(value, { max = 2000 } = {}) {
  const normalized = normalizeString(value, { max, fallback: "" });
  return normalized || null;
}

function toNumeric(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value, min, max) {
  if (!Number.isFinite(Number(value))) return min;
  return Math.min(max, Math.max(min, Number(value)));
}

function round2(value) {
  const normalized = Number(value || 0);
  if (!Number.isFinite(normalized)) return 0;
  return Math.round(normalized * 100) / 100;
}

function toSafeObject(value, fallback = {}) {
  if (value && typeof value === "object") return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function toSafeArray(value) {
  return Array.isArray(value) ? value : [];
}

function slugify(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function ensureUniqueKey(candidate, used) {
  const base = slugify(candidate) || "lesson";
  if (!used.has(base)) {
    used.add(base);
    return base;
  }

  let index = 2;
  while (used.has(`${base}-${index}`)) {
    index += 1;
  }
  const key = `${base}-${index}`;
  used.add(key);
  return key;
}

function normalizeIsoDate(value) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const parsed = new Date(`${text}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

function isValidTimeZone(timeZone) {
  const normalized = String(timeZone || "").trim();
  if (!normalized) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: normalized }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function normalizeEmployeeTimezone(value) {
  const normalized = String(value || "").trim();
  if (isValidTimeZone(normalized)) return normalized;
  return "UTC";
}

export function toLocalDateString(value, timeZone = "UTC") {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "1970-01-01";
  }

  const resolvedTimeZone = normalizeEmployeeTimezone(timeZone);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: resolvedTimeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const year = parts.find((part) => part.type === "year")?.value || "1970";
  const month = parts.find((part) => part.type === "month")?.value || "01";
  const day = parts.find((part) => part.type === "day")?.value || "01";
  return `${year}-${month}-${day}`;
}

export function computeAssignmentDueState({ dueDate = null, completedAt = null, timeZone = "UTC", now = new Date() } = {}) {
  const normalizedDueDate = normalizeIsoDate(dueDate);
  if (!normalizedDueDate) return "none";

  const effectiveTimeZone = normalizeEmployeeTimezone(timeZone);

  if (completedAt) {
    const completionDateLocal = toLocalDateString(completedAt, effectiveTimeZone);
    return completionDateLocal > normalizedDueDate ? "completed_late" : "completed_on_time";
  }

  const nowDateLocal = toLocalDateString(now, effectiveTimeZone);
  if (normalizedDueDate < nowDateLocal) return "overdue";
  if (normalizedDueDate === nowDateLocal) return "due";
  return "upcoming";
}

export function deriveAssignmentDisplayStatus({ assignmentStatus = "assigned", dueState = "none" } = {}) {
  const normalizedStatus = ASSIGNMENT_STATUS_SET.has(String(assignmentStatus || "").toLowerCase())
    ? String(assignmentStatus || "").toLowerCase()
    : "assigned";

  if (normalizedStatus === "completed") {
    return dueState === "completed_late" ? "Completed Late" : "Completed";
  }

  if (dueState === "overdue") return "Overdue";
  if (dueState === "due") return "Due";
  if (normalizedStatus === "in_progress") return "In Progress";
  return "Assigned";
}

export function evaluateLessonCompletionGate(progress = {}) {
  const watchedPercent = clamp(progress.videoWatchedPercent || 0, 0, 100);
  const checks = {
    watched: watchedPercent >= VIDEO_WATCH_COMPLETE_THRESHOLD,
    ended: Boolean(progress.videoEnded),
    quizPassed: Boolean(progress.quizPassed),
    scrollCompleted: Boolean(progress.scrollCompleted),
  };

  const missing = [];
  if (!checks.watched) missing.push("video_watch_threshold");
  if (!checks.ended) missing.push("video_end_event");
  if (!checks.quizPassed) missing.push("quiz_pass");
  if (!checks.scrollCompleted) missing.push("scroll_completion");

  return {
    checks,
    missing,
    complete: missing.length === 0,
  };
}

export function computeCompositeGrade({ quizComponent = 0, onTimeComponent = 0, efficiencyComponent = 0 } = {}) {
  return round2(0.7 * Number(quizComponent || 0) + 0.2 * Number(onTimeComponent || 0) + 0.1 * Number(efficiencyComponent || 0));
}

function extractYoutubeVideoId(rawValue) {
  const input = String(rawValue || "").trim();
  if (!input) return "";

  const directIdMatch = input.match(/^[a-zA-Z0-9_-]{11}$/);
  if (directIdMatch) return directIdMatch[0];

  try {
    const url = new URL(input);
    const host = String(url.hostname || "").toLowerCase();

    if (host.includes("youtu.be")) {
      const candidate = String(url.pathname || "")
        .replace(/^\//, "")
        .split("/")[0]
        .trim();
      if (/^[a-zA-Z0-9_-]{11}$/.test(candidate)) return candidate;
    }

    if (host.includes("youtube.com")) {
      const watchId = String(url.searchParams.get("v") || "").trim();
      if (/^[a-zA-Z0-9_-]{11}$/.test(watchId)) return watchId;

      const pathParts = String(url.pathname || "")
        .split("/")
        .filter(Boolean);
      const embedId = pathParts.length >= 2 && ["embed", "shorts", "live"].includes(pathParts[0])
        ? pathParts[1]
        : "";
      if (/^[a-zA-Z0-9_-]{11}$/.test(embedId)) return embedId;
    }
  } catch {
    return "";
  }

  return "";
}

function normalizeLessonImage(item, index) {
  const object = toSafeObject(item, {});
  const url = normalizeLongText(object.url, { max: 1500, fallback: "" });
  const alt = normalizeLongText(object.alt, { max: 300, fallback: "" });

  if (!url) {
    throw createLmsError("LMS_COURSE_INVALID_LESSON_IMAGE", `Lesson image #${index + 1} must include a URL.`);
  }

  return { url, alt };
}

function normalizeQuizOption(option, { questionIndex, optionIndex, strictQuiz = true }) {
  const object = toSafeObject(option, {});
  const id = slugify(object.id || `option-${optionIndex + 1}`) || `option-${optionIndex + 1}`;
  const text = normalizeLongText(object.text, { max: 400, fallback: "" });
  const isCorrect = Boolean(object.isCorrect);

  if (strictQuiz && !text) {
    throw createLmsError(
      "LMS_COURSE_INVALID_QUIZ_OPTION",
      `Lesson quiz question #${questionIndex + 1} option #${optionIndex + 1} must include text.`,
    );
  }

  return {
    id,
    text,
    isCorrect,
  };
}

function normalizeQuizQuestion(question, { lessonIndex, questionIndex, strictQuiz = true }) {
  const object = toSafeObject(question, {});
  const id = slugify(object.id || `question-${questionIndex + 1}`) || `question-${questionIndex + 1}`;
  const prompt = normalizeLongText(object.prompt, { max: 1000, fallback: "" });
  const rawType = normalizeString(object.type, { max: 40, fallback: "single_select" }).toLowerCase();
  const type = QUIZ_TYPE_SET.has(rawType) ? rawType : "single_select";
  const imageObject = toSafeObject(object.image, {});
  const imageUrl = normalizeLongText(object.imageUrl || imageObject.url, { max: 1500, fallback: "" });
  const imageAlt = normalizeLongText(object.imageAlt || imageObject.alt, { max: 300, fallback: "" });
  const optionsRaw = toSafeArray(object.options);

  if (strictQuiz && !prompt) {
    throw createLmsError(
      "LMS_COURSE_INVALID_QUIZ_QUESTION",
      `Lesson #${lessonIndex + 1} quiz question #${questionIndex + 1} requires a prompt.`,
    );
  }

  if (strictQuiz && !QUIZ_TYPE_SET.has(rawType)) {
    throw createLmsError(
      "LMS_COURSE_INVALID_QUIZ_QUESTION",
      `Lesson #${lessonIndex + 1} quiz question #${questionIndex + 1} has an unsupported type.`,
    );
  }

  if (strictQuiz && optionsRaw.length < 2) {
    throw createLmsError(
      "LMS_COURSE_INVALID_QUIZ_QUESTION",
      `Lesson #${lessonIndex + 1} quiz question #${questionIndex + 1} requires at least 2 options.`,
    );
  }

  const options = optionsRaw.map((option, index) =>
    normalizeQuizOption(option, { questionIndex, optionIndex: index, strictQuiz }),
  );
  const correctOptions = options.filter((option) => option.isCorrect);

  if (strictQuiz && correctOptions.length === 0) {
    throw createLmsError(
      "LMS_COURSE_INVALID_QUIZ_QUESTION",
      `Lesson #${lessonIndex + 1} quiz question #${questionIndex + 1} requires at least one correct option.`,
    );
  }

  if (strictQuiz && type === "single_select" && correctOptions.length !== 1) {
    throw createLmsError(
      "LMS_COURSE_INVALID_QUIZ_QUESTION",
      `Lesson #${lessonIndex + 1} quiz question #${questionIndex + 1} must have exactly one correct option.`,
    );
  }

  return {
    id,
    prompt,
    type,
    imageUrl,
    imageAlt,
    options,
  };
}

function normalizeLessonQuiz(quiz, { lessonIndex, strictQuiz = true }) {
  const object = toSafeObject(quiz, {});
  const passThreshold = clamp(
    Number.isFinite(Number(object.passThreshold)) ? Number(object.passThreshold) : DEFAULT_LESSON_PASS_THRESHOLD,
    0,
    100,
  );
  const questionsRaw = toSafeArray(object.questions);

  if (strictQuiz && questionsRaw.length === 0) {
    throw createLmsError(
      "LMS_COURSE_INVALID_QUIZ",
      `Lesson #${lessonIndex + 1} requires at least one quiz question.`,
    );
  }

  const questionIdSet = new Set();
  const questions = questionsRaw.map((question, questionIndex) => {
    const normalized = normalizeQuizQuestion(question, { lessonIndex, questionIndex, strictQuiz });
    if (questionIdSet.has(normalized.id)) {
      if (strictQuiz) {
        throw createLmsError(
          "LMS_COURSE_INVALID_QUIZ_QUESTION",
          `Lesson #${lessonIndex + 1} contains duplicate quiz question id '${normalized.id}'.`,
        );
      }
      normalized.id = ensureUniqueKey(normalized.id || `question-${questionIndex + 1}`, questionIdSet);
      return normalized;
    }
    questionIdSet.add(normalized.id);
    return normalized;
  });

  return {
    passThreshold,
    questions,
  };
}

function normalizeLessonDraft(lesson, { lessonIndex, usedLessonKeys, strictQuiz = true }) {
  const object = toSafeObject(lesson, {});
  const title = normalizeLongText(object.title, { max: 250, fallback: "" });
  const lessonKey = ensureUniqueKey(object.key || title || `lesson-${lessonIndex + 1}`, usedLessonKeys);
  const youtubeVideoId = extractYoutubeVideoId(object.youtubeUrl || object.youtubeVideoId || "");

  if (!title) {
    throw createLmsError("LMS_COURSE_INVALID_LESSON", `Lesson #${lessonIndex + 1} requires a title.`);
  }

  if (!youtubeVideoId) {
    throw createLmsError(
      "LMS_COURSE_INVALID_LESSON",
      `Lesson '${title}' must include a valid YouTube URL or video id.`,
    );
  }

  const imagesRaw = toSafeArray(object.images);
  const images = imagesRaw.map((item, imageIndex) => normalizeLessonImage(item, imageIndex));

  const quiz = normalizeLessonQuiz(object.quiz, { lessonIndex, strictQuiz });

  return {
    key: lessonKey,
    title,
    youtubeVideoId,
    youtubeUrl: `https://www.youtube.com/watch?v=${youtubeVideoId}`,
    transcript: normalizeLongText(object.transcript, { max: 20000, fallback: "" }),
    script: normalizeLongText(object.script, { max: 20000, fallback: "" }),
    materialsText: normalizeLongText(object.materialsText, { max: 20000, fallback: "" }),
    images,
    quiz,
  };
}

export function validateLmsCourseDraft(payload = {}, { requireLessons = true, strictQuiz = true } = {}) {
  const object = toSafeObject(payload, {});
  const title = normalizeLongText(object.title, { max: 250, fallback: "" });
  const description = normalizeLongText(object.description, { max: 3000, fallback: "" });
  const imageUrl = normalizeLongText(object.imageUrl, { max: 1500, fallback: "" });
  const imageAlt = normalizeLongText(object.imageAlt, { max: 300, fallback: "" });
  const lessonsRaw = toSafeArray(object.lessons);

  if (!title) {
    throw createLmsError("LMS_COURSE_INVALID", "Course title is required.");
  }

  if (requireLessons && lessonsRaw.length === 0) {
    throw createLmsError("LMS_COURSE_INVALID", "A course must include at least one lesson.");
  }

  const usedLessonKeys = new Set();
  const lessons = lessonsRaw.map((lesson, lessonIndex) =>
    normalizeLessonDraft(lesson, {
      lessonIndex,
      usedLessonKeys,
      strictQuiz,
    }),
  );

  return {
    title,
    description,
    imageUrl,
    imageAlt,
    lessons,
  };
}

function sanitizeCourseSnapshotForLearner(content) {
  const object = toSafeObject(content, {});
  const lessons = toSafeArray(object.lessons).map((lesson) => {
    const lessonObject = toSafeObject(lesson, {});
    const quiz = toSafeObject(lessonObject.quiz, {});

    return {
      key: lessonObject.key,
      title: lessonObject.title,
      youtubeVideoId: lessonObject.youtubeVideoId,
      youtubeUrl: lessonObject.youtubeUrl,
      transcript: lessonObject.transcript || "",
      script: lessonObject.script || "",
      materialsText: lessonObject.materialsText || "",
      images: toSafeArray(lessonObject.images).map((image) => ({
        url: normalizeLongText(image?.url, { max: 1500, fallback: "" }),
        alt: normalizeLongText(image?.alt, { max: 300, fallback: "" }),
      })),
      quiz: {
        passThreshold: clamp(Number(quiz.passThreshold || DEFAULT_LESSON_PASS_THRESHOLD), 0, 100),
        questions: toSafeArray(quiz.questions).map((question) => ({
          id: question?.id,
          prompt: question?.prompt,
          type: question?.type,
          imageUrl: normalizeLongText(question?.imageUrl, { max: 1500, fallback: "" }),
          imageAlt: normalizeLongText(question?.imageAlt, { max: 300, fallback: "" }),
          options: toSafeArray(question?.options).map((option) => ({
            id: option?.id,
            text: option?.text,
          })),
        })),
      },
    };
  });

  return {
    title: normalizeLongText(object.title, { max: 250, fallback: "" }),
    description: normalizeLongText(object.description, { max: 3000, fallback: "" }),
    imageUrl: normalizeLongText(object.imageUrl, { max: 1500, fallback: "" }),
    imageAlt: normalizeLongText(object.imageAlt, { max: 300, fallback: "" }),
    lessons,
  };
}

function mapCourseRow(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    title: row.title,
    description: row.description || "",
    content: toSafeObject(row.content_json, {}),
    latestPublishedVersionId: row.latest_published_version_id ? String(row.latest_published_version_id) : null,
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    updatedByUserId: row.updated_by_user_id ? String(row.updated_by_user_id) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapCourseVersionRow(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    courseId: String(row.course_id),
    versionNumber: Number(row.version_number || 0),
    title: row.title,
    description: row.description || "",
    content: toSafeObject(row.content_json, {}),
    publishedByUserId: row.published_by_user_id ? String(row.published_by_user_id) : null,
    publishedAt: row.published_at,
    createdAt: row.created_at,
  };
}

function mapAssignmentRow(row) {
  if (!row) return null;

  return {
    id: String(row.id),
    courseId: String(row.course_id),
    courseVersionId: String(row.course_version_id),
    employeeUserId: String(row.employee_user_id),
    assignedByUserId: row.assigned_by_user_id ? String(row.assigned_by_user_id) : null,
    dueDate: row.due_date ? String(row.due_date).slice(0, 10) : null,
    status: ASSIGNMENT_STATUS_SET.has(String(row.status || "").toLowerCase())
      ? String(row.status || "").toLowerCase()
      : "assigned",
    startedAt: row.started_at,
    completedAt: row.completed_at,
    totalTimeSpentSeconds: Math.max(0, Number(row.total_time_spent_seconds || 0)),
    employeeTimezone: normalizeEmployeeTimezone(row.employee_timezone || "UTC"),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapLessonProgressRow(row) {
  if (!row) return null;
  const normalizedStatus = LESSON_PROGRESS_STATUS_SET.has(String(row.status || "").toLowerCase())
    ? String(row.status || "").toLowerCase()
    : "locked";

  return {
    id: String(row.id),
    assignmentId: String(row.assignment_id),
    lessonKey: row.lesson_key,
    lessonIndex: Number(row.lesson_index || 0),
    status: normalizedStatus,
    attemptsCount: Math.max(0, Number(row.attempts_count || 0)),
    bestQuizPercent: clamp(Number(row.best_quiz_percent || 0), 0, 100),
    lastQuizPercent: row.last_quiz_percent === null ? null : clamp(Number(row.last_quiz_percent || 0), 0, 100),
    incorrectAnswers: Math.max(0, Number(row.incorrect_answers || 0)),
    timeSpentSeconds: Math.max(0, Number(row.time_spent_seconds || 0)),
    videoWatchedPercent: clamp(Number(row.video_watched_percent || 0), 0, 100),
    videoEnded: Boolean(row.video_ended),
    scrollCompleted: Boolean(row.scroll_completed),
    quizPassed: Boolean(row.quiz_passed),
    currentAttemptId: row.current_attempt_id ? String(row.current_attempt_id) : null,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapLessonAttemptRow(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    assignmentId: String(row.assignment_id),
    lessonKey: row.lesson_key,
    lessonIndex: Number(row.lesson_index || 0),
    attemptNumber: Math.max(1, Number(row.attempt_number || 1)),
    startedAt: row.started_at,
    endedAt: row.ended_at,
    elapsedSeconds: Math.max(0, Number(row.elapsed_seconds || 0)),
    videoWatchedPercent: clamp(Number(row.video_watched_percent || 0), 0, 100),
    videoEnded: Boolean(row.video_ended),
    scrollCompleted: Boolean(row.scroll_completed),
    quizSubmissionCount: Math.max(0, Number(row.quiz_submission_count || 0)),
    quizPassed: Boolean(row.quiz_passed),
    quizScorePercent: row.quiz_score_percent === null ? null : clamp(Number(row.quiz_score_percent || 0), 0, 100),
    incorrectAnswers: Math.max(0, Number(row.incorrect_answers || 0)),
    isCompleted: Boolean(row.is_completed),
    rawProgress: toSafeObject(row.raw_progress_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function buildAssignmentMetrics({ assignment, lessons, progressRows, now = new Date() }) {
  const lessonCount = lessons.length;
  const completedLessons = progressRows.filter((progress) => progress.status === "completed").length;
  const lessonCompletionPercent = lessonCount > 0 ? round2((completedLessons / lessonCount) * 100) : 0;
  const totalAttempts = progressRows.reduce((sum, progress) => sum + Number(progress.attemptsCount || 0), 0);
  const totalIncorrectAnswers = progressRows.reduce((sum, progress) => sum + Number(progress.incorrectAnswers || 0), 0);
  const totalVideoWatchedPercent = progressRows.reduce((sum, progress) => sum + Number(progress.videoWatchedPercent || 0), 0);
  const videoAverageWatchedPercent = lessonCount > 0 ? round2(totalVideoWatchedPercent / lessonCount) : 0;
  const videoLessonsFullyWatched = progressRows.filter(
    (progress) =>
      Number(progress.videoWatchedPercent || 0) >= VIDEO_WATCH_COMPLETE_THRESHOLD &&
      Boolean(progress.videoEnded),
  ).length;
  const videoCompletionPercent = lessonCount > 0 ? round2((videoLessonsFullyWatched / lessonCount) * 100) : 0;

  const quizValues = progressRows.map((progress) => Number(progress.bestQuizPercent || 0));
  const quizComponent = lessonCount > 0
    ? round2(quizValues.reduce((sum, value) => sum + value, 0) / lessonCount)
    : 0;

  const dueState = computeAssignmentDueState({
    dueDate: assignment.dueDate,
    completedAt: assignment.completedAt,
    timeZone: assignment.employeeTimezone,
    now,
  });

  const onTimeComponent = !assignment.dueDate || ["completed_on_time", "none", "upcoming", "due"].includes(dueState)
    ? 100
    : 0;

  const denominator = Math.max(totalAttempts || 0, lessonCount || 0, 1);
  const efficiencyComponent = round2(clamp((100 * lessonCount) / denominator, 0, 100));

  const compositeGrade = computeCompositeGrade({
    quizComponent,
    onTimeComponent,
    efficiencyComponent,
  });

  const elapsedCompletionSeconds = assignment.startedAt && assignment.completedAt
    ? Math.max(0, Math.round((new Date(assignment.completedAt).getTime() - new Date(assignment.startedAt).getTime()) / 1000))
    : null;

  return {
    lessonCount,
    completedLessons,
    lessonCompletionPercent,
    totalAttempts,
    totalIncorrectAnswers,
    quizComponent,
    videoAverageWatchedPercent,
    videoLessonsFullyWatched,
    videoCompletionPercent,
    onTimeComponent,
    efficiencyComponent,
    compositeGrade,
    dueState,
    displayStatus: deriveAssignmentDisplayStatus({ assignmentStatus: assignment.status, dueState }),
    elapsedCompletionSeconds,
  };
}

function evaluateQuizSubmission({ lessonQuiz, answersByQuestionId }) {
  const questions = toSafeArray(lessonQuiz?.questions);
  const totalQuestions = questions.length;

  if (totalQuestions === 0) {
    return {
      totalQuestions: 0,
      correctCount: 0,
      incorrectCount: 0,
      scorePercent: 100,
      passed: true,
      perQuestion: [],
    };
  }

  const results = questions.map((question) => {
    const selected = Array.from(new Set(toSafeArray(answersByQuestionId[question.id]).map((value) => String(value || "").trim()).filter(Boolean)));
    const selectedSet = new Set(selected);

    const options = toSafeArray(question.options);
    const correctOptionIds = options.filter((option) => option?.isCorrect).map((option) => String(option.id || "").trim());
    const correctSet = new Set(correctOptionIds);

    let isCorrect = false;
    if (question.type === "single_select") {
      isCorrect = selected.length === 1 && correctSet.size === 1 && correctSet.has(selected[0]);
    } else {
      if (selectedSet.size === correctSet.size) {
        isCorrect = true;
        for (const optionId of correctSet) {
          if (!selectedSet.has(optionId)) {
            isCorrect = false;
            break;
          }
        }
      }
    }

    return {
      questionId: question.id,
      selectedOptionIds: selected,
      correctOptionIds,
      isCorrect,
    };
  });

  const correctCount = results.filter((result) => result.isCorrect).length;
  const incorrectCount = Math.max(0, totalQuestions - correctCount);
  const scorePercent = round2((correctCount / Math.max(totalQuestions, 1)) * 100);
  const passThreshold = clamp(Number(lessonQuiz?.passThreshold || DEFAULT_LESSON_PASS_THRESHOLD), 0, 100);

  return {
    totalQuestions,
    correctCount,
    incorrectCount,
    scorePercent,
    passed: scorePercent >= passThreshold,
    passThreshold,
    perQuestion: results,
  };
}

async function listLessonProgressRows(assignmentId) {
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      id,
      assignment_id,
      lesson_key,
      lesson_index,
      status,
      attempts_count,
      best_quiz_percent,
      last_quiz_percent,
      incorrect_answers,
      time_spent_seconds,
      video_watched_percent,
      video_ended,
      scroll_completed,
      quiz_passed,
      current_attempt_id,
      completed_at,
      created_at,
      updated_at
    FROM lms_lesson_progress
    WHERE assignment_id = ${assignmentId}
    ORDER BY lesson_index ASC, created_at ASC
  `;

  return rows.map(mapLessonProgressRow);
}

async function listLessonProgressRowsForAssignments(assignmentIds) {
  const ids = [...new Set((assignmentIds || []).map(String).filter(isBigIntId))];
  if (!ids.length) return new Map();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      id, assignment_id, lesson_key, lesson_index, status, attempts_count,
      best_quiz_percent, last_quiz_percent, incorrect_answers, time_spent_seconds,
      video_watched_percent, video_ended, scroll_completed, quiz_passed,
      current_attempt_id, completed_at, created_at, updated_at
    FROM lms_lesson_progress
    WHERE assignment_id = ANY(${ids}::bigint[])
    ORDER BY assignment_id, lesson_index ASC, created_at ASC
  `;
  const grouped = new Map(ids.map((id) => [id, []]));
  for (const row of rows) {
    const key = String(row.assignment_id);
    const list = grouped.get(key) || [];
    list.push(mapLessonProgressRow(row));
    grouped.set(key, list);
  }
  return grouped;
}

async function loadVersionLessons(versionIds) {
  const ids = [...new Set((versionIds || []).map(String).filter(isBigIntId))];
  if (!ids.length) return new Map();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT id, content_json
    FROM lms_course_versions
    WHERE id = ANY(${ids}::bigint[])
  `;
  return new Map(rows.map((row) => [
    String(row.id),
    toSafeArray(toSafeObject(row.content_json, {}).lessons),
  ]));
}

async function listLessonAttemptRows(assignmentId, lessonKey = null) {
  const sql = getSqlClient();
  const rows = lessonKey
    ? await sql`
        SELECT
          id,
          assignment_id,
          lesson_key,
          lesson_index,
          attempt_number,
          started_at,
          ended_at,
          elapsed_seconds,
          video_watched_percent,
          video_ended,
          scroll_completed,
          quiz_submission_count,
          quiz_passed,
          quiz_score_percent,
          incorrect_answers,
          is_completed,
          raw_progress_json,
          created_at,
          updated_at
        FROM lms_lesson_attempts
        WHERE assignment_id = ${assignmentId}
          AND lesson_key = ${lessonKey}
        ORDER BY attempt_number ASC
      `
    : await sql`
        SELECT
          id,
          assignment_id,
          lesson_key,
          lesson_index,
          attempt_number,
          started_at,
          ended_at,
          elapsed_seconds,
          video_watched_percent,
          video_ended,
          scroll_completed,
          quiz_submission_count,
          quiz_passed,
          quiz_score_percent,
          incorrect_answers,
          is_completed,
          raw_progress_json,
          created_at,
          updated_at
        FROM lms_lesson_attempts
        WHERE assignment_id = ${assignmentId}
        ORDER BY lesson_index ASC, attempt_number ASC
      `;

  return rows.map(mapLessonAttemptRow);
}

async function findLmsAssignmentRow({ assignmentId, employeeUserId = null } = {}) {
  const normalizedAssignmentId = String(assignmentId || "").trim();
  if (!isBigIntId(normalizedAssignmentId)) return null;

  const sql = getSqlClient();
  const rows = employeeUserId && isBigIntId(employeeUserId)
    ? await sql`
        SELECT
          a.id,
          a.course_id,
          a.course_version_id,
          a.employee_user_id,
          a.assigned_by_user_id,
          a.due_date,
          a.status,
          a.started_at,
          a.completed_at,
          a.total_time_spent_seconds,
          a.employee_timezone,
          a.created_at,
          a.updated_at,
          c.title AS course_title,
          c.description AS course_description,
          v.version_number,
          v.title AS version_title,
          v.description AS version_description,
          v.content_json AS version_content_json
        FROM lms_course_assignments a
        INNER JOIN lms_courses c ON c.id = a.course_id
        INNER JOIN lms_course_versions v ON v.id = a.course_version_id
        WHERE a.id = ${normalizedAssignmentId}
          AND a.employee_user_id = ${employeeUserId}
        LIMIT 1
      `
    : await sql`
        SELECT
          a.id,
          a.course_id,
          a.course_version_id,
          a.employee_user_id,
          a.assigned_by_user_id,
          a.due_date,
          a.status,
          a.started_at,
          a.completed_at,
          a.total_time_spent_seconds,
          a.employee_timezone,
          a.created_at,
          a.updated_at,
          c.title AS course_title,
          c.description AS course_description,
          v.version_number,
          v.title AS version_title,
          v.description AS version_description,
          v.content_json AS version_content_json
        FROM lms_course_assignments a
        INNER JOIN lms_courses c ON c.id = a.course_id
        INNER JOIN lms_course_versions v ON v.id = a.course_version_id
        WHERE a.id = ${normalizedAssignmentId}
        LIMIT 1
      `;

  const row = rows[0];
  if (!row) return null;

  const assignment = mapAssignmentRow(row);
  return {
    assignment,
    course: {
      id: String(row.course_id),
      title: row.course_title,
      description: row.course_description || "",
    },
    version: {
      id: String(row.course_version_id),
      versionNumber: Number(row.version_number || 0),
      title: row.version_title,
      description: row.version_description || "",
      content: toSafeObject(row.version_content_json, {}),
    },
  };
}

async function seedLessonProgressRows({ assignmentId, lessons }) {
  const sql = getSqlClient();

  for (let index = 0; index < lessons.length; index += 1) {
    const lesson = lessons[index];
    const status = index === 0 ? "available" : "locked";

    await sql`
      INSERT INTO lms_lesson_progress (
        assignment_id,
        lesson_key,
        lesson_index,
        status,
        attempts_count,
        best_quiz_percent,
        last_quiz_percent,
        incorrect_answers,
        time_spent_seconds,
        video_watched_percent,
        video_ended,
        scroll_completed,
        quiz_passed,
        current_attempt_id
      )
      VALUES (
        ${assignmentId},
        ${lesson.key},
        ${index},
        ${status},
        0,
        0,
        null,
        0,
        0,
        0,
        FALSE,
        FALSE,
        FALSE,
        null
      )
      ON CONFLICT (assignment_id, lesson_key)
      DO NOTHING
    `;
  }
}

async function resetAssignmentLessonProgress({ assignmentId, lessons }) {
  const sql = getSqlClient();
  await sql`DELETE FROM lms_lesson_attempts WHERE assignment_id = ${assignmentId}`;
  await sql`DELETE FROM lms_lesson_progress WHERE assignment_id = ${assignmentId}`;
  await seedLessonProgressRows({ assignmentId, lessons });
}

function findLessonByKey(lessons, lessonKey) {
  return lessons.find((lesson) => String(lesson.key || "") === String(lessonKey || "")) || null;
}

function buildAnswersMap(rawAnswers) {
  const map = {};

  for (const answer of toSafeArray(rawAnswers)) {
    const object = toSafeObject(answer, {});
    const questionId = normalizeString(object.questionId, { max: 120, fallback: "" });
    if (!questionId) continue;

    const selected = toSafeArray(object.selectedOptionIds)
      .map((value) => normalizeString(value, { max: 120, fallback: "" }))
      .filter(Boolean);

    map[questionId] = selected;
  }

  return map;
}

function buildLessonPayloadForEmployee({ lesson, progress, index }) {
  const normalizedProgress = progress || {
    status: index === 0 ? "available" : "locked",
    attemptsCount: 0,
    bestQuizPercent: 0,
    lastQuizPercent: null,
    incorrectAnswers: 0,
    timeSpentSeconds: 0,
    videoWatchedPercent: 0,
    videoEnded: false,
    scrollCompleted: false,
    quizPassed: false,
    currentAttemptId: null,
    completedAt: null,
  };

  return {
    key: lesson.key,
    index,
    title: lesson.title,
    youtubeVideoId: lesson.youtubeVideoId,
    youtubeUrl: lesson.youtubeUrl,
    transcript: lesson.transcript || "",
    script: lesson.script || "",
    materialsText: lesson.materialsText || "",
    images: toSafeArray(lesson.images),
    quiz: {
      passThreshold: clamp(Number(lesson?.quiz?.passThreshold || DEFAULT_LESSON_PASS_THRESHOLD), 0, 100),
      questions: toSafeArray(lesson?.quiz?.questions).map((question) => ({
        id: question.id,
        prompt: question.prompt,
        type: question.type,
        imageUrl: normalizeLongText(question?.imageUrl, { max: 1500, fallback: "" }),
        imageAlt: normalizeLongText(question?.imageAlt, { max: 300, fallback: "" }),
        options: toSafeArray(question.options).map((option) => ({
          id: option.id,
          text: option.text,
        })),
      })),
    },
    progress: {
      status: normalizedProgress.status,
      attemptsCount: normalizedProgress.attemptsCount,
      bestQuizPercent: normalizedProgress.bestQuizPercent,
      lastQuizPercent: normalizedProgress.lastQuizPercent,
      incorrectAnswers: normalizedProgress.incorrectAnswers,
      timeSpentSeconds: normalizedProgress.timeSpentSeconds,
      videoWatchedPercent: normalizedProgress.videoWatchedPercent,
      videoEnded: normalizedProgress.videoEnded,
      scrollCompleted: normalizedProgress.scrollCompleted,
      quizPassed: normalizedProgress.quizPassed,
      currentAttemptId: normalizedProgress.currentAttemptId,
      completedAt: normalizedProgress.completedAt,
    },
  };
}

function getHelpEmailAddress() {
  const configured = normalizeString(process.env.LMS_HELP_EMAIL, { max: 320, fallback: "" }).toLowerCase();
  if (configured && configured.includes("@")) return configured;
  return process.env.PORTAL_OWNER_EMAIL || "";
}

export async function ensureLmsSchema() {
  if (lmsSchemaReady) return;
  if (lmsSchemaReadyPromise) {
    await lmsSchemaReadyPromise;
    return;
  }

  lmsSchemaReadyPromise = (async () => {
    const sql = getSqlClient();
    if (await isRuntimeSchemaCurrent(sql, "lms", LMS_SCHEMA_VERSION)) {
      lmsSchemaReady = true;
      return;
    }

    await ensureStaffSchema();

  await sql`
    CREATE TABLE IF NOT EXISTS lms_pm_playbook_reads (
      user_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
      section_id TEXT NOT NULL,
      PRIMARY KEY (user_id, section_id)
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS lms_courses (
      id BIGSERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NULL,
      content_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      latest_published_version_id BIGINT NULL,
      created_by_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
      updated_by_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`ALTER TABLE lms_courses ADD COLUMN IF NOT EXISTS description TEXT`;
  await sql`ALTER TABLE lms_courses ADD COLUMN IF NOT EXISTS content_json JSONB`;
  await sql`ALTER TABLE lms_courses ADD COLUMN IF NOT EXISTS latest_published_version_id BIGINT`;
  await sql`ALTER TABLE lms_courses ADD COLUMN IF NOT EXISTS created_by_user_id BIGINT`;
  await sql`ALTER TABLE lms_courses ADD COLUMN IF NOT EXISTS updated_by_user_id BIGINT`;
  await sql`UPDATE lms_courses SET content_json = '{}'::jsonb WHERE content_json IS NULL`;

  await sql`
    CREATE TABLE IF NOT EXISTS lms_course_versions (
      id BIGSERIAL PRIMARY KEY,
      course_id BIGINT NOT NULL REFERENCES lms_courses(id) ON DELETE CASCADE,
      version_number INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NULL,
      content_json JSONB NOT NULL,
      published_by_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
      published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (course_id, version_number)
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS lms_course_versions_course_idx
    ON lms_course_versions (course_id, version_number DESC)
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS lms_course_assignments (
      id BIGSERIAL PRIMARY KEY,
      course_id BIGINT NOT NULL REFERENCES lms_courses(id) ON DELETE CASCADE,
      course_version_id BIGINT NOT NULL REFERENCES lms_course_versions(id) ON DELETE RESTRICT,
      employee_user_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
      assigned_by_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
      due_date DATE NULL,
      status TEXT NOT NULL DEFAULT 'assigned',
      started_at TIMESTAMPTZ NULL,
      completed_at TIMESTAMPTZ NULL,
      total_time_spent_seconds INTEGER NOT NULL DEFAULT 0,
      employee_timezone TEXT NOT NULL DEFAULT 'UTC',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`ALTER TABLE lms_course_assignments ADD COLUMN IF NOT EXISTS due_date DATE`;
  await sql`ALTER TABLE lms_course_assignments ADD COLUMN IF NOT EXISTS status TEXT`;
  await sql`ALTER TABLE lms_course_assignments ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ`;
  await sql`ALTER TABLE lms_course_assignments ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ`;
  await sql`ALTER TABLE lms_course_assignments ADD COLUMN IF NOT EXISTS total_time_spent_seconds INTEGER`;
  await sql`ALTER TABLE lms_course_assignments ADD COLUMN IF NOT EXISTS employee_timezone TEXT`;
  await sql`UPDATE lms_course_assignments SET status = 'assigned' WHERE status IS NULL`;
  await sql`UPDATE lms_course_assignments SET total_time_spent_seconds = 0 WHERE total_time_spent_seconds IS NULL`;
  await sql`UPDATE lms_course_assignments SET employee_timezone = 'UTC' WHERE employee_timezone IS NULL`;

  await sql`
    CREATE INDEX IF NOT EXISTS lms_course_assignments_employee_idx
    ON lms_course_assignments (employee_user_id, created_at DESC)
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS lms_course_assignments_course_idx
    ON lms_course_assignments (course_id, created_at DESC)
  `;

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS lms_course_assignments_active_unique_idx
    ON lms_course_assignments (course_id, employee_user_id)
    WHERE completed_at IS NULL
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS lms_lesson_progress (
      id BIGSERIAL PRIMARY KEY,
      assignment_id BIGINT NOT NULL REFERENCES lms_course_assignments(id) ON DELETE CASCADE,
      lesson_key TEXT NOT NULL,
      lesson_index INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'locked',
      attempts_count INTEGER NOT NULL DEFAULT 0,
      best_quiz_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
      last_quiz_percent NUMERIC(5,2) NULL,
      incorrect_answers INTEGER NOT NULL DEFAULT 0,
      time_spent_seconds INTEGER NOT NULL DEFAULT 0,
      video_watched_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
      video_ended BOOLEAN NOT NULL DEFAULT FALSE,
      scroll_completed BOOLEAN NOT NULL DEFAULT FALSE,
      quiz_passed BOOLEAN NOT NULL DEFAULT FALSE,
      current_attempt_id BIGINT NULL,
      completed_at TIMESTAMPTZ NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (assignment_id, lesson_key)
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS lms_lesson_progress_assignment_idx
    ON lms_lesson_progress (assignment_id, lesson_index)
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS lms_lesson_attempts (
      id BIGSERIAL PRIMARY KEY,
      assignment_id BIGINT NOT NULL REFERENCES lms_course_assignments(id) ON DELETE CASCADE,
      lesson_key TEXT NOT NULL,
      lesson_index INTEGER NOT NULL DEFAULT 0,
      attempt_number INTEGER NOT NULL,
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      ended_at TIMESTAMPTZ NULL,
      elapsed_seconds INTEGER NOT NULL DEFAULT 0,
      video_watched_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
      video_ended BOOLEAN NOT NULL DEFAULT FALSE,
      scroll_completed BOOLEAN NOT NULL DEFAULT FALSE,
      quiz_submission_count INTEGER NOT NULL DEFAULT 0,
      quiz_passed BOOLEAN NOT NULL DEFAULT FALSE,
      quiz_score_percent NUMERIC(5,2) NULL,
      incorrect_answers INTEGER NOT NULL DEFAULT 0,
      is_completed BOOLEAN NOT NULL DEFAULT FALSE,
      raw_progress_json JSONB NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (assignment_id, lesson_key, attempt_number)
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS lms_lesson_attempts_assignment_lesson_idx
    ON lms_lesson_attempts (assignment_id, lesson_key, attempt_number DESC)
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS lms_lesson_attempts_assignment_idx
    ON lms_lesson_attempts (assignment_id, lesson_index)
  `;

    await markRuntimeSchemaCurrent(sql, "lms", LMS_SCHEMA_VERSION);
    lmsSchemaReady = true;
  })().catch((error) => {
    lmsSchemaReadyPromise = null;
    throw error;
  });

  await lmsSchemaReadyPromise;
}

export async function listLmsCourses({ limit = 200 } = {}) {
  await ensureLmsSchema();

  const sql = getSqlClient();
  const normalizedLimit = Math.max(1, Math.min(500, Number(limit) || 200));

  const rows = await sql`
    SELECT
      c.id,
      c.title,
      c.description,
      c.content_json,
      c.latest_published_version_id,
      c.created_by_user_id,
      c.updated_by_user_id,
      c.created_at,
      c.updated_at,
      v.version_number AS latest_version_number,
      v.published_at AS latest_published_at
    FROM lms_courses c
    LEFT JOIN lms_course_versions v
      ON v.id = c.latest_published_version_id
    ORDER BY c.updated_at DESC, c.id DESC
    LIMIT ${normalizedLimit}
  `;

  return rows.map((row) => {
    const course = mapCourseRow(row);
    const lessons = toSafeArray(course.content?.lessons);
    return {
      ...course,
      lessonsCount: lessons.length,
      latestPublishedVersion: row.latest_published_version_id
        ? {
            id: String(row.latest_published_version_id),
            versionNumber: Number(row.latest_version_number || 0),
            publishedAt: row.latest_published_at,
          }
        : null,
    };
  });
}

export async function findLmsCourseById(courseId) {
  const normalizedCourseId = String(courseId || "").trim();
  if (!isBigIntId(normalizedCourseId)) return null;

  await ensureLmsSchema();

  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      c.id,
      c.title,
      c.description,
      c.content_json,
      c.latest_published_version_id,
      c.created_by_user_id,
      c.updated_by_user_id,
      c.created_at,
      c.updated_at,
      v.version_number AS latest_version_number,
      v.published_at AS latest_published_at
    FROM lms_courses c
    LEFT JOIN lms_course_versions v
      ON v.id = c.latest_published_version_id
    WHERE c.id = ${normalizedCourseId}
    LIMIT 1
  `;

  const row = rows[0];
  if (!row) return null;

  const course = mapCourseRow(row);
  return {
    ...course,
    latestPublishedVersion: row.latest_published_version_id
      ? {
          id: String(row.latest_published_version_id),
          versionNumber: Number(row.latest_version_number || 0),
          publishedAt: row.latest_published_at,
        }
      : null,
  };
}

export async function createLmsCourse({ title, description = "", imageUrl = "", imageAlt = "", lessons = [], actorUserId = null } = {}) {
  await ensureLmsSchema();

  // Draft creation is intentionally lenient so admins can save incremental course edits.
  const normalized = validateLmsCourseDraft({ title, description, imageUrl, imageAlt, lessons }, { requireLessons: true, strictQuiz: false });
  const normalizedActorUserId = await resolveExistingStaffUserId(actorUserId);
  const sql = getSqlClient();

  const rows = await sql`
    INSERT INTO lms_courses (
      title,
      description,
      content_json,
      created_by_user_id,
      updated_by_user_id
    )
    VALUES (
      ${normalized.title},
      ${normalized.description || null},
      ${JSON.stringify(normalized)}::jsonb,
      ${normalizedActorUserId},
      ${normalizedActorUserId}
    )
    RETURNING
      id,
      title,
      description,
      content_json,
      latest_published_version_id,
      created_by_user_id,
      updated_by_user_id,
      created_at,
      updated_at
  `;

  return mapCourseRow(rows[0]);
}

export async function updateLmsCourse({ courseId, patch = {}, actorUserId = null } = {}) {
  const existing = await findLmsCourseById(courseId);
  if (!existing) {
    throw createLmsError("LMS_COURSE_NOT_FOUND", "Course not found.");
  }

  const content = toSafeObject(existing.content, {});
  const lessons = patch.lessons !== undefined ? toSafeArray(patch.lessons) : toSafeArray(content.lessons);

  const normalized = validateLmsCourseDraft(
    {
      title: patch.title !== undefined ? patch.title : existing.title,
      description: patch.description !== undefined ? patch.description : existing.description,
      imageUrl: patch.imageUrl !== undefined ? patch.imageUrl : content.imageUrl,
      imageAlt: patch.imageAlt !== undefined ? patch.imageAlt : content.imageAlt,
      lessons,
    },
    { requireLessons: true, strictQuiz: false },
  );
  const normalizedActorUserId = await resolveExistingStaffUserId(actorUserId);

  const sql = getSqlClient();
  const rows = await sql`
    UPDATE lms_courses
    SET
      title = ${normalized.title},
      description = ${normalized.description || null},
      content_json = ${JSON.stringify(normalized)}::jsonb,
      updated_by_user_id = ${normalizedActorUserId || existing.updatedByUserId},
      updated_at = NOW()
    WHERE id = ${existing.id}
    RETURNING
      id,
      title,
      description,
      content_json,
      latest_published_version_id,
      created_by_user_id,
      updated_by_user_id,
      created_at,
      updated_at
  `;

  return mapCourseRow(rows[0]);
}

export async function deleteLmsCourse({ courseId, actorUserId = null } = {}) {
  const existing = await findLmsCourseById(courseId);
  if (!existing) {
    throw createLmsError("LMS_COURSE_NOT_FOUND", "Course not found.");
  }

  await ensureLmsSchema();
  const normalizedActorUserId = await resolveExistingStaffUserId(actorUserId);
  const sql = getSqlClient();

  const assignmentRows = await sql`
    SELECT id
    FROM lms_course_assignments
    WHERE course_id = ${existing.id}
    LIMIT 1
  `;
  if (assignmentRows[0]?.id) {
    throw createLmsError(
      "LMS_COURSE_DELETE_HAS_ASSIGNMENTS",
      "Course cannot be deleted because it has employee assignments.",
    );
  }

  await sql`
    DELETE FROM lms_course_versions
    WHERE course_id = ${existing.id}
  `;

  const deletedRows = await sql`
    DELETE FROM lms_courses
    WHERE id = ${existing.id}
    RETURNING id
  `;
  if (!deletedRows[0]?.id) {
    throw createLmsError("LMS_COURSE_NOT_FOUND", "Course not found.");
  }

  return {
    id: existing.id,
    title: existing.title,
    description: existing.description,
    deletedByUserId: normalizedActorUserId,
  };
}

export async function publishLmsCourse({ courseId, actorUserId = null } = {}) {
  const existing = await findLmsCourseById(courseId);
  if (!existing) {
    throw createLmsError("LMS_COURSE_NOT_FOUND", "Course not found.");
  }

  const normalized = validateLmsCourseDraft(
    {
      title: existing.title,
      description: existing.description,
      imageUrl: existing.content?.imageUrl,
      imageAlt: existing.content?.imageAlt,
      lessons: toSafeArray(existing.content?.lessons),
    },
    { requireLessons: true, strictQuiz: true },
  );
  const normalizedActorUserId = await resolveExistingStaffUserId(actorUserId);

  const sql = getSqlClient();
  const maxVersionRows = await sql`
    SELECT COALESCE(MAX(version_number), 0) AS max_version
    FROM lms_course_versions
    WHERE course_id = ${existing.id}
  `;

  const nextVersionNumber = Number(maxVersionRows[0]?.max_version || 0) + 1;
  const snapshot = {
    title: normalized.title,
    description: normalized.description,
    lessons: normalized.lessons,
  };

  const versionRows = await sql`
    INSERT INTO lms_course_versions (
      course_id,
      version_number,
      title,
      description,
      content_json,
      published_by_user_id
    )
    VALUES (
      ${existing.id},
      ${nextVersionNumber},
      ${snapshot.title},
      ${snapshot.description || null},
      ${JSON.stringify(snapshot)}::jsonb,
      ${normalizedActorUserId}
    )
    RETURNING
      id,
      course_id,
      version_number,
      title,
      description,
      content_json,
      published_by_user_id,
      published_at,
      created_at
  `;

  const version = mapCourseVersionRow(versionRows[0]);

  await sql`
    UPDATE lms_courses
    SET
      title = ${snapshot.title},
      description = ${snapshot.description || null},
      content_json = ${JSON.stringify(snapshot)}::jsonb,
      latest_published_version_id = ${version.id},
      updated_by_user_id = ${normalizedActorUserId || existing.updatedByUserId},
      updated_at = NOW()
    WHERE id = ${existing.id}
  `;

  return version;
}

async function findLatestPublishedVersionByCourseId(courseId) {
  const normalizedCourseId = String(courseId || "").trim();
  if (!isBigIntId(normalizedCourseId)) return null;

  await ensureLmsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      v.id,
      v.course_id,
      v.version_number,
      v.title,
      v.description,
      v.content_json,
      v.published_by_user_id,
      v.published_at,
      v.created_at
    FROM lms_course_versions v
    INNER JOIN lms_courses c
      ON c.latest_published_version_id = v.id
    WHERE c.id = ${normalizedCourseId}
    LIMIT 1
  `;

  return mapCourseVersionRow(rows[0]);
}

async function assertActiveEmployeeIds(employeeUserIds) {
  const normalizedUniqueIds = Array.from(
    new Set(
      toSafeArray(employeeUserIds)
        .map((id) => String(id || "").trim())
        .filter((id) => isBigIntId(id)),
    ),
  );

  if (normalizedUniqueIds.length === 0) {
    throw createLmsError("LMS_ASSIGN_INVALID_EMPLOYEES", "At least one valid employee id is required.");
  }

  const sql = getSqlClient();
  const foundRows = [];
  for (const id of normalizedUniqueIds) {
    const rows = await sql`
      SELECT id, role, CASE WHEN is_active THEN 'active' ELSE 'inactive' END AS status
      FROM portal_users
      WHERE id = ${id}
      LIMIT 1
    `;

    if (!rows[0]) {
      throw createLmsError("LMS_ASSIGN_INVALID_EMPLOYEES", `Employee '${id}' was not found.`);
    }

    const role = String(rows[0].role || "").toLowerCase();
    const status = String(rows[0].status || "").toLowerCase();
    if (!["employee", "admin"].includes(role) || status !== "active") {
      throw createLmsError("LMS_ASSIGN_INVALID_EMPLOYEES", `User '${id}' must be an active staff member.`);
    }

    foundRows.push(id);
  }

  return foundRows;
}

export async function assignLmsCourseToEmployees({
  courseId,
  employeeUserIds = [],
  dueDate = null,
  actorUserId = null,
} = {}) {
  const course = await findLmsCourseById(courseId);
  if (!course) {
    throw createLmsError("LMS_COURSE_NOT_FOUND", "Course not found.");
  }

  const version = await findLatestPublishedVersionByCourseId(course.id);
  if (!version) {
    throw createLmsError("LMS_COURSE_NOT_PUBLISHED", "Course must be published before assignment.");
  }

  const lessons = toSafeArray(version.content?.lessons);
  if (lessons.length === 0) {
    throw createLmsError("LMS_COURSE_NOT_PUBLISHED", "Published course version has no lessons.");
  }

  const normalizedEmployeeIds = await assertActiveEmployeeIds(employeeUserIds);
  const normalizedActorUserId = await resolveExistingStaffUserId(actorUserId);
  const normalizedDueDate = dueDate === null || dueDate === "" ? null : normalizeIsoDate(dueDate);
  if (dueDate !== null && dueDate !== "" && !normalizedDueDate) {
    throw createLmsError("LMS_ASSIGN_INVALID_DUE_DATE", "Due date must be in YYYY-MM-DD format.");
  }

  const sql = getSqlClient();
  const results = [];

  for (const employeeUserId of normalizedEmployeeIds) {
    const existingRows = await sql`
      SELECT
        id,
        course_id,
        course_version_id,
        employee_user_id,
        assigned_by_user_id,
        due_date,
        status,
        started_at,
        completed_at,
        total_time_spent_seconds,
        employee_timezone,
        created_at,
        updated_at
      FROM lms_course_assignments
      WHERE course_id = ${course.id}
        AND employee_user_id = ${employeeUserId}
        AND completed_at IS NULL
      LIMIT 1
    `;

    const existing = mapAssignmentRow(existingRows[0]);

    if (existing) {
      const shouldRefreshVersion =
        existing.status === "assigned" &&
        !existing.startedAt &&
        String(existing.courseVersionId) !== String(version.id);

      await sql`
        UPDATE lms_course_assignments
        SET
          due_date = ${normalizedDueDate},
          assigned_by_user_id = ${normalizedActorUserId || existing.assignedByUserId},
          course_version_id = ${shouldRefreshVersion ? version.id : existing.courseVersionId},
          updated_at = NOW()
        WHERE id = ${existing.id}
      `;

      if (shouldRefreshVersion) {
        await resetAssignmentLessonProgress({
          assignmentId: existing.id,
          lessons,
        });
      }

      const refreshedContext = await findLmsAssignmentRow({ assignmentId: existing.id });
      const progressRows = await listLessonProgressRows(existing.id);
      const metrics = buildAssignmentMetrics({
        assignment: refreshedContext.assignment,
        lessons,
        progressRows,
      });

      results.push({
        ...refreshedContext.assignment,
        course: refreshedContext.course,
        version: {
          id: refreshedContext.version.id,
          versionNumber: refreshedContext.version.versionNumber,
        },
        metrics,
      });
      continue;
    }

    const assignmentRows = await sql`
      INSERT INTO lms_course_assignments (
        course_id,
        course_version_id,
        employee_user_id,
        assigned_by_user_id,
        due_date,
        status,
        started_at,
        completed_at,
        total_time_spent_seconds,
        employee_timezone
      )
      VALUES (
        ${course.id},
        ${version.id},
        ${employeeUserId},
        ${normalizedActorUserId},
        ${normalizedDueDate},
        'assigned',
        null,
        null,
        0,
        'UTC'
      )
      RETURNING
        id,
        course_id,
        course_version_id,
        employee_user_id,
        assigned_by_user_id,
        due_date,
        status,
        started_at,
        completed_at,
        total_time_spent_seconds,
        employee_timezone,
        created_at,
        updated_at
    `;

    const assignment = mapAssignmentRow(assignmentRows[0]);

    await seedLessonProgressRows({
      assignmentId: assignment.id,
      lessons,
    });

    const progressRows = await listLessonProgressRows(assignment.id);
    const metrics = buildAssignmentMetrics({ assignment, lessons, progressRows });

    results.push({
      ...assignment,
      course: {
        id: course.id,
        title: course.title,
        description: course.description,
      },
      version: {
        id: version.id,
        versionNumber: version.versionNumber,
      },
      metrics,
    });
    await createStaffAccountChangeLog({
      targetUserId: employeeUserId,
      actorUserId: normalizedActorUserId,
      eventType: "academy_assignment_due",
      summary: normalizedDueDate ? `${course.title} was assigned and is due ${normalizedDueDate}.` : `${course.title} was assigned in Academy.`,
      fieldDiff: { assignmentId: assignment.id, courseId: course.id, dueDate: normalizedDueDate },
    });
  }

  return results;
}

export async function listLmsAssignmentsForAdmin({ limit = 500, now = new Date() } = {}) {
  await ensureLmsSchema();

  const sql = getSqlClient();
  const normalizedLimit = Math.max(1, Math.min(2000, Number(limit) || 500));

  const rows = await sql`
    SELECT
      a.id,
      a.course_id,
      a.course_version_id,
      a.employee_user_id,
      a.assigned_by_user_id,
      a.due_date,
      a.status,
      a.started_at,
      a.completed_at,
      a.total_time_spent_seconds,
      a.employee_timezone,
      a.created_at,
      a.updated_at,
      c.title AS course_title,
      c.description AS course_description,
      v.version_number,
      u.email AS employee_name,
      u.email AS employee_email,
      u.role AS employee_role,
      CASE WHEN u.is_active THEN 'active' ELSE 'inactive' END AS employee_status
    FROM lms_course_assignments a
    INNER JOIN lms_courses c ON c.id = a.course_id
    INNER JOIN lms_course_versions v ON v.id = a.course_version_id
    INNER JOIN portal_users u ON u.id = a.employee_user_id
    ORDER BY a.created_at DESC, a.id DESC
    LIMIT ${normalizedLimit}
  `;

  const items = [];
  const progressByAssignment = await listLessonProgressRowsForAssignments(rows.map((row) => row.id));
  const lessonsByVersion = await loadVersionLessons(rows.map((row) => row.course_version_id));

  for (const row of rows) {
    const assignment = mapAssignmentRow(row);
    const lessons = lessonsByVersion.get(String(row.course_version_id)) || [];
    const progressRows = progressByAssignment.get(assignment.id) || [];
    const metrics = buildAssignmentMetrics({ assignment, lessons, progressRows, now });

    items.push({
      ...assignment,
      course: {
        id: String(row.course_id),
        title: row.course_title,
        description: row.course_description || "",
      },
      version: {
        id: String(row.course_version_id),
        versionNumber: Number(row.version_number || 0),
      },
      employee: {
        id: String(row.employee_user_id),
        name: row.employee_name,
        email: row.employee_email,
        role: row.employee_role,
        status: row.employee_status,
      },
      metrics,
    });
  }

  return items;
}

export async function listLmsAssignmentsForEmployee({ employeeUserId, now = new Date() } = {}) {
  const normalizedEmployeeUserId = String(employeeUserId || "").trim();
  if (!isBigIntId(normalizedEmployeeUserId)) return [];

  await ensureLmsSchema();

  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      a.id,
      a.course_id,
      a.course_version_id,
      a.employee_user_id,
      a.assigned_by_user_id,
      a.due_date,
      a.status,
      a.started_at,
      a.completed_at,
      a.total_time_spent_seconds,
      a.employee_timezone,
      a.created_at,
      a.updated_at,
      c.title AS course_title,
      c.description AS course_description,
      v.version_number,
      v.content_json AS version_content_json
    FROM lms_course_assignments a
    INNER JOIN lms_courses c ON c.id = a.course_id
    INNER JOIN lms_course_versions v ON v.id = a.course_version_id
    WHERE a.employee_user_id = ${normalizedEmployeeUserId}
    ORDER BY a.created_at DESC, a.id DESC
  `;

  const items = [];
  const progressByAssignment = await listLessonProgressRowsForAssignments(rows.map((row) => row.id));
  const lessonsByVersion = await loadVersionLessons(rows.map((row) => row.course_version_id));

  for (const row of rows) {
    const assignment = mapAssignmentRow(row);
    const lessons = lessonsByVersion.get(String(row.course_version_id)) || [];
    const progressRows = progressByAssignment.get(assignment.id) || [];
    const metrics = buildAssignmentMetrics({ assignment, lessons, progressRows, now });

    items.push({
      ...assignment,
      course: {
        id: String(row.course_id),
        title: row.course_title,
        description: row.course_description || "",
        imageUrl: toSafeObject(row.version_content_json, {}).imageUrl || "",
        imageAlt: toSafeObject(row.version_content_json, {}).imageAlt || "",
      },
      version: {
        id: String(row.course_version_id),
        versionNumber: Number(row.version_number || 0),
      },
      metrics,
    });
  }

  return items;
}

export async function getLmsPendingAssignmentBadge({ employeeUserId } = {}) {
  const normalizedEmployeeUserId = String(employeeUserId || "").trim();
  if (!isBigIntId(normalizedEmployeeUserId)) return { count: 0, revision: "" };

  await ensureLmsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      COUNT(*)::integer AS count,
      COALESCE(
        MD5(STRING_AGG(
          CONCAT_WS(':', id::text, status, COALESCE(due_date::text, '')),
          '|' ORDER BY id
        )),
        ''
      ) AS revision
    FROM lms_course_assignments
    WHERE employee_user_id = ${normalizedEmployeeUserId}
      AND status <> 'completed'
  `;
  return {
    count: Number(rows[0]?.count || 0),
    revision: String(rows[0]?.revision || ""),
  };
}

export async function getLmsEmployeeHomeSummary({ employeeUserId } = {}) {
  const normalizedEmployeeUserId = String(employeeUserId || "").trim();
  if (!isBigIntId(normalizedEmployeeUserId)) {
    return { dueCount: 0, pendingCount: 0, activeCount: 0, completedCount: 0, dueItems: [] };
  }

  await ensureLmsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    WITH scoped AS (
      SELECT
        a.*,
        c.title AS course_title,
        v.content_json AS version_content_json,
        (
          a.status <> 'completed'
          AND a.due_date IS NOT NULL
          AND a.due_date <= (CURRENT_TIMESTAMP AT TIME ZONE COALESCE(NULLIF(a.employee_timezone, ''), 'UTC'))::date
        ) AS is_due
      FROM lms_course_assignments a
      INNER JOIN lms_courses c ON c.id = a.course_id
      INNER JOIN lms_course_versions v ON v.id = a.course_version_id
      WHERE a.employee_user_id = ${normalizedEmployeeUserId}
    ), due_page AS (
      SELECT
        scoped.id,
        scoped.course_title,
        scoped.due_date,
        CASE
          WHEN JSONB_TYPEOF(scoped.version_content_json->'lessons') = 'array'
            AND JSONB_ARRAY_LENGTH(scoped.version_content_json->'lessons') > 0
          THEN ROUND(
            100.0 * (
              SELECT COUNT(*)
              FROM lms_lesson_progress progress
              WHERE progress.assignment_id = scoped.id
                AND progress.status = 'completed'
            ) / JSONB_ARRAY_LENGTH(scoped.version_content_json->'lessons')
          )::integer
          ELSE 0
        END AS completion_percent
      FROM scoped
      WHERE scoped.is_due
      ORDER BY scoped.due_date ASC, scoped.id ASC
      LIMIT 3
    )
    SELECT
      COUNT(*) FILTER (WHERE scoped.is_due)::integer AS due_count,
      COUNT(*) FILTER (WHERE scoped.status <> 'completed')::integer AS pending_count,
      COUNT(*) FILTER (WHERE scoped.status = 'in_progress')::integer AS active_count,
      COUNT(*) FILTER (WHERE scoped.status = 'completed')::integer AS completed_count,
      COALESCE(
        (SELECT JSONB_AGG(TO_JSONB(due_page) ORDER BY due_date ASC, id ASC) FROM due_page),
        '[]'::jsonb
      ) AS due_items
    FROM scoped
  `;
  const row = rows[0] || {};
  return {
    dueCount: Number(row.due_count || 0),
    pendingCount: Number(row.pending_count || 0),
    activeCount: Number(row.active_count || 0),
    completedCount: Number(row.completed_count || 0),
    dueItems: (Array.isArray(row.due_items) ? row.due_items : []).map((item) => ({
      id: String(item.id || ""),
      title: item.course_title || "Academy course",
      dueDate: item.due_date || null,
      completionPercent: Number(item.completion_percent || 0),
    })),
  };
}

export async function findLmsAssignmentForEmployee({ assignmentId, employeeUserId, includeAttempts = false, now = new Date() } = {}) {
  const context = await findLmsAssignmentRow({
    assignmentId,
    employeeUserId,
  });

  if (!context) return null;

  const lessons = toSafeArray(context.version.content?.lessons);
  const progressRows = await listLessonProgressRows(context.assignment.id);
  const progressByKey = new Map(progressRows.map((row) => [row.lessonKey, row]));

  const lessonPayload = lessons.map((lesson, index) =>
    buildLessonPayloadForEmployee({
      lesson,
      progress: progressByKey.get(lesson.key),
      index,
    }),
  );

  const attempts = includeAttempts ? await listLessonAttemptRows(context.assignment.id) : [];

  const metrics = buildAssignmentMetrics({
    assignment: context.assignment,
    lessons,
    progressRows,
    now,
  });

  return {
    assignment: {
      ...context.assignment,
      metrics,
      helpEmail: getHelpEmailAddress(),
    },
    course: {
      id: context.course.id,
      title: context.version.title || context.course.title,
      description: context.version.description || context.course.description,
      imageUrl: context.version.content?.imageUrl || "",
      imageAlt: context.version.content?.imageAlt || "",
      versionId: context.version.id,
      versionNumber: context.version.versionNumber,
      lessons: lessonPayload,
    },
    attempts,
  };
}

export async function startLmsAssignment({ assignmentId, employeeUserId, timeZone = null } = {}) {
  const context = await findLmsAssignmentRow({
    assignmentId,
    employeeUserId,
  });

  if (!context) {
    throw createLmsError("LMS_ASSIGNMENT_NOT_FOUND", "Assignment not found.");
  }

  const nextTimeZone = normalizeEmployeeTimezone(timeZone || context.assignment.employeeTimezone || "UTC");
  const sql = getSqlClient();

  const rows = await sql`
    UPDATE lms_course_assignments
    SET
      status = CASE
        WHEN status = 'completed' THEN status
        ELSE 'in_progress'
      END,
      started_at = COALESCE(started_at, NOW()),
      employee_timezone = ${nextTimeZone},
      updated_at = NOW()
    WHERE id = ${context.assignment.id}
    RETURNING
      id,
      course_id,
      course_version_id,
      employee_user_id,
      assigned_by_user_id,
      due_date,
      status,
      started_at,
      completed_at,
      total_time_spent_seconds,
      employee_timezone,
      created_at,
      updated_at
  `;

  return mapAssignmentRow(rows[0]);
}

export async function restartLmsAssignment({ assignmentId, employeeUserId } = {}) {
  const context = await findLmsAssignmentRow({
    assignmentId,
    employeeUserId,
  });

  if (!context) {
    throw createLmsError("LMS_ASSIGNMENT_NOT_FOUND", "Assignment not found.");
  }

  const lessons = toSafeArray(context.version.content?.lessons);
  if (lessons.length === 0) {
    throw createLmsError("LMS_ASSIGNMENT_INVALID", "Assigned course version has no lessons.");
  }

  const sql = getSqlClient();

  await resetAssignmentLessonProgress({
    assignmentId: context.assignment.id,
    lessons,
  });

  const rows = await sql`
    UPDATE lms_course_assignments
    SET
      status = 'assigned',
      started_at = null,
      completed_at = null,
      total_time_spent_seconds = 0,
      updated_at = NOW()
    WHERE id = ${context.assignment.id}
    RETURNING
      id,
      course_id,
      course_version_id,
      employee_user_id,
      assigned_by_user_id,
      due_date,
      status,
      started_at,
      completed_at,
      total_time_spent_seconds,
      employee_timezone,
      created_at,
      updated_at
  `;

  return mapAssignmentRow(rows[0]);
}

export async function startLmsLessonAttempt({ assignmentId, lessonKey, employeeUserId, forceNewAttempt = false } = {}) {
  const context = await findLmsAssignmentRow({ assignmentId, employeeUserId });
  if (!context) {
    throw createLmsError("LMS_ASSIGNMENT_NOT_FOUND", "Assignment not found.");
  }

  const lessons = toSafeArray(context.version.content?.lessons);
  const lesson = findLessonByKey(lessons, lessonKey);
  if (!lesson) {
    throw createLmsError("LMS_LESSON_NOT_FOUND", "Lesson not found.");
  }

  const progressRows = await listLessonProgressRows(context.assignment.id);
  const progress = progressRows.find((item) => item.lessonKey === lesson.key);
  if (!progress) {
    throw createLmsError("LMS_LESSON_NOT_FOUND", "Lesson progress row not found.");
  }

  if (progress.status === "locked") {
    throw createLmsError("LMS_LESSON_LOCKED", "This lesson is still locked.");
  }

  if (progress.status === "completed") {
    throw createLmsError("LMS_LESSON_ALREADY_COMPLETED", "This lesson is already completed.");
  }

  const sql = getSqlClient();
  const shouldForceNewAttempt = Boolean(forceNewAttempt);

  if (progress.currentAttemptId && isBigIntId(progress.currentAttemptId) && !shouldForceNewAttempt) {
    const existingAttemptRows = await sql`
      SELECT
        id,
        assignment_id,
        lesson_key,
        lesson_index,
        attempt_number,
        started_at,
        ended_at,
        elapsed_seconds,
        video_watched_percent,
        video_ended,
        scroll_completed,
        quiz_submission_count,
        quiz_passed,
        quiz_score_percent,
        incorrect_answers,
        is_completed,
        raw_progress_json,
        created_at,
        updated_at
      FROM lms_lesson_attempts
      WHERE id = ${progress.currentAttemptId}
        AND assignment_id = ${context.assignment.id}
      LIMIT 1
    `;

    const existingAttempt = mapLessonAttemptRow(existingAttemptRows[0]);
    if (existingAttempt && !existingAttempt.endedAt && !existingAttempt.isCompleted) {
      return {
        attempt: existingAttempt,
        progress,
      };
    }
  }

  if (progress.currentAttemptId && isBigIntId(progress.currentAttemptId)) {
    await sql`
      UPDATE lms_lesson_attempts
      SET
        ended_at = COALESCE(ended_at, NOW()),
        updated_at = NOW()
      WHERE id = ${progress.currentAttemptId}
    `;
  }

  const nextAttemptNumber = Math.max(1, Number(progress.attemptsCount || 0) + 1);

  const attemptRows = await sql`
    INSERT INTO lms_lesson_attempts (
      assignment_id,
      lesson_key,
      lesson_index,
      attempt_number,
      started_at,
      ended_at,
      elapsed_seconds,
      video_watched_percent,
      video_ended,
      scroll_completed,
      quiz_submission_count,
      quiz_passed,
      quiz_score_percent,
      incorrect_answers,
      is_completed,
      raw_progress_json
    )
    VALUES (
      ${context.assignment.id},
      ${lesson.key},
      ${progress.lessonIndex},
      ${nextAttemptNumber},
      NOW(),
      null,
      0,
      0,
      FALSE,
      FALSE,
      0,
      FALSE,
      null,
      0,
      FALSE,
      '{}'::jsonb
    )
    RETURNING
      id,
      assignment_id,
      lesson_key,
      lesson_index,
      attempt_number,
      started_at,
      ended_at,
      elapsed_seconds,
      video_watched_percent,
      video_ended,
      scroll_completed,
      quiz_submission_count,
      quiz_passed,
      quiz_score_percent,
      incorrect_answers,
      is_completed,
      raw_progress_json,
      created_at,
      updated_at
  `;

  const attempt = mapLessonAttemptRow(attemptRows[0]);

  const progressUpdateRows = await sql`
    UPDATE lms_lesson_progress
    SET
      status = 'in_progress',
      attempts_count = ${nextAttemptNumber},
      last_quiz_percent = null,
      video_watched_percent = 0,
      video_ended = FALSE,
      scroll_completed = FALSE,
      quiz_passed = FALSE,
      current_attempt_id = ${attempt.id},
      updated_at = NOW()
    WHERE assignment_id = ${context.assignment.id}
      AND lesson_key = ${lesson.key}
    RETURNING
      id,
      assignment_id,
      lesson_key,
      lesson_index,
      status,
      attempts_count,
      best_quiz_percent,
      last_quiz_percent,
      incorrect_answers,
      time_spent_seconds,
      video_watched_percent,
      video_ended,
      scroll_completed,
      quiz_passed,
      current_attempt_id,
      completed_at,
      created_at,
      updated_at
  `;

  await sql`
    UPDATE lms_course_assignments
    SET
      status = CASE
        WHEN status = 'completed' THEN status
        ELSE 'in_progress'
      END,
      started_at = COALESCE(started_at, NOW()),
      updated_at = NOW()
    WHERE id = ${context.assignment.id}
  `;

  return {
    attempt,
    progress: mapLessonProgressRow(progressUpdateRows[0]),
  };
}

export async function updateLmsLessonProgress({
  assignmentId,
  lessonKey,
  employeeUserId,
  videoWatchedPercent = null,
  videoEnded = null,
  scrollCompleted = null,
  elapsedSeconds = null,
  metadata = null,
} = {}) {
  const context = await findLmsAssignmentRow({ assignmentId, employeeUserId });
  if (!context) {
    throw createLmsError("LMS_ASSIGNMENT_NOT_FOUND", "Assignment not found.");
  }

  const progressRows = await listLessonProgressRows(context.assignment.id);
  const progress = progressRows.find((item) => item.lessonKey === lessonKey);
  if (!progress) {
    throw createLmsError("LMS_LESSON_NOT_FOUND", "Lesson not found.");
  }

  if (!progress.currentAttemptId || !isBigIntId(progress.currentAttemptId)) {
    throw createLmsError("LMS_ATTEMPT_REQUIRED", "Start a lesson attempt before sending progress.");
  }

  const sql = getSqlClient();
  const attemptRows = await sql`
    SELECT
      id,
      assignment_id,
      lesson_key,
      lesson_index,
      attempt_number,
      started_at,
      ended_at,
      elapsed_seconds,
      video_watched_percent,
      video_ended,
      scroll_completed,
      quiz_submission_count,
      quiz_passed,
      quiz_score_percent,
      incorrect_answers,
      is_completed,
      raw_progress_json,
      created_at,
      updated_at
    FROM lms_lesson_attempts
    WHERE id = ${progress.currentAttemptId}
      AND assignment_id = ${context.assignment.id}
    LIMIT 1
  `;

  const attempt = mapLessonAttemptRow(attemptRows[0]);
  if (!attempt) {
    throw createLmsError("LMS_ATTEMPT_REQUIRED", "Attempt context no longer exists.");
  }

  const nextElapsedSeconds = Number.isFinite(Number(elapsedSeconds))
    ? Math.max(attempt.elapsedSeconds, Math.floor(Number(elapsedSeconds)))
    : attempt.elapsedSeconds;
  const elapsedDelta = Math.max(0, nextElapsedSeconds - attempt.elapsedSeconds);

  const nextVideoWatchedPercent = videoWatchedPercent === null || videoWatchedPercent === undefined
    ? attempt.videoWatchedPercent
    : clamp(Math.max(attempt.videoWatchedPercent, Number(videoWatchedPercent || 0)), 0, 100);

  const nextVideoEnded = Boolean(attempt.videoEnded || videoEnded);
  const nextScrollCompleted = Boolean(attempt.scrollCompleted || scrollCompleted);
  const nextRawProgress = {
    ...(attempt.rawProgress || {}),
    ...(toSafeObject(metadata, {})),
  };

  const updatedAttemptRows = await sql`
    UPDATE lms_lesson_attempts
    SET
      elapsed_seconds = ${nextElapsedSeconds},
      video_watched_percent = ${nextVideoWatchedPercent},
      video_ended = ${nextVideoEnded},
      scroll_completed = ${nextScrollCompleted},
      raw_progress_json = ${JSON.stringify(nextRawProgress)}::jsonb,
      updated_at = NOW()
    WHERE id = ${attempt.id}
    RETURNING
      id,
      assignment_id,
      lesson_key,
      lesson_index,
      attempt_number,
      started_at,
      ended_at,
      elapsed_seconds,
      video_watched_percent,
      video_ended,
      scroll_completed,
      quiz_submission_count,
      quiz_passed,
      quiz_score_percent,
      incorrect_answers,
      is_completed,
      raw_progress_json,
      created_at,
      updated_at
  `;

  const updatedProgressRows = await sql`
    UPDATE lms_lesson_progress
    SET
      video_watched_percent = ${Math.max(progress.videoWatchedPercent, nextVideoWatchedPercent)},
      video_ended = ${Boolean(progress.videoEnded || nextVideoEnded)},
      scroll_completed = ${Boolean(progress.scrollCompleted || nextScrollCompleted)},
      time_spent_seconds = time_spent_seconds + ${elapsedDelta},
      updated_at = NOW()
    WHERE assignment_id = ${context.assignment.id}
      AND lesson_key = ${lessonKey}
    RETURNING
      id,
      assignment_id,
      lesson_key,
      lesson_index,
      status,
      attempts_count,
      best_quiz_percent,
      last_quiz_percent,
      incorrect_answers,
      time_spent_seconds,
      video_watched_percent,
      video_ended,
      scroll_completed,
      quiz_passed,
      current_attempt_id,
      completed_at,
      created_at,
      updated_at
  `;

  if (elapsedDelta > 0) {
    await sql`
      UPDATE lms_course_assignments
      SET
        total_time_spent_seconds = total_time_spent_seconds + ${elapsedDelta},
        updated_at = NOW()
      WHERE id = ${context.assignment.id}
    `;
  }

  return {
    attempt: mapLessonAttemptRow(updatedAttemptRows[0]),
    progress: mapLessonProgressRow(updatedProgressRows[0]),
  };
}

export async function submitLmsLessonQuiz({ assignmentId, lessonKey, employeeUserId, answers = [] } = {}) {
  const context = await findLmsAssignmentRow({ assignmentId, employeeUserId });
  if (!context) {
    throw createLmsError("LMS_ASSIGNMENT_NOT_FOUND", "Assignment not found.");
  }

  const lessons = toSafeArray(context.version.content?.lessons);
  const lesson = findLessonByKey(lessons, lessonKey);
  if (!lesson) {
    throw createLmsError("LMS_LESSON_NOT_FOUND", "Lesson not found.");
  }

  const progressRows = await listLessonProgressRows(context.assignment.id);
  const progress = progressRows.find((item) => item.lessonKey === lesson.key);
  if (!progress) {
    throw createLmsError("LMS_LESSON_NOT_FOUND", "Lesson progress row not found.");
  }

  if (!progress.currentAttemptId || !isBigIntId(progress.currentAttemptId)) {
    throw createLmsError("LMS_ATTEMPT_REQUIRED", "Start a lesson attempt before quiz submission.");
  }

  const answersMap = buildAnswersMap(answers);
  const evaluation = evaluateQuizSubmission({
    lessonQuiz: lesson.quiz,
    answersByQuestionId: answersMap,
  });

  const sql = getSqlClient();

  const updatedAttemptRows = await sql`
    UPDATE lms_lesson_attempts
    SET
      quiz_submission_count = quiz_submission_count + 1,
      quiz_score_percent = ${evaluation.scorePercent},
      quiz_passed = ${evaluation.passed} OR quiz_passed,
      incorrect_answers = incorrect_answers + ${evaluation.incorrectCount},
      updated_at = NOW()
    WHERE id = ${progress.currentAttemptId}
    RETURNING
      id,
      assignment_id,
      lesson_key,
      lesson_index,
      attempt_number,
      started_at,
      ended_at,
      elapsed_seconds,
      video_watched_percent,
      video_ended,
      scroll_completed,
      quiz_submission_count,
      quiz_passed,
      quiz_score_percent,
      incorrect_answers,
      is_completed,
      raw_progress_json,
      created_at,
      updated_at
  `;

  const updatedProgressRows = await sql`
    UPDATE lms_lesson_progress
    SET
      last_quiz_percent = ${evaluation.scorePercent},
      best_quiz_percent = GREATEST(best_quiz_percent, ${evaluation.scorePercent}),
      quiz_passed = ${evaluation.passed} OR quiz_passed,
      incorrect_answers = incorrect_answers + ${evaluation.incorrectCount},
      updated_at = NOW()
    WHERE assignment_id = ${context.assignment.id}
      AND lesson_key = ${lesson.key}
    RETURNING
      id,
      assignment_id,
      lesson_key,
      lesson_index,
      status,
      attempts_count,
      best_quiz_percent,
      last_quiz_percent,
      incorrect_answers,
      time_spent_seconds,
      video_watched_percent,
      video_ended,
      scroll_completed,
      quiz_passed,
      current_attempt_id,
      completed_at,
      created_at,
      updated_at
  `;

  return {
    evaluation,
    attempt: mapLessonAttemptRow(updatedAttemptRows[0]),
    progress: mapLessonProgressRow(updatedProgressRows[0]),
  };
}

export async function completeLmsLesson({ assignmentId, lessonKey, employeeUserId, now = new Date() } = {}) {
  const context = await findLmsAssignmentRow({ assignmentId, employeeUserId });
  if (!context) {
    throw createLmsError("LMS_ASSIGNMENT_NOT_FOUND", "Assignment not found.");
  }

  const lessons = toSafeArray(context.version.content?.lessons);
  const lesson = findLessonByKey(lessons, lessonKey);
  if (!lesson) {
    throw createLmsError("LMS_LESSON_NOT_FOUND", "Lesson not found.");
  }

  const progressRows = await listLessonProgressRows(context.assignment.id);
  const progress = progressRows.find((item) => item.lessonKey === lesson.key);
  if (!progress) {
    throw createLmsError("LMS_LESSON_NOT_FOUND", "Lesson progress row not found.");
  }

  const gate = evaluateLessonCompletionGate({
    videoWatchedPercent: progress.videoWatchedPercent,
    videoEnded: progress.videoEnded,
    quizPassed: progress.quizPassed,
    scrollCompleted: progress.scrollCompleted,
  });

  if (!gate.complete) {
    throw createLmsError(
      "LMS_LESSON_GATE_INCOMPLETE",
      `Lesson requirements not met: ${gate.missing.join(", ")}.`,
    );
  }

  const sql = getSqlClient();

  if (progress.currentAttemptId && isBigIntId(progress.currentAttemptId)) {
    await sql`
      UPDATE lms_lesson_attempts
      SET
        ended_at = COALESCE(ended_at, NOW()),
        is_completed = TRUE,
        updated_at = NOW()
      WHERE id = ${progress.currentAttemptId}
    `;
  }

  const progressUpdateRows = await sql`
    UPDATE lms_lesson_progress
    SET
      status = 'completed',
      completed_at = COALESCE(completed_at, NOW()),
      current_attempt_id = null,
      updated_at = NOW()
    WHERE assignment_id = ${context.assignment.id}
      AND lesson_key = ${lesson.key}
    RETURNING
      id,
      assignment_id,
      lesson_key,
      lesson_index,
      status,
      attempts_count,
      best_quiz_percent,
      last_quiz_percent,
      incorrect_answers,
      time_spent_seconds,
      video_watched_percent,
      video_ended,
      scroll_completed,
      quiz_passed,
      current_attempt_id,
      completed_at,
      created_at,
      updated_at
  `;

  const lessonIndex = Number(progress.lessonIndex || 0);
  const nextLesson = lessons[lessonIndex + 1] || null;
  if (nextLesson) {
    await sql`
      UPDATE lms_lesson_progress
      SET
        status = CASE
          WHEN status = 'locked' THEN 'available'
          ELSE status
        END,
        updated_at = NOW()
      WHERE assignment_id = ${context.assignment.id}
        AND lesson_key = ${nextLesson.key}
    `;
  }

  const refreshedProgress = await listLessonProgressRows(context.assignment.id);
  const incompleteCount = refreshedProgress.filter((row) => row.status !== "completed").length;

  if (incompleteCount === 0) {
    await sql`
      UPDATE lms_course_assignments
      SET
        status = 'completed',
        completed_at = COALESCE(completed_at, NOW()),
        updated_at = NOW()
      WHERE id = ${context.assignment.id}
    `;
  } else {
    await sql`
      UPDATE lms_course_assignments
      SET
        status = 'in_progress',
        started_at = COALESCE(started_at, NOW()),
        updated_at = NOW()
      WHERE id = ${context.assignment.id}
    `;
  }

  const updatedAssignmentContext = await findLmsAssignmentRow({
    assignmentId: context.assignment.id,
    employeeUserId,
  });

  return {
    completedLesson: mapLessonProgressRow(progressUpdateRows[0]),
    assignment: updatedAssignmentContext.assignment,
    nextLessonKey: nextLesson?.key || null,
    gate,
    completedAt: now instanceof Date ? now.toISOString() : new Date(now).toISOString(),
  };
}

export async function getLmsLeaderboardReport({ limit = 100, now = new Date() } = {}) {
  const assignments = await listLmsAssignmentsForAdmin({ limit: 2000, now });
  if (assignments.length === 0) {
    return [];
  }

  const byEmployee = new Map();

  for (const assignment of assignments) {
    const employee = assignment.employee;
    const key = employee.id;

    if (!byEmployee.has(key)) {
      byEmployee.set(key, {
        employee,
        assignments: [],
      });
    }

    byEmployee.get(key).assignments.push(assignment);
  }

  const rows = [];

  for (const group of byEmployee.values()) {
    const assignmentCount = group.assignments.length;
    const completedCount = group.assignments.filter((item) => item.status === "completed").length;

    const quizComponent = assignmentCount > 0
      ? round2(group.assignments.reduce((sum, item) => sum + Number(item.metrics.quizComponent || 0), 0) / assignmentCount)
      : 0;

    const onTimeComponent = assignmentCount > 0
      ? round2(group.assignments.reduce((sum, item) => sum + Number(item.metrics.onTimeComponent || 0), 0) / assignmentCount)
      : 0;

    const efficiencyComponent = assignmentCount > 0
      ? round2(group.assignments.reduce((sum, item) => sum + Number(item.metrics.efficiencyComponent || 0), 0) / assignmentCount)
      : 0;

    const compositeGrade = computeCompositeGrade({
      quizComponent,
      onTimeComponent,
      efficiencyComponent,
    });

    const elapsedSamples = group.assignments
      .map((item) => Number(item.metrics.elapsedCompletionSeconds || 0))
      .filter((value) => value > 0);

    const elapsedCompletionSeconds = elapsedSamples.length > 0
      ? Math.round(elapsedSamples.reduce((sum, value) => sum + value, 0) / elapsedSamples.length)
      : null;

    const totalQuizAttempts = group.assignments.reduce((sum, item) => sum + Number(item.metrics.totalAttempts || 0), 0);
    const totalIncorrectAnswers = group.assignments.reduce((sum, item) => sum + Number(item.metrics.totalIncorrectAnswers || 0), 0);
    const courseProgress = [...group.assignments]
      .sort((a, b) => {
        const aTime = new Date(a.createdAt || 0).getTime();
        const bTime = new Date(b.createdAt || 0).getTime();
        if (aTime !== bTime) return bTime - aTime;
        return String(a.course?.title || "").localeCompare(String(b.course?.title || ""));
      })
      .map((assignment) => ({
        assignmentId: assignment.id,
        course: assignment.course,
        version: assignment.version,
        status: assignment.status,
        dueDate: assignment.dueDate,
        startedAt: assignment.startedAt,
        completedAt: assignment.completedAt,
        createdAt: assignment.createdAt,
        metrics: {
          dueState: assignment.metrics?.dueState || "none",
          displayStatus: assignment.metrics?.displayStatus || assignment.status || "assigned",
          lessonCount: Number(assignment.metrics?.lessonCount || 0),
          completedLessons: Number(assignment.metrics?.completedLessons || 0),
          lessonCompletionPercent: Number(assignment.metrics?.lessonCompletionPercent || 0),
          quizComponent: Number(assignment.metrics?.quizComponent || 0),
          videoAverageWatchedPercent: Number(assignment.metrics?.videoAverageWatchedPercent || 0),
          videoLessonsFullyWatched: Number(assignment.metrics?.videoLessonsFullyWatched || 0),
          videoCompletionPercent: Number(assignment.metrics?.videoCompletionPercent || 0),
          totalAttempts: Number(assignment.metrics?.totalAttempts || 0),
          totalIncorrectAnswers: Number(assignment.metrics?.totalIncorrectAnswers || 0),
        },
      }));

    rows.push({
      employee: group.employee,
      assignmentsTotal: assignmentCount,
      assignmentsCompleted: completedCount,
      quizComponent,
      onTimeComponent,
      efficiencyComponent,
      compositeGrade,
      elapsedCompletionSeconds,
      totalQuizAttempts,
      totalIncorrectAnswers,
      courseProgress,
    });
  }

  rows.sort((a, b) => {
    if (b.compositeGrade !== a.compositeGrade) return b.compositeGrade - a.compositeGrade;
    if (b.quizComponent !== a.quizComponent) return b.quizComponent - a.quizComponent;

    const aElapsed = Number.isFinite(Number(a.elapsedCompletionSeconds)) ? Number(a.elapsedCompletionSeconds) : Number.MAX_SAFE_INTEGER;
    const bElapsed = Number.isFinite(Number(b.elapsedCompletionSeconds)) ? Number(b.elapsedCompletionSeconds) : Number.MAX_SAFE_INTEGER;

    if (aElapsed !== bElapsed) return aElapsed - bElapsed;
    return String(a.employee?.name || "").localeCompare(String(b.employee?.name || ""));
  });

  return rows.slice(0, Math.max(1, Math.min(500, Number(limit) || 100)));
}

export async function getLmsCourseAnalyticsReport({ limit = 200, now = new Date() } = {}) {
  const courses = await listLmsCourses({ limit: 1000 });
  const assignments = await listLmsAssignmentsForAdmin({ limit: 5000, now });

  const items = [];

  for (const course of courses) {
    const scopedAssignments = assignments.filter((assignment) => assignment.course.id === course.id);
    const totalAssignments = scopedAssignments.length;
    const completedAssignments = scopedAssignments.filter((assignment) => assignment.status === "completed").length;
    const overdueAssignments = scopedAssignments.filter((assignment) => assignment.metrics.dueState === "overdue").length;

    const completionRate = totalAssignments > 0 ? round2((completedAssignments / totalAssignments) * 100) : 0;

    const quizComponent = totalAssignments > 0
      ? round2(scopedAssignments.reduce((sum, assignment) => sum + Number(assignment.metrics.quizComponent || 0), 0) / totalAssignments)
      : 0;

    const attemptCount = scopedAssignments.reduce((sum, assignment) => sum + Number(assignment.metrics.totalAttempts || 0), 0);
    const incorrectAnswers = scopedAssignments.reduce((sum, assignment) => sum + Number(assignment.metrics.totalIncorrectAnswers || 0), 0);

    const completedTimeSamples = scopedAssignments
      .map((assignment) => Number(assignment.metrics.elapsedCompletionSeconds || 0))
      .filter((value) => value > 0);

    const avgCompletionSeconds = completedTimeSamples.length > 0
      ? Math.round(completedTimeSamples.reduce((sum, value) => sum + value, 0) / completedTimeSamples.length)
      : null;

    items.push({
      course: {
        id: course.id,
        title: course.title,
        description: course.description,
      },
      lessonsCount: toSafeArray(course.content?.lessons).length,
      latestPublishedVersion: course.latestPublishedVersion,
      assignmentsTotal: totalAssignments,
      assignmentsCompleted: completedAssignments,
      assignmentsOverdue: overdueAssignments,
      completionRate,
      averageQuizPercent: quizComponent,
      totalQuizAttempts: attemptCount,
      totalIncorrectAnswers: incorrectAnswers,
      averageCompletionSeconds: avgCompletionSeconds,
    });
  }

  items.sort((a, b) => {
    if (b.assignmentsTotal !== a.assignmentsTotal) return b.assignmentsTotal - a.assignmentsTotal;
    if (b.completionRate !== a.completionRate) return b.completionRate - a.completionRate;
    return String(a.course.title || "").localeCompare(String(b.course.title || ""));
  });

  return items.slice(0, Math.max(1, Math.min(1000, Number(limit) || 200)));
}

export function __testOnlyEvaluateQuizSubmission(input) {
  return evaluateQuizSubmission(input || {});
}

export async function getPmPlaybookReads(userId) {
  await ensureLmsSchema();
  const sql = getSqlClient();
  const rows = await sql`SELECT section_id FROM lms_pm_playbook_reads WHERE user_id = ${userId}`;
  return rows.map(row => row.section_id);
}

export async function recordPmPlaybookRead(userId, sectionId) {
  await ensureLmsSchema();
  const sql = getSqlClient();
  await sql`INSERT INTO lms_pm_playbook_reads (user_id, section_id) VALUES (${userId}, ${sectionId})
    ON CONFLICT DO NOTHING`;
}
