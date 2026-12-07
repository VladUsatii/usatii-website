import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { getSalesScripts, createSalesScript, updateSalesScript } from '@/lib/sales/scripts';

export const GET = withPageAcl('/api/dashboard/sales/scripts', 'GET', getSalesScripts);
export const POST = withPageAcl('/api/dashboard/sales/scripts', 'POST', createSalesScript);
export const PATCH = withPageAcl('/api/dashboard/sales/scripts', 'PATCH', updateSalesScript);
