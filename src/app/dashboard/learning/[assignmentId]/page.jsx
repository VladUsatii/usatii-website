import { redirect } from 'next/navigation';
import { getActiveStaffSession } from '@/lib/staff-session';
import { LearningCoursePlayer } from '@/components/dashboard/LearningCoursePlayer';
export default async function CoursePage({params}) {
  const {assignmentId}=await params;
  if (!await getActiveStaffSession()) redirect('/admin/login');
  return <LearningCoursePlayer assignmentId={assignmentId}/>;
}
