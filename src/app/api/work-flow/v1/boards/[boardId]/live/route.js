import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { getActiveStaffSession } from '@/lib/staff-session';
import { ensureWorkFlowTenant } from '@/lib/workflow-platform/store';
import { getWorkFlowLiveState } from '@/lib/workflow-platform/live-store';
import { workFlowError, workFlowSuccess } from '@/lib/workflow-platform/http';

async function handler(_request, { params }) {
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error('Authentication is required.'), { code: 'AUTHENTICATION_REQUIRED', status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const { boardId } = await params;
    return workFlowSuccess(await getWorkFlowLiveState({ context, boardId }));
  } catch (error) { return workFlowError(error); }
}

export const GET = withPageAcl('/api/work-flow/v1/boards/:boardId/live', 'GET', handler);
