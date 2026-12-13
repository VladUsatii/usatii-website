import { adminUser } from '@/lib/admin-staff';
import CourseProgress from '../_components/course-progress';

export default async function CourseProgressPage() {
  await adminUser();
  return <CourseProgress />;
}
