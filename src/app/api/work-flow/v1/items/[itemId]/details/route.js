import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant, getWorkFlowItemHistory } from "@/lib/workflow-platform/store";
import { listWorkFlowThreads } from "@/lib/workflow-platform/collaboration-store";
import { listWorkFlowAssetsForTarget } from "@/lib/workflow-platform/asset-store";
import { getWorkFlowSubscription } from "@/lib/workflow-platform/subscription-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";

async function getHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const { itemId } = await params;
    const boardId = request.nextUrl.searchParams.get("boardId");
    if (!boardId) throw Object.assign(new Error("boardId is required."), { code: "VALIDATION_FAILED", status: 400 });

    // History verifies item ownership of the requested board. All reads run
    // concurrently, but nothing is returned until that board scope is checked.
    const [history, threads, assets, subscription] = await Promise.allSettled([
      getWorkFlowItemHistory({ organizationId: context.organizationId, principalId: context.principalId, boardId, itemId, limit: 100 }),
      listWorkFlowThreads({ context, targetKind: "item", targetId: itemId }),
      listWorkFlowAssetsForTarget({ context, targetKind: "item", targetId: itemId }),
      getWorkFlowSubscription({ context, targetKind: "item", targetId: itemId }),
    ]);
    if (history.status === "rejected") throw history.reason;
    if (!history.value) throw Object.assign(new Error("Item not found."), { code: "NOT_FOUND", status: 404 });
    if (threads.status === "rejected") throw threads.reason;
    return workFlowSuccess({
      ...threads.value,
      history: history.value.events || [],
      participants: history.value.participants || [],
      assets: assets.status === "fulfilled" ? assets.value.assets || [] : [],
      subscription: subscription.status === "fulfilled" ? subscription.value.subscription?.level || "none" : "none",
      auxiliaryErrors: [assets.status === "rejected" ? "assets" : null, subscription.status === "rejected" ? "subscription" : null].filter(Boolean),
    }, { correlationId });
  } catch (error) { return workFlowError(error, correlationId); }
}

export const GET = withPageAcl("/api/work-flow/v1/items/:itemId/details", "GET", getHandler);
