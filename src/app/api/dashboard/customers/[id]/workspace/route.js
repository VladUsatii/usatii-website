import { NextResponse } from 'next/server';
import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { getActiveStaffSession } from '@/lib/staff-session';
import { getCustomerWorkspace, saveCustomerWorkspace } from '@/lib/portal/dashboard-records';
import { getPortalDatabaseConfigPublicMessage, isPortalDatabaseConfigError } from '@/lib/portal/database';

export const runtime = 'nodejs';

function failure(error) {
  if (isPortalDatabaseConfigError(error)) return NextResponse.json({ error: getPortalDatabaseConfigPublicMessage() }, { status: 503 });
  if (String(error?.code || '').startsWith('invalid_')) return NextResponse.json({ error: error.message }, { status: 400 });
  console.error('Customer workspace request failed', error);
  return NextResponse.json({ error: 'Unable to update the customer workspace.' }, { status: 500 });
}

async function handleGET(_request, { params }) {

  try {
    const { id } = await params;
    return NextResponse.json({ workspace: await getCustomerWorkspace(id) });
  } catch (caught) {
    return failure(caught);
  }
}

async function handlePUT(request, { params }) {

  try {
    const { id } = await params;
    const body = await request.json();
    return NextResponse.json({ workspace: await saveCustomerWorkspace(id, body?.payload) });
  } catch (caught) {
    return failure(caught);
  }
}

export const GET = withPageAcl("/api/dashboard/customers/[id]/workspace", "GET", handleGET);

export const PUT = withPageAcl("/api/dashboard/customers/[id]/workspace", "PUT", handlePUT);
