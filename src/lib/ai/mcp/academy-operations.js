import "server-only";
import { z } from "zod";
import { dashboardRouteOperation, recordId, text } from "./dashboard-route-operation";

const lesson = (action, description, load, body) => dashboardRouteOperation("learning", description, {
  path: `/assignments/[assignmentId]/lessons/[lessonKey]/${action}`,
  params: { assignmentId: recordId, lessonKey: text(120) },
  method: "POST", load, body,
});

export const academyOperations = {
  open_my_academy_assignment: {
    page: "learning", description: "Open your own Academy assignment to watch course material or take its assessment in the dashboard.",
    args: z.strictObject({ assignmentId: recordId }),
    async run({ user }, { assignmentId }) {
      const { findLmsAssignmentForEmployee } = await import("@/lib/lms-store");
      if (!await findLmsAssignmentForEmployee({ assignmentId, employeeUserId: user.id })) {
        throw Object.assign(new Error("Academy assignment not found."), { status: 404 });
      }
      return { url: `https://usatii.com/dashboard/learning/${assignmentId}/` };
    },
  },
  start_my_academy_lesson: lesson("start-attempt", "Start or resume your own available Academy lesson attempt.",
    () => import("@/app/api/dashboard/learning/assignments/[assignmentId]/lessons/[lessonKey]/start-attempt/route"),
    z.strictObject({ forceNewAttempt: z.boolean().optional() })),
  record_my_academy_lesson_progress: lesson("progress", "Record lesson progress actually observed or confirmed by the employee. Never infer viewing or reading from elapsed chat time.",
    () => import("@/app/api/dashboard/learning/assignments/[assignmentId]/lessons/[lessonKey]/progress/route"),
    z.strictObject({ videoWatchedPercent: z.number().min(0).max(100).optional(), videoEnded: z.boolean().optional(),
      scrollCompleted: z.boolean().optional(), elapsedSeconds: z.number().int().nonnegative().optional() })),
  submit_my_academy_quiz_answers: lesson("submit-quiz", "Submit only the exact quiz options selected and confirmed by the employee. The Academy grades the attempt.",
    () => import("@/app/api/dashboard/learning/assignments/[assignmentId]/lessons/[lessonKey]/submit-quiz/route"),
    z.strictObject({ answers: z.array(z.strictObject({ questionId: text(120), selectedOptionIds: z.array(text(120)).max(100) })).min(1).max(200) })),
  complete_my_academy_lesson: lesson("complete", "Record completion of your lesson when all existing Academy gates are satisfied.",
    () => import("@/app/api/dashboard/learning/assignments/[assignmentId]/lessons/[lessonKey]/complete/route")),
  propose_course_builder_deletion: dashboardRouteOperation("course-builder", "Delete one Course Builder course. The platform blocks deletion when assignments exist.", {
    routePath: "/api/admin/lms/courses/[courseId]", params: { courseId: recordId }, query: { expectedUpdatedAt: z.iso.datetime({ offset: true }) },
    method: "DELETE", review: true, load: () => import("@/app/api/admin/lms/courses/[courseId]/route"),
    async authorize(_context, { courseId, expectedUpdatedAt }) {
      const { findLmsCourseById } = await import("@/lib/lms-store");
      const course = await findLmsCourseById(courseId);
      if (!course || +new Date(course.updatedAt) !== +new Date(expectedUpdatedAt)) {
        throw Object.assign(new Error("The course changed. Read it again before requesting deletion."), { status: 409, preExecution: true });
      }
    },
  }),
};
