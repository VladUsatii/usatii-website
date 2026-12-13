import {ownerRoute,hire} from '@/lib/admin-staff';
export const POST=ownerRoute(async (request,session)=>hire(await request.json(),session));
