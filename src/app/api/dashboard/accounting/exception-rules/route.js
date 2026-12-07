import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { listQboExceptionRules, upsertQboExceptionRule } from "@/lib/qbo/store";

const ruleSchema = z.object({
  id: z.string().trim().max(40).optional(),
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(1000).optional(),
  entityTypes: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
  condition: z.record(z.string(), z.unknown()).default({}),
  severity: z.enum(["critical", "high", "medium", "low"]).default("medium"),
  action: z.enum(["review", "require_receipt", "assign_job", "approval_required", "send_to_accountant"]).default("review"),
  enabled: z.boolean().default(true),
});

async function getHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canReviewApprovals) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const limit = Math.max(1, Math.min(200, Number(request.nextUrl.searchParams.get("limit")) || 50));
  const includeDisabled = request.nextUrl.searchParams.get("includeDisabled") !== "0";
  const rules = await listQboExceptionRules({ limit, includeDisabled });
  return NextResponse.json({ ok: true, rules });
}

async function postHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canEditMappings) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const payload = await request.json().catch(() => null);
  const parsed = ruleSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid exception rule payload." }, { status: 400 });
  }

  try {
    const rule = await upsertQboExceptionRule({
      ...parsed.data,
      createdByUserId: session.user.id,
    });
    return NextResponse.json({ ok: true, rule }, { status: parsed.data.id ? 200 : 201 });
  } catch (error) {
    if (error?.code === "QBO_EXCEPTION_RULE_NOT_FOUND") {
      return NextResponse.json({ error: "QuickBooks exception rule not found." }, { status: 404 });
    }
    return NextResponse.json({ error: "Unable to save QuickBooks exception rule." }, { status: 500 });
  }
}

const aclOriginalGET = withApiMetrics("dashboard_accounting_exception_rules_get", getHandler);
const aclOriginalPOST = withApiMetrics("dashboard_accounting_exception_rules_post", postHandler);

export const GET = withPageAcl("/api/dashboard/accounting/exception-rules", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/accounting/exception-rules", "POST", aclOriginalPOST);
