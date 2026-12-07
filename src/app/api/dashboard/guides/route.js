import { requirePortalSession } from '@/lib/portal/auth';
import { OPERATIONAL_GUIDES } from '@/lib/operational-guides';
import { listGuideWork, saveGuideWork } from '@/lib/guide-progress-store';

export async function GET() {
  const { session, error } = await requirePortalSession('admin');
  if (error) return error;
  return Response.json({ ...await listGuideWork(), userId: String(session.userId) }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request) {
  const { session, error } = await requirePortalSession('admin');
  if (error) return error;
  const data = await request.json().catch(() => null);
  const guide = OPERATIONAL_GUIDES.find(item => item.id === data?.guideId);
  if (!guide || !Number.isInteger(data.stepIndex) || data.stepIndex < 0 || data.stepIndex >= guide.steps.length ||
      !['step', 'progress', 'complete'].includes(data.action) ||
      (data.action === 'step' && typeof data.completed !== 'boolean') ||
      (data.action === 'complete' && data.stepIndex !== guide.steps.length - 1)) {
    return Response.json({ error: 'Invalid guide or checklist step.' }, { status: 400 });
  }
  const record = await saveGuideWork({ id: session.userId, name: session.email }, data, guide);
  return Response.json({ record });
}
