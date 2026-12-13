import {ownerRoute,updateEmployee} from '@/lib/admin-staff';
export const PATCH=ownerRoute(async (request,session,{params})=>updateEmployee((await params).id,await request.json()));
