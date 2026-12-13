import {ownerRoute,directory,record,saveAccess} from '@/lib/admin-staff';
export const GET=ownerRoute(async request=>{
  const id=request.nextUrl.searchParams.get('userId');
  return id ? {record:await record(id)} : {users:await directory()};
});
export const PUT=ownerRoute(async (request,session)=>saveAccess(await request.json(),session));
