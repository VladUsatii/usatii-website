import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { getActiveStaffSession } from '@/lib/staff-session';
import { OPERATIONAL_GUIDES } from '@/lib/operational-guides';
import { listGuideWork, saveGuideWork } from '@/lib/guide-progress-store';

async function handleGET() {
  const {user:session} = await getActiveStaffSession();
  return Response.json({ ...await listGuideWork(), userId: String(session.id) }, { headers: { 'Cache-Control': 'private, no-store' } });
}

async function handlePOST(request) {
  const {user:session} = await getActiveStaffSession();
  const data = await request.json().catch(() => null);
  const guide = OPERATIONAL_GUIDES.find(item => item.id === data?.guideId);
  if (!guide || !Number.isInteger(data.stepIndex) || data.stepIndex < 0 || data.stepIndex >= guide.steps.length ||
      !['step', 'progress', 'complete'].includes(data.action) ||
      (data.action === 'step' && typeof data.completed !== 'boolean') ||
      (data.action === 'complete' && data.stepIndex !== guide.steps.length - 1)) {
    return Response.json({ error: 'Invalid guide or checklist step.' }, { status: 400 });
  }
  const record = await saveGuideWork({ id: session.id, name: session.email }, data, guide);
  return Response.json({ record });
}

export const GET = withPageAcl("/api/dashboard/guides", "GET", handleGET);

export const POST = withPageAcl("/api/dashboard/guides", "POST", handlePOST);
