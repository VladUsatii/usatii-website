import "server-only";
import { playgroundContext } from "@/lib/playground/context";

const operators = new Set((process.env.USATII_PAYOUT_OPERATOR_EMAILS || '').split(',').map(email => email.trim().toLowerCase()).filter(Boolean));

export function canPayOut(acl) {
  return acl?.user?.status === "active" && acl.pages?.time?.write === true &&
    !acl.user.localOwnerBypass && !playgroundContext() &&
    operators.has(String(acl.user.email || "").trim().toLowerCase());
}
