import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { postTimeLocation } from '@/lib/time/location-http';

export const POST = withPageAcl('/api/dashboard/time/location', 'POST', postTimeLocation);
