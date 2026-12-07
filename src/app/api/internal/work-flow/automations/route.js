import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runWorkFlowAutomationWorker } from "@/lib/workflow-platform/automation-worker";

export const runtime = "nodejs";
export const maxDuration = 300;

function authorized(request) {
  const provided = String(request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const expected = String(process.env.CRON_SECRET || "");
  if (!provided || !expected) return false;
  const left = Buffer.from(provided); const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function GET(request) {
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try { return NextResponse.json({ ok: true, summary: await runWorkFlowAutomationWorker({ limit: 50 }) }); }
  catch (error) { return NextResponse.json({ ok: false, error: String(error?.message || error) }, { status: 500 }); }
}
