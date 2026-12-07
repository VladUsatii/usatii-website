import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { importSalesScript } from '@/lib/sales/script-import';

export const runtime = 'nodejs';
export const POST = withPageAcl('/api/dashboard/sales/scripts/import', 'POST', importSalesScript);
