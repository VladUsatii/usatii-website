import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { getActiveStaffSession } from '@/lib/staff-session';
import { listActiveStaffUsers } from '@/lib/staff-users';
import { ensureWorkFlowTenant, assertWorkFlowBoardPermission } from '@/lib/workflow-platform/store';
import { workFlowError, workFlowSuccess } from '@/lib/workflow-platform/http';

async function getHandler(_request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error('Authentication required.'), { status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const { boardId } = await params;
    await assertWorkFlowBoardPermission({ ...context, boardId, permission: 'item.read' });
    const people = await listActiveStaffUsers();
    return workFlowSuccess({ people: people.map(person => ({ id: String(person.id), label: person.name || person.email })) }, { correlationId });
  } catch (error) { return workFlowError(error, correlationId); }
}
export const GET = withPageAcl('/api/work-flow/v1/boards/:boardId/people', 'GET', getHandler);
