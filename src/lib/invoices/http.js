import 'server-only';
import { NextResponse } from 'next/server';
import { getQboRouteContext } from '@/lib/qbo/route-context';
import { invoiceError } from './store';

export async function invoiceActor(write=false){
  const {session,permissions,capabilities}=await getQboRouteContext();
  if(!session)throw invoiceError('Authentication required.',401);
  const grant=capabilities.pages?.invoices||{view:permissions.canView,write:permissions.canApproveWriteback};
  if(!grant.view||(write&&!grant.write))throw invoiceError('Invoicing write access is required to prepare or create invoices.',403);
  return {actor:session.user,capabilities,canWrite:grant.write};
}
export async function invoiceResponse(operation){try{return NextResponse.json({ok:true,...await operation()});}catch(error){
  const status=error.name==='ZodError'?400:error.status||500;
  if(status===500)console.error('Invoice request failed',error);
  return NextResponse.json({error:status===500?'Unable to complete the invoice request.':error.name==='ZodError'?error.issues.map(issue=>`${issue.path.join('.')}: ${issue.message}`).join('; '):error.message},{status});
}}
