import { calendarActor } from "@/lib/calendar-actor";
import { getCalendarChangeAccess } from "@/lib/calendar-change-access";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { customerError } from "@/lib/customers-route";
import { createCalendarChangeRequest } from "@/lib/customers-store";

async function postHandler(request, { params }) {
  const actor = await calendarActor();
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { id } = await params;
    const access = await getCalendarChangeAccess(actor, id);
    if (!access) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (access.canDecide) return NextResponse.json({ error: "Decision-makers can edit this event directly." }, { status: 400 });
    const payload = await request.json();
    return NextResponse.json({ ok: true, changeRequest: await createCalendarChangeRequest(id, actor.id, payload) }, { status: 201 });
  } catch (error) {
    return customerError(error);
  }
}

export const POST = withPageAcl("/api/dashboard/calendar/[id]/change-requests", "POST", postHandler);
