import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { upsertQboAccountCategoryMapping, upsertQboJobLink } from "@/lib/qbo/store";

const mappingSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("job"),
    localJobId: z.string().trim().min(1).max(160),
    qboCustomerId: z.string().trim().max(160).nullable().optional(),
    qboProjectRefId: z.string().trim().max(160).nullable().optional(),
    qboClassId: z.string().trim().max(160).nullable().optional(),
    qboDepartmentId: z.string().trim().max(160).nullable().optional(),
    mappingConfidence: z.number().min(0).max(100).nullable().optional(),
  }),
  z.object({
    kind: z.literal("account"),
    qboAccountId: z.string().trim().min(1).max(160),
    localCategory: z.string().trim().max(160).nullable().optional(),
    jobCostRelevant: z.boolean().optional(),
    requiresReceipt: z.boolean().optional(),
    requiresJobAssignment: z.boolean().optional(),
    suspiciousIfUncategorized: z.boolean().optional(),
  }),
]);

async function postHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canEditMappings) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const payload = await request.json().catch(() => null);
  const parsed = mappingSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid mapping payload." }, { status: 400 });
  }

  if (parsed.data.kind === "job") {
    const mapping = await upsertQboJobLink({
      ...parsed.data,
      mappedByUserId: session.user.id,
    });
    return NextResponse.json({ ok: true, mapping }, { status: 201 });
  }

  const mapping = await upsertQboAccountCategoryMapping({
    ...parsed.data,
    updatedByUserId: session.user.id,
  });
  return NextResponse.json({ ok: true, mapping }, { status: 201 });
}

const aclOriginalPOST = withApiMetrics("dashboard_accounting_mappings_post", postHandler);

export const POST = withPageAcl("/api/dashboard/accounting/mappings", "POST", aclOriginalPOST);
