"use client";
import { AdminDisclosure } from "@/components/admin/AdminDisclosure";
import MenuDisclosure from "@/components/ui/MenuDisclosure";

import AnimatedMenu from "@/components/ui/AnimatedMenu";
import { AnimatePresence, motion } from "framer-motion";

import DateInput from "@/components/ui/DateTimeSelector";

import SiteSelect from "@/components/ui/Selector";


import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { directBlobUpload } from "@/lib/direct-blob-upload";

function createEmptyOption(index = 0) {
  return {
    id: `option-${index + 1}`,
    text: "",
    isCorrect: index === 0,
  };
}

function createEmptyQuestion(index = 0) {
  return {
    id: `question-${index + 1}`,
    prompt: "",
    type: "single_select",
    imageUrl: "",
    imageAlt: "",
    options: [createEmptyOption(0), createEmptyOption(1)],
  };
}

function createEmptyLesson(index = 0) {
  return {
    key: `lesson-${index + 1}`,
    title: "",
    youtubeUrl: "",
    transcript: "",
    script: "",
    materialsText: "",
    images: [{ url: "", alt: "" }],
    quiz: {
      passThreshold: 80,
      questions: [createEmptyQuestion(0)],
    },
  };
}

function normalizeCourseDraft(course) {
  const source = course || {};
  const content = source.content || {};
  const lessons = Array.isArray(content.lessons) ? content.lessons : [];

  return {
    id: source.id || "",
    title: source.title || "",
    description: source.description || "",
    imageUrl: content.imageUrl || "",
    imageAlt: content.imageAlt || "",
    lessons:
      lessons.length > 0
        ? lessons.map((lesson, lessonIndex) => ({
            key: lesson.key || `lesson-${lessonIndex + 1}`,
            title: lesson.title || "",
            youtubeUrl: lesson.youtubeUrl || lesson.youtubeVideoId || "",
            transcript: lesson.transcript || "",
            script: lesson.script || "",
            materialsText: lesson.materialsText || "",
            images:
              Array.isArray(lesson.images) && lesson.images.length > 0
                ? lesson.images.map((image) => ({
                    url: image?.url || "",
                    alt: image?.alt || "",
                  }))
                : [{ url: "", alt: "" }],
            quiz: {
              passThreshold:
                typeof lesson?.quiz?.passThreshold === "number"
                  ? lesson.quiz.passThreshold
                  : Number(lesson?.quiz?.passThreshold || 80),
              questions:
                Array.isArray(lesson?.quiz?.questions) && lesson.quiz.questions.length > 0
                  ? lesson.quiz.questions.map((question, questionIndex) => ({
                      id: question?.id || `question-${questionIndex + 1}`,
                      prompt: question?.prompt || "",
                      type: question?.type === "multi_select" ? "multi_select" : "single_select",
                      imageUrl: question?.imageUrl || "",
                      imageAlt: question?.imageAlt || "",
                      options:
                        Array.isArray(question?.options) && question.options.length > 0
                          ? question.options.map((option, optionIndex) => ({
                              id: option?.id || `option-${optionIndex + 1}`,
                              text: option?.text || "",
                              isCorrect: Boolean(option?.isCorrect),
                            }))
                          : [createEmptyOption(0), createEmptyOption(1)],
                    }))
                  : [createEmptyQuestion(0)],
            },
          }))
        : [createEmptyLesson(0)],
  };
}

function buildPayloadFromDraft(draft) {
  return {
    title: String(draft.title || "").trim(),
    description: String(draft.description || "").trim(),
    imageUrl: String(draft.imageUrl || "").trim(),
    imageAlt: String(draft.imageAlt || "").trim(),
    lessons: (draft.lessons || []).map((lesson, lessonIndex) => ({
      key: String(lesson.key || `lesson-${lessonIndex + 1}`).trim(),
      title: String(lesson.title || "").trim(),
      youtubeUrl: String(lesson.youtubeUrl || "").trim(),
      transcript: String(lesson.transcript || "").trim(),
      script: String(lesson.script || "").trim(),
      materialsText: String(lesson.materialsText || "").trim(),
      images: (lesson.images || [])
        .map((image) => ({
          url: String(image?.url || "").trim(),
          alt: String(image?.alt || "").trim(),
        }))
        .filter((image) => image.url),
      quiz: {
        passThreshold: Number(lesson?.quiz?.passThreshold || 80),
        questions: (lesson?.quiz?.questions || []).map((question, questionIndex) => ({
          id: String(question?.id || `question-${questionIndex + 1}`).trim(),
          prompt: String(question?.prompt || "").trim(),
          type: question?.type === "multi_select" ? "multi_select" : "single_select",
          imageUrl: String(question?.imageUrl || "").trim(),
          imageAlt: String(question?.imageAlt || "").trim(),
          options: (question?.options || []).map((option, optionIndex) => ({
            id: String(option?.id || `option-${optionIndex + 1}`).trim(),
            text: String(option?.text || "").trim(),
            isCorrect: Boolean(option?.isCorrect),
          })),
        })),
      },
    })),
  };
}

function Badge({ children, tone = "default" }) {
  const toneClass = tone === "overdue"
    ? "border-rose-200 bg-rose-50 text-rose-700"
    : tone === "due"
      ? "border-amber-200 bg-amber-50 text-amber-800"
      : tone === "ok"
        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
        : "border-slate-200 bg-slate-50 text-slate-600";

  return (
    <span className={`inline-flex rounded-none border px-2 py-0.5 text-[11px] uppercase tracking-[0.1em] ${toneClass}`}>
      {children}
    </span>
  );
}

function normalizeSelectedView(value) {
  const normalized = String(value || "builder").trim().toLowerCase();
  if (normalized === "assignments" || normalized === "progress") {
    return normalized;
  }
  return "builder";
}

function makeQuestionImageKey(lessonIndex, questionIndex) {
  return `${lessonIndex}-${questionIndex}`;
}

function toPercent(value) {
  const parsed = Number(value || 0);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.min(100, parsed));
}

