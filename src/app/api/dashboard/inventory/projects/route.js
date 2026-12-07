import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getInventoryRouteContext } from "@/lib/inventory-route";
import { createInventoryProject } from "@/lib/inventory-store";

const createProjectSchema = z.object({
  poNumber: z.string().trim().min(1).max(120),
  homeownerLastName: z.string().trim().min(1).max(120),
  projectType: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(3000).nullable().optional(),
});

async function postHandler(request) {
  const { session, permissions } = await getInventoryRouteContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!permissions.canManage) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = createProjectSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid input." }, { status: 400 });
  }

  try {
    const detail = await createInventoryProject({
      actorUserId: session.user.id,
      ...parsed.data,
    });

    return NextResponse.json({
      ok: true,
      detail,
    });
  } catch (error) {
    if (String(error?.code || "") === "INVENTORY_INVALID_PAYLOAD") {
      return NextResponse.json({ error: String(error?.message || "Invalid inventory project.") }, { status: 400 });
    }
    return NextResponse.json({ error: "Unable to create inventory project." }, { status: 500 });
  }
}

const aclOriginalPOST = withApiMetrics("dashboard_inventory_projects_post", postHandler);

export const POST = withPageAcl("/api/dashboard/inventory/projects", "POST", aclOriginalPOST);
