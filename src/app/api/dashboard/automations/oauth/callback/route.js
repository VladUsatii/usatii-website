import {withPageAcl} from '@/lib/dashboard-acl-guard';
import {currentDashboardAcl} from '@/lib/dashboard-acl-context';
import {finishOAuth} from '@/lib/automations/oauth';
export const runtime='nodejs';
export const GET=withPageAcl('/api/dashboard/automations/oauth/callback','GET',async request=>{
  const url=new URL(request.url),destination=new URL('/dashboard/?tab=automations',process.env.NEXTAUTH_URL || url.origin);
  try {await finishOAuth(currentDashboardAcl().user,{state:url.searchParams.get('state'),code:url.searchParams.get('code')});destination.searchParams.set('connection','connected');}
  catch {destination.searchParams.set('connection','needs_reconnect');}
  return Response.redirect(destination,303);
});