export function LearningManagementPanel({
  readOnly = false,
  selectedView = "builder",
  canManageAssignments = false,
  canViewReports = false,
}) {
  const hasAssignmentAccess = Boolean(canManageAssignments);
  const hasProgressAccess = Boolean(canViewReports);
  const activeView = useMemo(() => {
    const requestedView = normalizeSelectedView(selectedView);
    if (requestedView === "assignments" && !hasAssignmentAccess) return "builder";
    if (requestedView === "progress" && !hasProgressAccess) return "builder";
    return requestedView;
  }, [hasAssignmentAccess, hasProgressAccess, selectedView]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [courses, setCourses] = useState([]);
  const [selectedCourseId, setSelectedCourseId] = useState("");
  const [draft, setDraft] = useState(normalizeCourseDraft(null));
  const [savedDraftFingerprint, setSavedDraftFingerprint] = useState(() => JSON.stringify(normalizeCourseDraft(null)));
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [uploadingCourseImage, setUploadingCourseImage] = useState(false);
  const [dragOverCourseImage, setDragOverCourseImage] = useState(false);
  const [uploadingQuestionImageKey, setUploadingQuestionImageKey] = useState("");
  const [dragOverQuestionImageKey, setDragOverQuestionImageKey] = useState("");
  const [activeLessonIndex, setActiveLessonIndex] = useState(0);

  const [employees, setEmployees] = useState([]);
  const [assignmentDueDate, setAssignmentDueDate] = useState("");
  const [selectedEmployeeIds, setSelectedEmployeeIds] = useState([]);
  const [assigning, setAssigning] = useState(false);
  const questionImageInputRefs = useRef({});
  const courseImageInputRef = useRef(null);

  const [assignmentRows, setAssignmentRows] = useState([]);
  const [leaderboardRows, setLeaderboardRows] = useState([]);
  const [courseAnalyticsRows, setCourseAnalyticsRows] = useState([]);

  const hasSelectedCourse = useMemo(() => Boolean(selectedCourseId), [selectedCourseId]);

  const selectedCourseSummary = useMemo(
    () => courses.find((course) => course.id === selectedCourseId) || null,
    [courses, selectedCourseId],
  );
  const selectedCoursePublished = Boolean(selectedCourseSummary?.latestPublishedVersion);
  const isDirty = useMemo(() => JSON.stringify(draft) !== savedDraftFingerprint, [draft, savedDraftFingerprint]);
  const questionCount = useMemo(
    () => (draft.lessons || []).reduce((total, lesson) => total + (lesson.quiz?.questions?.length || 0), 0),
    [draft.lessons],
  );

  const refreshAnalytics = useCallback(async () => {
    if (!hasAssignmentAccess && !hasProgressAccess) {
      setAssignmentRows([]);
      setLeaderboardRows([]);
      setCourseAnalyticsRows([]);
      return;
    }

    try {
      const [assignmentsResponse, leaderboardResponse, courseAnalyticsResponse] = await Promise.all([
        hasAssignmentAccess ? fetch("/api/admin/lms/assignments", { cache: "no-store" }) : Promise.resolve(null),
        hasProgressAccess ? fetch("/api/admin/lms/reports/leaderboard", { cache: "no-store" }) : Promise.resolve(null),
        hasProgressAccess ? fetch("/api/admin/lms/reports/courses", { cache: "no-store" }) : Promise.resolve(null),
      ]);

      const assignmentsData = assignmentsResponse ? await assignmentsResponse.json().catch(() => ({})) : null;
      const leaderboardData = leaderboardResponse ? await leaderboardResponse.json().catch(() => ({})) : null;
      const courseAnalyticsData = courseAnalyticsResponse
        ? await courseAnalyticsResponse.json().catch(() => ({}))
        : null;

      if (assignmentsResponse?.ok) {
        setAssignmentRows(Array.isArray(assignmentsData?.items) ? assignmentsData.items : []);
      }
      if (leaderboardResponse?.ok) {
        setLeaderboardRows(Array.isArray(leaderboardData?.items) ? leaderboardData.items : []);
      }
      if (courseAnalyticsResponse?.ok) {
        setCourseAnalyticsRows(Array.isArray(courseAnalyticsData?.items) ? courseAnalyticsData.items : []);
      }
    } catch {
      // Best effort analytics refresh.
    }
  }, [hasAssignmentAccess, hasProgressAccess]);

  const loadCourseById = useCallback(async (courseId) => {
    if (!courseId) return;
    try {
      const response = await fetch(`/api/admin/lms/courses/${courseId}`, {
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(String(data?.error || "Unable to load course."));
      }

      const nextDraft = normalizeCourseDraft(data.course);
      setDraft(nextDraft);
      setSavedDraftFingerprint(JSON.stringify(nextDraft));
      setActiveLessonIndex(0);
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to load course."));
    }
  }, []);

  const loadInitialData = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const [coursesResponse, employeesResponse] = await Promise.all([
        fetch("/api/admin/lms/courses", {
          cache: "no-store",
          headers: { Accept: "application/json" },
        }),
        hasAssignmentAccess
          ? fetch("/api/admin/employees", {
              cache: "no-store",
              headers: { Accept: "application/json" },
            })
          : Promise.resolve(null),
      ]);

      const coursesData = await coursesResponse.json().catch(() => ({}));
      const employeesData = employeesResponse ? await employeesResponse.json().catch(() => ({})) : null;

      if (!coursesResponse.ok) {
        throw new Error(String(coursesData?.error || "Unable to load Academy courses."));
      }
      if (employeesResponse && !employeesResponse.ok) {
        throw new Error(String(employeesData?.error || "Unable to load employees."));
      }

      const nextCourses = Array.isArray(coursesData?.items) ? coursesData.items : [];
      setCourses(nextCourses);

      const nextEmployees =
        hasAssignmentAccess && Array.isArray(employeesData?.items)
          ? employeesData.items.filter((item) => String(item?.status || "").toLowerCase() === "active")
          : [];
      setEmployees(nextEmployees);
      if (!hasAssignmentAccess) {
        setAssignmentDueDate("");
        setSelectedEmployeeIds([]);
      }

      if (nextCourses.length > 0) {
        const nextCourseId = nextCourses[0].id;
        setSelectedCourseId(nextCourseId);
        await loadCourseById(nextCourseId);
      } else {
        setSelectedCourseId("");
        const nextDraft = normalizeCourseDraft(null);
        setDraft(nextDraft);
        setSavedDraftFingerprint(JSON.stringify(nextDraft));
      }

      await refreshAnalytics();
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to load Academy management data."));
    } finally {
      setLoading(false);
    }
  }, [hasAssignmentAccess, loadCourseById, refreshAnalytics]);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  useEffect(() => {
    if (!isDirty) return undefined;
    const warnBeforeLeaving = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [isDirty]);

  function setCourseField(field, value) {
    setDraft((current) => ({
      ...current,
      [field]: value,
    }));
  }

  function setLessonField(lessonIndex, field, value) {
    setDraft((current) => ({
      ...current,
      lessons: current.lessons.map((lesson, index) =>
        index === lessonIndex
          ? {
              ...lesson,
              [field]: value,
            }
          : lesson,
      ),
    }));
  }

  function setLessonQuizField(lessonIndex, field, value) {
    setDraft((current) => ({
      ...current,
      lessons: current.lessons.map((lesson, index) =>
        index === lessonIndex
          ? {
              ...lesson,
              quiz: {
                ...lesson.quiz,
                [field]: value,
              },
            }
          : lesson,
      ),
    }));
  }

  function confirmDiscardChanges() {
    return !isDirty || window.confirm("Discard your unsaved Academy course changes?");
  }

  function startNewDraft() {
    if (!confirmDiscardChanges()) return;
    const nextDraft = normalizeCourseDraft(null);
    setSelectedCourseId("");
    setDraft(nextDraft);
    setSavedDraftFingerprint(JSON.stringify(nextDraft));
    setError("");
    setSelectedEmployeeIds([]);
    setAssignmentDueDate("");
    setActiveLessonIndex(0);
  }

  function addLesson() {
    setDraft((current) => ({
      ...current,
      lessons: [...current.lessons, createEmptyLesson(current.lessons.length)],
    }));
    setActiveLessonIndex(draft.lessons.length);
  }

  function removeLesson(lessonIndex) {
    setDraft((current) => {
      const nextLessons = current.lessons.filter((_lesson, index) => index !== lessonIndex);
      return {
        ...current,
        lessons: nextLessons.length > 0 ? nextLessons : [createEmptyLesson(0)],
      };
    });
    setActiveLessonIndex((current) => Math.max(0, Math.min(current > lessonIndex ? current - 1 : current, draft.lessons.length - 2)));
  }

  function moveLesson(lessonIndex, direction) {
    setDraft((current) => {
      const nextLessons = [...current.lessons];
      const targetIndex = lessonIndex + direction;
      if (targetIndex < 0 || targetIndex >= nextLessons.length) {
        return current;
      }
      const [moved] = nextLessons.splice(lessonIndex, 1);
      nextLessons.splice(targetIndex, 0, moved);
      return {
        ...current,
        lessons: nextLessons,
      };
    });
    setActiveLessonIndex(lessonIndex + direction);
  }

  async function uploadCourseImageFile(file) {
    if (readOnly || !file) return;
    const fileType = String(file.type || "").toLowerCase();
    if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(fileType)) {
      setError("Choose a JPG, PNG, WebP, or GIF image.");
      return;
    }
    if (Number(file.size || 0) > 10 * 1024 * 1024) {
      setError("Course images must be 10 MB or smaller.");
      return;
    }
    setUploadingCourseImage(true);
    setError("");
    try {
      const uploaded = await directBlobUpload(file, "academy-image");
      const imageUrl = String(uploaded?.url || "").trim();
      if (!imageUrl) throw new Error("Upload completed but no image URL was returned.");
      setDraft((current) => ({
        ...current,
        imageUrl,
        imageAlt: current.imageAlt || current.title || "Course cover",
      }));
    } catch (uploadError) {
      setError(String(uploadError?.message || "Unable to upload course image."));
    } finally {
      setUploadingCourseImage(false);
    }
  }

  function clearCourseImage() {
    setDraft((current) => ({ ...current, imageUrl: "", imageAlt: "" }));
  }

  function addLessonImage(lessonIndex) {
    setDraft((current) => ({
      ...current,
      lessons: current.lessons.map((lesson, index) =>
        index === lessonIndex
          ? {
              ...lesson,
              images: [...(lesson.images || []), { url: "", alt: "" }],
            }
          : lesson,
      ),
    }));
  }

  function setLessonImageField(lessonIndex, imageIndex, field, value) {
    setDraft((current) => ({
      ...current,
      lessons: current.lessons.map((lesson, index) =>
        index === lessonIndex
          ? {
              ...lesson,
              images: (lesson.images || []).map((image, idx) =>
                idx === imageIndex
                  ? {
                      ...image,
                      [field]: value,
                    }
                  : image,
              ),
            }
          : lesson,
      ),
    }));
  }

  function removeLessonImage(lessonIndex, imageIndex) {
    setDraft((current) => ({
      ...current,
      lessons: current.lessons.map((lesson, index) => {
        if (index !== lessonIndex) return lesson;
        const nextImages = (lesson.images || []).filter((_image, idx) => idx !== imageIndex);
        return {
          ...lesson,
          images: nextImages.length > 0 ? nextImages : [{ url: "", alt: "" }],
        };
      }),
    }));
  }

  function addQuestion(lessonIndex) {
    setDraft((current) => ({
      ...current,
      lessons: current.lessons.map((lesson, index) =>
        index === lessonIndex
          ? {
              ...lesson,
              quiz: {
                ...lesson.quiz,
                questions: [...(lesson.quiz?.questions || []), createEmptyQuestion((lesson.quiz?.questions || []).length)],
              },
            }
          : lesson,
      ),
    }));
  }

  function removeQuestion(lessonIndex, questionIndex) {
    setDraft((current) => ({
      ...current,
      lessons: current.lessons.map((lesson, index) => {
        if (index !== lessonIndex) return lesson;
        const nextQuestions = (lesson.quiz?.questions || []).filter((_question, idx) => idx !== questionIndex);
        return {
          ...lesson,
          quiz: {
            ...lesson.quiz,
            questions: nextQuestions.length > 0 ? nextQuestions : [createEmptyQuestion(0)],
          },
        };
      }),
    }));
  }

  function setQuestionField(lessonIndex, questionIndex, field, value) {
    setDraft((current) => ({
      ...current,
      lessons: current.lessons.map((lesson, index) => {
        if (index !== lessonIndex) return lesson;
        return {
          ...lesson,
          quiz: {
            ...lesson.quiz,
            questions: (lesson.quiz?.questions || []).map((question, idx) =>
              idx === questionIndex
                ? {
                    ...question,
                    [field]: value,
                  }
                : question,
            ),
          },
        };
      }),
    }));
  }

  function addOption(lessonIndex, questionIndex) {
    setDraft((current) => ({
      ...current,
      lessons: current.lessons.map((lesson, index) => {
        if (index !== lessonIndex) return lesson;
        return {
          ...lesson,
          quiz: {
            ...lesson.quiz,
            questions: (lesson.quiz?.questions || []).map((question, idx) =>
              idx === questionIndex
                ? {
                    ...question,
                    options: [...(question.options || []), createEmptyOption((question.options || []).length)],
                  }
                : question,
            ),
          },
        };
      }),
    }));
  }

  function removeOption(lessonIndex, questionIndex, optionIndex) {
    setDraft((current) => ({
      ...current,
      lessons: current.lessons.map((lesson, index) => {
        if (index !== lessonIndex) return lesson;

        return {
          ...lesson,
          quiz: {
            ...lesson.quiz,
            questions: (lesson.quiz?.questions || []).map((question, idx) => {
              if (idx !== questionIndex) return question;
              const nextOptions = (question.options || []).filter((_option, optionIdx) => optionIdx !== optionIndex);
              return {
                ...question,
                options: nextOptions.length >= 2 ? nextOptions : [createEmptyOption(0), createEmptyOption(1)],
              };
            }),
          },
        };
      }),
    }));
  }

  function setOptionField(lessonIndex, questionIndex, optionIndex, field, value) {
    setDraft((current) => ({
      ...current,
      lessons: current.lessons.map((lesson, index) => {
        if (index !== lessonIndex) return lesson;

        return {
          ...lesson,
          quiz: {
            ...lesson.quiz,
            questions: (lesson.quiz?.questions || []).map((question, idx) => {
              if (idx !== questionIndex) return question;

              if (field === "isCorrect" && question.type === "single_select" && value) {
                return {
                  ...question,
                  options: (question.options || []).map((option, optionIdx) => ({
                    ...option,
                    isCorrect: optionIdx === optionIndex,
                  })),
                };
              }

              return {
                ...question,
                options: (question.options || []).map((option, optionIdx) =>
                  optionIdx === optionIndex
                    ? {
                        ...option,
                        [field]: value,
                      }
                    : option,
                ),
              };
            }),
          },
        };
      }),
    }));
  }

  async function uploadQuestionImageFile({ lessonIndex, questionIndex, file }) {
    if (readOnly || !file) return;
    const fileType = String(file.type || "").toLowerCase();
    if (!fileType.startsWith("image/")) {
      setError("Only image files can be uploaded for quiz question media.");
      return;
    }

    const questionImageKey = makeQuestionImageKey(lessonIndex, questionIndex);
    setUploadingQuestionImageKey(questionImageKey);
    setError("");

    try {
      const uploaded = await directBlobUpload(file, "workflow");
      const imageUrl = String(uploaded?.url || "").trim();
      if (!imageUrl) {
        throw new Error("Upload completed but no image URL was returned.");
      }

      setQuestionField(lessonIndex, questionIndex, "imageUrl", imageUrl);
    } catch (uploadError) {
      setError(String(uploadError?.message || "Unable to upload image."));
    } finally {
      setUploadingQuestionImageKey("");
    }
  }

  function triggerQuestionImagePicker(lessonIndex, questionIndex) {
    const key = makeQuestionImageKey(lessonIndex, questionIndex);
    questionImageInputRefs.current[key]?.click();
  }

  function clearQuestionImage(lessonIndex, questionIndex) {
    setQuestionField(lessonIndex, questionIndex, "imageUrl", "");
    setQuestionField(lessonIndex, questionIndex, "imageAlt", "");
  }

  async function createCourseFromDraft() {
    if (readOnly) return;

    setSaving(true);
    setError("");

    try {
      const payload = buildPayloadFromDraft(draft);
      const response = await fetch("/api/admin/lms/courses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(String(data?.error || "Unable to create course."));
      }

      const created = data?.course;
      const refreshedResponse = await fetch("/api/admin/lms/courses", {
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const refreshedData = await refreshedResponse.json().catch(() => ({}));
      if (refreshedResponse.ok) {
        const nextCourses = Array.isArray(refreshedData?.items) ? refreshedData.items : [];
        setCourses(nextCourses);
      }

      if (created?.id) {
        setSelectedCourseId(created.id);
        await loadCourseById(created.id);
      }

      await refreshAnalytics();
    } catch (saveError) {
      setError(String(saveError?.message || "Unable to create course."));
    } finally {
      setSaving(false);
    }
  }

  async function saveCourseDraft() {
    if (readOnly || !selectedCourseId) return;

    setSaving(true);
    setError("");

    try {
      const payload = buildPayloadFromDraft(draft);
      const response = await fetch(`/api/admin/lms/courses/${selectedCourseId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(String(data?.error || "Unable to save course draft."));
      }

      if (data?.course) {
        const nextDraft = normalizeCourseDraft(data.course);
        setDraft(nextDraft);
        setSavedDraftFingerprint(JSON.stringify(nextDraft));
      }
      const refreshedResponse = await fetch("/api/admin/lms/courses", { cache: "no-store", headers: { Accept: "application/json" } });
      const refreshedData = await refreshedResponse.json().catch(() => ({}));
      if (refreshedResponse.ok) setCourses(Array.isArray(refreshedData?.items) ? refreshedData.items : []);
      await refreshAnalytics();
    } catch (saveError) {
      setError(String(saveError?.message || "Unable to save course draft."));
    } finally {
      setSaving(false);
    }
  }

  async function publishCourse() {
    if (readOnly || !selectedCourseId) return;

    setPublishing(true);
    setError("");

    try {
      const response = await fetch(`/api/admin/lms/courses/${selectedCourseId}/publish`, {
        method: "POST",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(String(data?.error || "Unable to publish course."));
      }

      const refreshedResponse = await fetch("/api/admin/lms/courses", { cache: "no-store", headers: { Accept: "application/json" } });
      const refreshedData = await refreshedResponse.json().catch(() => ({}));
      if (refreshedResponse.ok) setCourses(Array.isArray(refreshedData?.items) ? refreshedData.items : []);
      await loadCourseById(selectedCourseId);
      await refreshAnalytics();
    } catch (publishError) {
      setError(String(publishError?.message || "Unable to publish course."));
    } finally {
      setPublishing(false);
    }
  }

  async function deleteCourse() {
    if (readOnly || !selectedCourseId) return;
    const selectedCourseTitle = String(selectedCourseSummary?.title || "this course").trim();
    const confirmed = window.confirm(
      `Delete "${selectedCourseTitle}"?\n\nThis will permanently remove the draft and all published snapshots for this course.`,
    );
    if (!confirmed) return;

    setDeleting(true);
    setError("");

    try {
      const response = await fetch(`/api/admin/lms/courses/${selectedCourseId}`, {
        method: "DELETE",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(String(data?.error || "Unable to delete course."));
      }

      await loadInitialData();
    } catch (deleteError) {
      setError(String(deleteError?.message || "Unable to delete course."));
    } finally {
      setDeleting(false);
    }
  }

  function toggleEmployeeSelection(employeeId) {
    setSelectedEmployeeIds((current) => {
      if (current.includes(employeeId)) {
        return current.filter((id) => id !== employeeId);
      }
      return [...current, employeeId];
    });
  }

  async function assignCourse() {
    if (readOnly || !hasAssignmentAccess || !selectedCourseId || selectedEmployeeIds.length === 0) return;

    setAssigning(true);
    setError("");

    try {
      const response = await fetch(`/api/admin/lms/courses/${selectedCourseId}/assign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeUserIds: selectedEmployeeIds,
          dueDate: assignmentDueDate || null,
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(String(data?.error || "Unable to assign course."));
      }

      setSelectedEmployeeIds([]);
      await refreshAnalytics();
    } catch (assignError) {
      setError(String(assignError?.message || "Unable to assign course."));
    } finally {
      setAssigning(false);
    }
  }

  if (loading) {
    return <p className="text-sm text-neutral-700">Loading Academy management data...</p>;
  }

  return (
    <div className="space-y-6">
      {readOnly ? (
        <p className="rounded-none border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-700">
          Read-only mode: Academy authoring requires admin access or an approved `write_lms_courses` ACL grant.
        </p>
      ) : null}

      {!readOnly && (!hasAssignmentAccess || !hasProgressAccess) ? (
        <p className="rounded-none border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-700">
          Course authoring is enabled. Assignments and analytics remain available to admins only.
        </p>
      ) : null}

      {error ? (
        <p className="rounded-none border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{error}</p>
      ) : null}

      {<AnimatePresence>{activeView === "builder" ? (
        <motion.section initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:0.12}} className="space-y-4">
        <div className="flex flex-col gap-3 border-b border-neutral-200 pb-3 sm:flex-row sm:items-end">
          <label className="w-64 max-w-full space-y-1">
            <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-neutral-500">Course</span>
            <SiteSelect
              value={selectedCourseId}
              onChange={(event) => {
                const courseId = event.target.value;
                if (!courseId) return startNewDraft();
                if (!confirmDiscardChanges()) return;
                setSelectedCourseId(courseId);
                loadCourseById(courseId);
              }}
              className="h-11 w-full rounded-md border border-neutral-200 bg-[#111] px-3 text-sm text-white outline-none focus:border-[#737373]/60"
            >
              <option value="">New course draft</option>
              {courses.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.title} · {course.latestPublishedVersion ? `Published v${course.latestPublishedVersion.versionNumber}` : "Draft"}
                </option>
              ))}
            </SiteSelect>
          </label>
          <button
            type="button"
            onClick={startNewDraft}
            className="h-11 rounded-md border border-[#737373] bg-[#f5f5f5] px-4 text-sm font-semibold text-slate-900 transition hover:bg-[#f7eac2]"
          >
            New course
          </button>
        </div>

        <div className="space-y-6 rounded-lg border border-neutral-200 bg-white p-4 sm:p-4">
          <header className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-white">
                {selectedCourseId ? draft.title || "Untitled course" : "Create a course"}
              </h2>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span>{draft.lessons.length} {draft.lessons.length === 1 ? "lesson" : "lessons"}</span>
                <span aria-hidden="true">·</span>
                <span>{questionCount} {questionCount === 1 ? "quiz question" : "quiz questions"}</span>
                {isDirty ? <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">Unsaved changes</span> : null}
              </div>
            </div>
            {selectedCourseSummary?.latestPublishedVersion ? <Badge tone="ok">v{selectedCourseSummary.latestPublishedVersion.versionNumber} published</Badge> : <Badge>Draft only</Badge>}
          </header>

          <motion.section initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:0.12}} className="grid gap-3 border-0 bg-white py-3 lg:grid-cols-[minmax(0,1fr)_280px]">
            <div className="space-y-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-neutral-500">Course title</span>
              <input
                value={draft.title}
                onChange={(event) => setCourseField("title", event.target.value)}
                className="h-11 w-full rounded-md border border-neutral-200 bg-[#0c0c0c] px-3 text-sm text-white outline-none focus:border-[#737373]/60"
                placeholder="Safety Onboarding"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-neutral-500">Description</span>
              <textarea
                value={draft.description}
                onChange={(event) => setCourseField("description", event.target.value)}
                rows={4}
                className="w-full rounded-md border border-neutral-200 bg-[#0c0c0c] px-3 py-1.5 text-sm leading-6 text-white outline-none focus:border-[#737373]/60"
                placeholder="Course overview, expected outcomes, and prerequisites."
              />
            </label>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-600">Course image <span className="text-slate-400">· optional</span></p>
              {draft.imageUrl ? (
                <div className="overflow-hidden rounded-md border border-slate-200 bg-white ">
                  <div className="aspect-[16/9] overflow-hidden">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={draft.imageUrl} alt={draft.imageAlt || ""} className="h-full w-full object-cover" />
                  </div>
                  <div className="space-y-2 p-3">
                    <input
                      aria-label="Course image alt text"
                      value={draft.imageAlt}
                      onChange={(event) => setCourseField("imageAlt", event.target.value)}
                      className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-xs text-white outline-none focus:border-neutral-200"
                      placeholder="Describe the image"
                    />
                    <div className="flex gap-2">
                      <button type="button" onClick={() => courseImageInputRef.current?.click()} disabled={readOnly || uploadingCourseImage} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-[#737373] hover:text-slate-950 disabled:opacity-50">{uploadingCourseImage ? "Uploading…" : "Replace"}</button>
                      <button type="button" onClick={clearCourseImage} disabled={readOnly || uploadingCourseImage} className="rounded-lg px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50">Remove</button>
                    </div>
                  </div>
                </div>
              ) : (
                <div
                  role="button"
                  tabIndex={readOnly ? -1 : 0}
                  aria-label="Upload course image"
                  onClick={() => !readOnly && courseImageInputRef.current?.click()}
                  onKeyDown={(event) => {
                    if (!readOnly && ["Enter", " "].includes(event.key)) {
                      event.preventDefault();
                      courseImageInputRef.current?.click();
                    }
                  }}
                  onDragOver={(event) => { event.preventDefault(); setDragOverCourseImage(true); }}
                  onDragLeave={() => setDragOverCourseImage(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDragOverCourseImage(false);
                    if (!readOnly) uploadCourseImageFile(event.dataTransfer?.files?.[0]);
                  }}
                  className={`grid aspect-[16/9] cursor-pointer place-items-center rounded-md border border-dashed px-5 text-center transition ${dragOverCourseImage ? "border-[#737373] bg-[#737373]/10" : "border-slate-300 bg-slate-50 hover:border-[#737373] hover:bg-[#fafafa]"}`}
                >
                  <div><p className="text-sm font-semibold text-slate-700">{uploadingCourseImage ? "Uploading…" : "Add course image"}</p><p className="mt-1 text-xs text-slate-400">Drop or browse · JPG, PNG, WebP, GIF</p></div>
                </div>
              )}
              <input
                ref={courseImageInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) uploadCourseImageFile(file);
                  event.currentTarget.value = "";
                }}
              />
            </div>
          </motion.section>

          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div><h3 className="text-base font-semibold text-white">Lessons</h3><p className="mt-1 text-xs text-neutral-500">Choose a lesson, then edit its content and quiz below.</p></div>
              <button
                type="button"
                onClick={addLesson}
                disabled={readOnly}
                className="rounded-md border border-neutral-200 px-3 py-2 text-xs font-semibold text-neutral-700 transition hover:border-neutral-200 hover:text-neutral-900 disabled:opacity-60"
              >
                Add lesson
              </button>
            </div>

            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3" role="tablist" aria-label="Course lessons">
              {draft.lessons.map((lesson, lessonIndex) => {
                const active = lessonIndex === activeLessonIndex;
                const lessonQuestions = lesson.quiz?.questions?.length || 0;
                return (
                  <button
                    key={`lesson-tab-${lesson.key}-${lessonIndex}`}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveLessonIndex(lessonIndex)}
                    className={`flex min-w-0 items-center gap-3 rounded-md border px-3 py-1.5 text-left transition ${active ? "border-[#737373] bg-[#f5f5f5] " : "border-slate-200 bg-white hover:border-slate-300"}`}
                  >
                    <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg text-xs font-bold ${active ? "bg-[#737373] text-slate-950" : "bg-slate-100 text-slate-500"}`}>{lessonIndex + 1}</span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-slate-800">{lesson.title || "Untitled lesson"}</span>
                      <span className="block text-xs text-slate-500">{lessonQuestions} {lessonQuestions === 1 ? "question" : "questions"}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            {draft.lessons.map((lesson, lessonIndex) => lessonIndex !== activeLessonIndex ? null : (
              <article key={`${lesson.key}-${lessonIndex}`} className="space-y-5 border-0 bg-white py-3 sm:p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div><p className="text-xs text-neutral-500">Lesson {lessonIndex + 1} of {draft.lessons.length}</p><p className="mt-0.5 text-sm font-semibold text-white">{lesson.title || "Untitled lesson"}</p></div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => moveLesson(lessonIndex, -1)}
                      disabled={lessonIndex === 0 || readOnly}
                      className="rounded-lg border border-neutral-200 px-2.5 py-1.5 text-xs text-neutral-500 hover:text-neutral-900 disabled:opacity-30"
                    >
                      Up
                    </button>
                    <button
                      type="button"
                      onClick={() => moveLesson(lessonIndex, 1)}
                      disabled={lessonIndex >= draft.lessons.length - 1 || readOnly}
                      className="rounded-lg border border-neutral-200 px-2.5 py-1.5 text-xs text-neutral-500 hover:text-neutral-900 disabled:opacity-30"
                    >
                      Down
                    </button>
                    <button
                      type="button"
                      onClick={() => removeLesson(lessonIndex)}
                      disabled={readOnly}
                      className="rounded-lg px-2.5 py-1.5 text-xs text-rose-300/65 hover:bg-rose-500/10 hover:text-rose-200 disabled:opacity-30"
                    >
                      Remove
                    </button>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="text-xs font-medium text-slate-600">Lesson key</span>
                    <input
                      value={lesson.key}
                      onChange={(event) => setLessonField(lessonIndex, "key", event.target.value)}
                      className="h-9 w-full rounded-none border border-neutral-200 bg-white px-2 text-sm text-white"
                      placeholder="lesson-1"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-xs font-medium text-slate-600">Lesson title</span>
                    <input
                      value={lesson.title}
                      onChange={(event) => setLessonField(lessonIndex, "title", event.target.value)}
                      className="h-9 w-full rounded-none border border-neutral-200 bg-white px-2 text-sm text-white"
                      placeholder="Fall Protection Basics"
                    />
                  </label>

                  <label className="space-y-1 sm:col-span-2">
                    <span className="text-xs font-medium text-slate-600">Lesson video URL <span className="font-normal text-slate-400">· YouTube</span></span>
                    <input
                      value={lesson.youtubeUrl}
                      onChange={(event) => setLessonField(lessonIndex, "youtubeUrl", event.target.value)}
                      className="h-9 w-full rounded-none border border-neutral-200 bg-white px-2 text-sm text-white"
                      placeholder="https://www.youtube.com/watch?v=..."
                    />
                  </label>

                  <AdminDisclosure className="group sm:col-span-2 rounded-md border border-neutral-200 bg-white">
                    <summary className="cursor-pointer list-none px-4 py-1.5 text-sm font-medium text-slate-700 marker:hidden">Notes and supporting text </summary>
                    <div className="space-y-3 border-t border-neutral-200 p-4">
                  <label className="block space-y-1">
                    <span className="text-xs text-neutral-500">Transcript</span>
                    <textarea
                      value={lesson.transcript}
                      onChange={(event) => setLessonField(lessonIndex, "transcript", event.target.value)}
                      rows={3}
                      className="w-full rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm text-white outline-none focus:border-neutral-200"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs text-neutral-500">Script / notes</span>
                    <textarea
                      value={lesson.script}
                      onChange={(event) => setLessonField(lessonIndex, "script", event.target.value)}
                      rows={3}
                      className="w-full rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm text-white outline-none focus:border-neutral-200"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs text-neutral-500">Supporting materials</span>
                    <textarea
                      value={lesson.materialsText}
                      onChange={(event) => setLessonField(lessonIndex, "materialsText", event.target.value)}
                      rows={3}
                      className="w-full rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm text-white outline-none focus:border-neutral-200"
                    />
                  </label>
                    </div>
                  </AdminDisclosure>
                </div>

                <AdminDisclosure className="group rounded-md border border-neutral-200 bg-white">
                  <summary className="cursor-pointer list-none px-4 py-1.5 text-sm font-medium text-slate-700">Lesson images <span className="ml-2 text-xs font-normal text-slate-400">{(lesson.images || []).filter((image) => image.url).length} added</span></summary>
                  <div className="space-y-3 border-t border-neutral-200 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs text-neutral-500">Optional supporting images</p>
                    <button
                      type="button"
                      onClick={() => addLessonImage(lessonIndex)}
                      disabled={readOnly}
                      className="rounded-none border border-neutral-200 px-2 py-1 text-[11px] uppercase tracking-[0.08em] text-neutral-700 disabled:opacity-50"
                    >
                      Add Image
                    </button>
                  </div>

                  <div className="space-y-2">
                    {(lesson.images || []).map((image, imageIndex) => (
                      <div key={`img-${lessonIndex}-${imageIndex}`} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                        <input
                          value={image.url}
                          onChange={(event) =>
                            setLessonImageField(lessonIndex, imageIndex, "url", event.target.value)
                          }
                          className="h-9 rounded-none border border-neutral-200 bg-white px-2 text-sm text-white"
                          placeholder="https://..."
                        />
                        <input
                          value={image.alt}
                          onChange={(event) =>
                            setLessonImageField(lessonIndex, imageIndex, "alt", event.target.value)
                          }
                          className="h-9 rounded-none border border-neutral-200 bg-white px-2 text-sm text-white"
                          placeholder="Alt text"
                        />
                        <button
                          type="button"
                          onClick={() => removeLessonImage(lessonIndex, imageIndex)}
                          disabled={readOnly}
                          className="h-9 rounded-none border border-rose-500/50 px-2 text-[11px] uppercase tracking-[0.08em] text-rose-200 disabled:opacity-50"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                  </div>
                </AdminDisclosure>

                <AdminDisclosure className="group overflow-hidden rounded-lg border border-slate-200 bg-white ">
                  <summary className="cursor-pointer list-none px-5 py-2 text-sm font-semibold text-slate-900">Quiz <span className="ml-2 text-xs font-normal text-slate-500">{(lesson.quiz?.questions || []).length} questions · {lesson.quiz?.passThreshold ?? 80}% to pass</span></summary>
                  <div className="space-y-4 border-t border-slate-200 bg-slate-50/60 p-4 sm:p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-medium text-slate-500">Questions and answers</p>
                    <button
                      type="button"
                      onClick={() => addQuestion(lessonIndex)}
                      disabled={readOnly}
                      className="rounded-lg bg-slate-950 px-3 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
                    >
                      Add Question
                    </button>
                  </div>

                  <label className="flex max-w-[220px] flex-col gap-1">
                    <span className="text-xs font-medium text-slate-600">Pass threshold (%)</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={lesson.quiz?.passThreshold ?? 80}
                      onChange={(event) =>
                        setLessonQuizField(lessonIndex, "passThreshold", Number(event.target.value || 0))
                      }
                      className="h-10 rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#737373]"
                    />
                  </label>

                  {(lesson.quiz?.questions || []).map((question, questionIndex) => (
                    <AdminDisclosure key={question.id || `${lessonIndex}-${questionIndex}`} className="group overflow-hidden rounded-lg border border-slate-200 bg-white ">
                      <summary className="cursor-pointer list-none px-4 py-1.5 text-sm text-slate-800">
                        <span className="mr-3 inline-grid h-6 min-w-6 place-items-center rounded-full bg-slate-100 px-1.5 text-[11px] font-bold text-slate-500">{questionIndex + 1}</span>
                        <span className="font-medium">{question.prompt || "Untitled question"}</span>
                        
                      </summary>
                      <div className="space-y-4 border-t border-slate-200 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-400">Question settings</p>
                        <button
                          type="button"
                          onClick={() => removeQuestion(lessonIndex, questionIndex)}
                          disabled={readOnly}
                          className="rounded-lg px-3 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"
                        >
                          Remove
                        </button>
                      </div>

                      <div className="grid gap-2 sm:grid-cols-[1fr_220px]">
                        <input
                          value={question.prompt}
                          onChange={(event) => setQuestionField(lessonIndex, questionIndex, "prompt", event.target.value)}
                          className="h-11 rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#737373]"
                          placeholder="Question prompt"
                        />
                        <SiteSelect
                          value={question.type}
                          onChange={(event) => setQuestionField(lessonIndex, questionIndex, "type", event.target.value)}
                          className="h-11 rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#737373]"
                        >
                          <option value="single_select">Single Select</option>
                          <option value="multi_select">Multi Select</option>
                        </SiteSelect>
                      </div>

                      <div className="space-y-2">
                        {question.imageUrl ? (
                          <div className="space-y-3 rounded-md border border-neutral-200 bg-white/[0.03] p-3">
                            <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={question.imageUrl}
                                alt={question.imageAlt || `Question ${questionIndex + 1} image`}
                                className="max-h-56 w-full object-contain"
                              />
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => triggerQuestionImagePicker(lessonIndex, questionIndex)}
                                disabled={readOnly || uploadingQuestionImageKey === makeQuestionImageKey(lessonIndex, questionIndex)}
                                className="rounded-full border border-neutral-200 px-3 py-1 text-[11px] uppercase tracking-[0.08em] text-neutral-700 transition hover:bg-neutral-100 disabled:opacity-60"
                              >
                                {uploadingQuestionImageKey === makeQuestionImageKey(lessonIndex, questionIndex) ? "Uploading..." : "Replace Image"}
                              </button>
                              <button
                                type="button"
                                onClick={() => clearQuestionImage(lessonIndex, questionIndex)}
                                disabled={readOnly || uploadingQuestionImageKey === makeQuestionImageKey(lessonIndex, questionIndex)}
                                className="rounded-full border border-rose-500/50 px-3 py-1 text-[11px] uppercase tracking-[0.08em] text-rose-200 transition hover:bg-rose-500/10 disabled:opacity-60"
                              >
                                Remove Image
                              </button>
                            </div>

                            <input
                              value={question.imageAlt || ""}
                              onChange={(event) => setQuestionField(lessonIndex, questionIndex, "imageAlt", event.target.value)}
                              className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm text-white"
                              placeholder="Image alt text (optional)"
                            />
                          </div>
                        ) : (
                          <button
                            type="button"
                            onDragOver={(event) => {
                              event.preventDefault();
                              setDragOverQuestionImageKey(makeQuestionImageKey(lessonIndex, questionIndex));
                            }}
                            onDragLeave={(event) => {
                              event.preventDefault();
                              setDragOverQuestionImageKey((current) =>
                                current === makeQuestionImageKey(lessonIndex, questionIndex) ? "" : current,
                              );
                            }}
                            onDrop={(event) => {
                              event.preventDefault();
                              setDragOverQuestionImageKey("");
                              if (readOnly) return;
                              const file = event.dataTransfer?.files?.[0] || null;
                              if (file) {
                                uploadQuestionImageFile({ lessonIndex, questionIndex, file });
                              }
                            }}
                            onClick={() => {
                              if (readOnly) return;
                              triggerQuestionImagePicker(lessonIndex, questionIndex);
                            }}
                            onKeyDown={(event) => {
                              if (readOnly) return;
                              if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                triggerQuestionImagePicker(lessonIndex, questionIndex);
                              }
                            }}
                            aria-label="Upload question image"
                            disabled={readOnly || uploadingQuestionImageKey === makeQuestionImageKey(lessonIndex, questionIndex)}
                            className={`flex h-20 w-full items-center justify-center rounded-md border border-dashed px-4 text-center text-xs transition disabled:opacity-50 ${
                              dragOverQuestionImageKey === makeQuestionImageKey(lessonIndex, questionIndex)
                                ? "border-[#737373] bg-amber-50 text-[#7a5c18]"
                                : "border-slate-300 bg-slate-50 text-slate-500 hover:border-[#737373] hover:bg-amber-50/50"
                            }`}
                          >
                            <span><span className="block text-sm font-semibold text-slate-700">{uploadingQuestionImageKey === makeQuestionImageKey(lessonIndex, questionIndex) ? "Uploading…" : "Add an image"}</span><span className="mt-1 block">Drop a file or click to browse</span></span>
                          </button>
                        )}

                        <input
                          ref={(node) => {
                            questionImageInputRefs.current[makeQuestionImageKey(lessonIndex, questionIndex)] = node;
                          }}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(event) => {
                            const file = event.target.files?.[0] || null;
                            if (file) {
                              uploadQuestionImageFile({ lessonIndex, questionIndex, file });
                            }
                            event.currentTarget.value = "";
                          }}
                        />
                      </div>

                      <div className="space-y-2">
                        {(question.options || []).map((option, optionIndex) => (
                          <div key={option.id || `${questionIndex}-${optionIndex}`} className={`grid items-center gap-2 rounded-md border p-2 sm:grid-cols-[auto_minmax(0,1fr)_auto] ${option.isCorrect ? "border-emerald-200 bg-emerald-50/60" : "border-slate-200 bg-white"}`}>
                            <label className="inline-flex h-9 cursor-pointer items-center gap-2 px-2 text-xs font-semibold text-slate-600">
                              <DateInput
                                type={question.type === "single_select" ? "radio" : "checkbox"}
                                name={`question-${lessonIndex}-${questionIndex}`}
                                checked={Boolean(option.isCorrect)}
                                onChange={(event) =>
                                  setOptionField(lessonIndex, questionIndex, optionIndex, "isCorrect", event.target.checked)
                                }
                              />
                              <span className={option.isCorrect ? "text-emerald-700" : ""}>{option.isCorrect ? "Correct" : String.fromCharCode(65 + optionIndex)}</span>
                            </label>
                            <input
                              value={option.text}
                              onChange={(event) =>
                                setOptionField(lessonIndex, questionIndex, optionIndex, "text", event.target.value)
                              }
                              className="h-10 min-w-0 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#737373]"
                              placeholder={`Answer ${String.fromCharCode(65 + optionIndex)}`}
                            />
                            <button
                              type="button"
                              onClick={() => removeOption(lessonIndex, questionIndex, optionIndex)}
                              disabled={readOnly}
                              className="h-9 rounded-lg px-3 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={() => addOption(lessonIndex, questionIndex)}
                        disabled={readOnly}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:border-[#737373] hover:bg-amber-50 disabled:opacity-50"
                      >
                        Add Option
                      </button>
                      </div>
                    </AdminDisclosure>
                  ))}
                  </div>
                </AdminDisclosure>
              </article>
            ))}
          </div>

          <div className="sticky bottom-3 z-20 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white/95 p-3 shadow-[0_14px_40px_rgba(15,23,42,0.16)] backdrop-blur-xl">
            <button
              type="button"
              onClick={selectedCourseId ? saveCourseDraft : createCourseFromDraft}
              disabled={saving || readOnly || !isDirty}
              className="inline-flex min-h-7 items-center rounded-md bg-[#737373] px-4 text-sm font-semibold text-black transition hover:bg-[#dbc17f] disabled:opacity-60"
            >
              {saving ? "Saving..." : selectedCourseId ? "Save Draft" : "Create Draft"}
            </button>

            <button
              type="button"
              onClick={publishCourse}
              disabled={!hasSelectedCourse || isDirty || publishing || deleting || readOnly}
              className="inline-flex min-h-7 items-center rounded-md border border-neutral-200 px-4 text-sm font-semibold text-neutral-700 transition hover:border-neutral-200 hover:text-neutral-900 disabled:opacity-60"
            >
              {publishing ? "Publishing..." : isDirty ? "Save before publishing" : "Publish Snapshot"}
            </button>

            <span className={`text-xs font-medium ${isDirty ? "text-amber-700" : "text-slate-500"}`} aria-live="polite">
              {isDirty ? "Changes are not saved yet" : selectedCourseId ? "Draft is saved" : "Start editing to create this course"}
            </span>

            <MenuDisclosure showChevron className="relative ml-auto">
              <summary className="cursor-pointer list-none rounded-md px-3 py-2 text-sm text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-700">More</summary>
              <AnimatedMenu className="absolute bottom-12 right-0 min-w-48 rounded-md border border-neutral-200 bg-[#111] p-2 shadow-2xl">
                <button
                  type="button"
                  onClick={deleteCourse}
                  disabled={!hasSelectedCourse || publishing || saving || deleting || readOnly}
                  className="w-full rounded-lg px-3 py-2 text-left text-sm text-rose-300/75 hover:bg-rose-500/10 hover:text-rose-200 disabled:opacity-40"
                >
                  {deleting ? "Deleting…" : "Delete course"}
                </button>
              </AnimatedMenu>
            </MenuDisclosure>
          </div>
        </div>
        </motion.section>
      ) : null}</AnimatePresence>}

      {activeView === "assignments" && hasAssignmentAccess ? (
        <motion.section initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:0.12}} className="grid gap-4 xl:grid-cols-[1fr_1fr]">
        <article className="space-y-3 rounded-none border border-neutral-200 bg-white p-4">
          <header>
            <h3 className="text-base font-semibold text-white">Bulk Employee Assignment</h3>
          </header>

          <div className="space-y-3">
            <label className="space-y-1">
              <span className="text-xs uppercase tracking-[0.08em] text-neutral-500">Course</span>
              <SiteSelect
                value={selectedCourseId}
                onChange={(event) => setSelectedCourseId(event.target.value)}
                className="h-9 w-full rounded-none border border-neutral-200 bg-white px-2 text-sm text-white"
              >
                <option value="">Select a course</option>
                {courses.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.title}
                  </option>
                ))}
              </SiteSelect>
            </label>

            <label className="space-y-1">
              <span className="text-xs uppercase tracking-[0.08em] text-neutral-500">Optional Due Date</span>
              <DateInput
                type="date"
                value={assignmentDueDate}
                onChange={(event) => setAssignmentDueDate(event.target.value)}
                className="h-9 w-full rounded-none border border-neutral-200 bg-white px-2 text-sm text-white"
              />
            </label>

            <div className="max-h-64 space-y-2 overflow-auto rounded-none border border-neutral-200 bg-white p-2">
              {employees.length === 0 ? (
                <p className="text-sm text-neutral-500">No employees available for assignment.</p>
              ) : (
                employees.map((employee) => {
                  const checked = selectedEmployeeIds.includes(employee.id);
                  return (
                    <label key={employee.id} className="flex items-start gap-2 rounded-none border border-neutral-200 bg-white px-2 py-1.5 text-sm text-neutral-700">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleEmployeeSelection(employee.id)}
                        className="mt-1"
                      />
                      <span>
                        <span className="font-semibold text-white">{employee.name || employee.email}</span>
                        <span className="ml-1 text-xs text-neutral-500">{employee.email}</span>
                      </span>
                    </label>
                  );
                })
              )}
            </div>

            <button
              type="button"
              onClick={assignCourse}
              disabled={assigning || readOnly || !hasSelectedCourse || !selectedCoursePublished || selectedEmployeeIds.length === 0}
              className="inline-flex min-h-7 items-center rounded-none border border-[#737373]/70 bg-[#737373] px-4 text-sm font-semibold text-black disabled:opacity-60"
            >
              {assigning ? "Assigning..." : `Assign to ${selectedEmployeeIds.length} employee${selectedEmployeeIds.length === 1 ? "" : "s"}`}
            </button>
            {!selectedCoursePublished && hasSelectedCourse ? (
              <p className="text-xs text-amber-200">Publish this course first before assigning it to employees.</p>
            ) : null}
          </div>
        </article>

        <article className="space-y-3 rounded-none border border-neutral-200 bg-white p-4">
          <header className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-white">Current Employee Course States</h3>
            </div>
            <button
              type="button"
              onClick={refreshAnalytics}
              className="rounded-none border border-neutral-200 px-2 py-1 text-[11px] uppercase tracking-[0.08em] text-neutral-700"
            >
              Refresh
            </button>
          </header>

          <div className="max-h-[420px] space-y-2 overflow-auto">
            {assignmentRows.length === 0 ? (
              <p className="text-sm text-neutral-500">No assignments yet.</p>
            ) : (
              assignmentRows.map((item) => {
                const dueState = String(item?.metrics?.dueState || "").toLowerCase();
                const displayStatus = String(item?.metrics?.displayStatus || item?.status || "Assigned");
                const tone = dueState === "overdue" ? "overdue" : dueState === "due" ? "due" : "ok";

                return (
                  <div key={item.id} className="rounded-none border border-neutral-200 bg-white p-3 text-sm text-neutral-700">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold text-white">{item.employee?.name || item.employee?.email}</p>
                      <Badge tone={tone}>{displayStatus}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-neutral-500">{item.course?.title}</p>
                    <p className="mt-1 text-xs text-neutral-500">
                      Due: {item.dueDate || "-"} · Completed lessons: {item.metrics?.completedLessons || 0}/{item.metrics?.lessonCount || 0}
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </article>
        </motion.section>
      ) : null}

      {activeView === "progress" && hasProgressAccess ? (
        <motion.section initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:0.12}} className="grid gap-4 xl:grid-cols-[1fr_1fr]">
        <article className="space-y-3 rounded-none border border-neutral-200 bg-white p-4">
          <header>
            <h3 className="text-base font-semibold text-white">Employee Performance Rankings</h3>
          </header>

          <div className="max-h-[560px] overflow-auto rounded-none border border-neutral-200 bg-white">
            <table className="min-w-full text-left text-xs text-neutral-700">
              <thead className="bg-white uppercase tracking-[0.08em] text-neutral-500">
                <tr>
                  <th className="px-2 py-2">Employee</th>
                  <th className="px-2 py-2">Composite</th>
                  <th className="px-2 py-2">Quiz</th>
                  <th className="px-2 py-2">On-Time</th>
                  <th className="px-2 py-2">Efficiency</th>
                </tr>
              </thead>
              <tbody>
                {leaderboardRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-2 py-2 text-neutral-500">
                      No leaderboard entries yet.
                    </td>
                  </tr>
                ) : (
                  leaderboardRows.map((row) => (
                    <Fragment key={row.employee?.id || row.employee?.email || `${row.assignmentsTotal || 0}-${row.assignmentsCompleted || 0}`}>
                      <tr className="border-t border-neutral-200">
                        <td className="px-2 py-2">
                          <p className="font-semibold text-white">{row.employee?.name || row.employee?.email}</p>
                          <p className="text-[11px] text-neutral-500">{row.assignmentsCompleted || 0}/{row.assignmentsTotal || 0} complete</p>
                        </td>
                        <td className="px-2 py-2 text-[#737373]">{Number(row.compositeGrade || 0).toFixed(2)}</td>
                        <td className="px-2 py-2">{Number(row.quizComponent || 0).toFixed(2)}</td>
                        <td className="px-2 py-2">{Number(row.onTimeComponent || 0).toFixed(2)}</td>
                        <td className="px-2 py-2">{Number(row.efficiencyComponent || 0).toFixed(2)}</td>
                      </tr>
                      <tr className="border-t border-neutral-200">
                        <td colSpan={5} className="px-2 py-2">
                          <div className="space-y-2">
                            <p className="text-[11px] uppercase tracking-[0.08em] text-neutral-500">Assigned Course Progress</p>
                            {Array.isArray(row.courseProgress) && row.courseProgress.length > 0 ? (
                              <div className="space-y-2">
                                {row.courseProgress.map((assignment) => {
                                  const metrics = assignment?.metrics || {};
                                  const lessonPercent = toPercent(metrics.lessonCompletionPercent || 0);
                                  const videoPercent = toPercent(metrics.videoCompletionPercent || 0);
                                  const averageWatchPercent = toPercent(metrics.videoAverageWatchedPercent || 0);
                                  const dueState = String(metrics.dueState || "").toLowerCase();
                                  const displayStatus = String(metrics.displayStatus || assignment.status || "Assigned");
                                  const statusNormalized = displayStatus.toLowerCase();
                                  const badgeTone = dueState === "overdue"
                                    ? "overdue"
                                    : dueState === "due"
                                      ? "due"
                                      : statusNormalized.includes("completed")
                                        ? "ok"
                                        : "default";

                                  return (
                                    <div key={assignment.assignmentId} className="rounded-none border border-neutral-200 bg-white p-2">
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div>
                                          <p className="font-semibold text-white">{assignment.course?.title || "Untitled Course"}</p>
                                          <p className="text-[11px] text-neutral-500">
                                            Lessons {Number(metrics.completedLessons || 0)}/{Number(metrics.lessonCount || 0)} · Quiz {Number(metrics.quizComponent || 0).toFixed(2)}%
                                          </p>
                                        </div>
                                        <Badge tone={badgeTone}>
                                          {displayStatus}
                                        </Badge>
                                      </div>

                                      <div className="mt-2 space-y-1">
                                        <div>
                                          <div className="mb-1 flex items-center justify-between text-[11px] text-neutral-500">
                                            <span>Lesson Completion</span>
                                            <span>{lessonPercent.toFixed(2)}%</span>
                                          </div>
                                          <div className="h-1.5 rounded-none bg-white/10">
                                            <div className="h-1.5 rounded-none bg-[#737373]" style={{ width: `${lessonPercent}%` }} />
                                          </div>
                                        </div>

                                        <div>
                                          <div className="mb-1 flex items-center justify-between text-[11px] text-neutral-500">
                                            <span>Video Completion</span>
                                            <span>{videoPercent.toFixed(2)}% ({Number(metrics.videoLessonsFullyWatched || 0)}/{Number(metrics.lessonCount || 0)} lessons)</span>
                                          </div>
                                          <div className="h-1.5 rounded-none bg-white/10">
                                            <div className="h-1.5 rounded-none bg-white/70" style={{ width: `${videoPercent}%` }} />
                                          </div>
                                          <p className="mt-1 text-[10px] text-neutral-500">Average watched: {averageWatchPercent.toFixed(2)}%</p>
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              <p className="text-[11px] text-neutral-500">No assigned courses.</p>
                            )}
                          </div>
                        </td>
                      </tr>
                    </Fragment>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </article>

        <article className="space-y-3 rounded-none border border-neutral-200 bg-white p-4">
          <header>
            <h3 className="text-base font-semibold text-white">Completion and Quiz Performance by Course</h3>
          </header>

          <div className="max-h-[420px] overflow-auto rounded-none border border-neutral-200 bg-white">
            <table className="min-w-full text-left text-xs text-neutral-700">
              <thead className="bg-white uppercase tracking-[0.08em] text-neutral-500">
                <tr>
                  <th className="px-2 py-2">Course</th>
                  <th className="px-2 py-2">Assigned</th>
                  <th className="px-2 py-2">Complete %</th>
                  <th className="px-2 py-2">Avg Quiz</th>
                  <th className="px-2 py-2">Overdue</th>
                </tr>
              </thead>
              <tbody>
                {courseAnalyticsRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-2 py-2 text-neutral-500">
                      No course analytics yet.
                    </td>
                  </tr>
                ) : (
                  courseAnalyticsRows.map((row) => (
                    <tr key={row.course?.id} className="border-t border-neutral-200">
                      <td className="px-2 py-2">
                        <p className="font-semibold text-white">{row.course?.title}</p>
                        <p className="text-[11px] text-neutral-500">Lessons: {row.lessonsCount || 0}</p>
                      </td>
                      <td className="px-2 py-2">{row.assignmentsTotal || 0}</td>
                      <td className="px-2 py-2">{Number(row.completionRate || 0).toFixed(2)}%</td>
                      <td className="px-2 py-2">{Number(row.averageQuizPercent || 0).toFixed(2)}</td>
                      <td className="px-2 py-2">{row.assignmentsOverdue || 0}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </article>
        </motion.section>
      ) : null}
    </div>
  );
}
