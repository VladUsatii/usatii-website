import "server-only";
import { fetchVoipMsBalance, fetchVoipMsCdr, parseVoipMsRecordList } from "@/lib/communications/voipms";
import { getLatestProviderBalance, saveProviderBalanceSnapshot } from "@/lib/communications/store";
import { listActiveStaffUsers } from "@/lib/staff-users";
import { sendEmailViaResend } from "@/lib/resend-email";

function records(payload) {
  return parseVoipMsRecordList(payload);
}
function numberLike(value) {
  const parsed = Number(String(value ?? "").replace(/[^\d.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}
function cost(row) { return Math.max(0, numberLike(row?.cost ?? row?.total ?? row?.charge ?? row?.amount ?? row?.price ?? row?.billed_amount)); }
function occurredAt(row) {
  const value = row?.date ?? row?.datetime ?? row?.timestamp ?? row?.created_at ?? row?.callstart ?? row?.start_time ?? row?.start;
  const parsed = new Date(value || 0);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export async function refreshVoipMsFinance({ notify = true } = {}) {
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const [balanceResult, cdrPayload] = await Promise.all([fetchVoipMsBalance(), fetchVoipMsCdr({ fromDate: monthStart, toDate: now })]);
  const calls = records(cdrPayload);
  const spendPeriod = calls.reduce((sum, row) => sum + cost(row), 0);
  const spendToday = calls.filter((row) => { const date = occurredAt(row); return date && date >= dayStart; }).reduce((sum, row) => sum + cost(row), 0);
  const latest = await getLatestProviderBalance("voipms");
  let lowBalanceNotifiedAt = latest?.lowBalanceNotifiedAt || null;
  const shouldNotify = notify && balanceResult.balance < 1 && (!lowBalanceNotifiedAt || Date.now() - new Date(lowBalanceNotifiedAt).getTime() >= 24 * 60 * 60 * 1000);
  if (shouldNotify) {
    const configured = String(process.env.COMMUNICATIONS_LOW_BALANCE_EMAIL || "").trim();
    const costel = (await listActiveStaffUsers()).find((user) => /costel/i.test(`${user.name || ""} ${user.email || ""}`));
    const recipient = configured || costel?.email || "";
    if (recipient) {
      await sendEmailViaResend({ to: recipient, subject: `VoIP.ms balance is $${balanceResult.balance.toFixed(2)}`, text: `The USATII VoIP.ms balance is below $1. Current balance: $${balanceResult.balance.toFixed(2)}. Please add funds to prevent an interruption.`, html: `<p>The USATII VoIP.ms balance is below $1.</p><p><strong>Current balance: $${balanceResult.balance.toFixed(2)}</strong></p><p>Please add funds to prevent an interruption.</p>` });
      lowBalanceNotifiedAt = new Date().toISOString();
    }
  }
  return saveProviderBalanceSnapshot({ provider: "voipms", balance: balanceResult.balance, currency: balanceResult.currency, spendToday, spendPeriod, periodStart: monthStart, usage: { callCount: calls.length, projectedMonthlySpend: now.getUTCDate() > 0 ? spendPeriod / now.getUTCDate() * new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate() : spendPeriod }, lowBalanceNotifiedAt });
}
