import "server-only";
import { getQboTransactionPeriodRisk } from "@/lib/qbo/store";

const restricted = new Set(["update", "delete", "void"]);

export async function qboApprovalPeriodRisk(action) {
  return restricted.has(action.actionType) ? getQboTransactionPeriodRisk({
    realmId: action.realmId || "", entityType: action.entityType, qboId: action.qboId,
  }) : null;
}

export function qboApprovalPeriodError(action, risk) {
  if (!restricted.has(action.actionType) || (!risk?.closedPeriod && !risk?.oldUnresolved)) return "";
  if (action.riskLevel !== "high") return "Closed-period or old-period QuickBooks changes must be approved as high risk before execution.";
  if (!action.requestPayload?.periodRiskAcknowledged) return "Closed-period or old-period QuickBooks changes require explicit reviewer acknowledgement before execution.";
  return "";
}
