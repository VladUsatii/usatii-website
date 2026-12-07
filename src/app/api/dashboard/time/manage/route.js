import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { getTimeManagement, postTimeManagement } from '@/lib/time/management-http';

const path = '/api/dashboard/time/manage';
export const GET = withPageAcl(path, 'GET', getTimeManagement);
export const POST = withPageAcl(path, 'POST', postTimeManagement);
