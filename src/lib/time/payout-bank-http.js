import { randomUUID } from "node:crypto";
import { z } from "zod";
import "server-only";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { playgroundContext } from "@/lib/playground/context";
import { plaid, plaidEnvironment, payoutBank } from "@/lib/time/plaid-payout";
import { bankDatabase, bankEncryptionReady, linkedPayoutBank, openBankValue, sealBankValue } from "@/lib/time/payout-bank-store";

const operations = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("start"), legalName: z.string().trim().min(2).max(120), consent: z.literal(true) }).strict(),
  z.object({ operation: z.literal("finish") }).strict(),
]);
const error = (message, status) => Response.json({ error: message }, { status });
const bankInfo = bank => bank ? { last4: bank.last4 } : null;

export async function handlePayoutBank(request, { write = false, mobile = false } = {}) {
  const acl = currentDashboardAcl(), user = acl?.user;
  if (user?.status !== "active" || user.localOwnerBypass || playgroundContext()) return error("Bank setup is available from your company account.", 403);
  const environment = plaidEnvironment();
  try {
    const redirect = mobile ? process.env.PLAID_IOS_REDIRECT_URI : null;
    const available = Boolean(environment && bankEncryptionReady() && (!mobile || redirect));
    const bank = environment ? payoutBank(user.id) || await linkedPayoutBank(environment, user.id) : null;
    if (!write) return Response.json({ available: available && acl.pages.time.write, bank: bankInfo(bank), sandbox: environment === "sandbox" });
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) return error("Use a JSON request.", 415);
    if (bank) return error("A bank is already linked. Contact payroll to change it.", 409);
    if (!available) return error("Online bank setup isn’t available yet. Contact payroll for help.", 503);

    const body = operations.parse(await request.json());
    const sql = await bankDatabase();
    const scope = `${environment}:${user.id}`;
    if (body.operation === "start") {
      const base = environment === "production" ? (process.env.BASE_URL || "https://www.usatii.com") : request.url;
      const completion = new URL("/dashboard?tab=time&bankLink=return", base);
      const link = await plaid(environment, "link/token/create", {
        client_name: "USATII", user: { client_user_id: `employee-${user.id}` }, language: "en",
        country_codes: ["US"], products: ["transfer"],
        ...(process.env.PLAID_LINK_CUSTOMIZATION ? { link_customization_name: process.env.PLAID_LINK_CUSTOMIZATION } : {}),
        ...(mobile ? { redirect_uri: redirect } : {}),
        hosted_link: {
          completion_redirect_uri: mobile ? "usatii://bank-link-complete" : completion.href,
          ...(mobile ? { is_mobile_app: true } : {}),
          url_lifetime_seconds: 1800,
        },
      });
      const destination = new URL(link.hosted_link_url);
      if (destination.origin !== "https://secure.plaid.com") throw new Error("Unexpected Link URL.");
      const pending = sealBankValue({ token: link.link_token, legalName: body.legalName, consentedAt: new Date().toISOString() }, `link:${scope}`);
      const [saved] = await sql`INSERT INTO employee_payout_banks (environment,staff_user_id,pending_session,pending_until)
        VALUES(${environment},${user.id},${pending},NOW()+interval '45 minutes')
        ON CONFLICT(environment,staff_user_id) DO UPDATE SET pending_session=EXCLUDED.pending_session,pending_until=EXCLUDED.pending_until,finish_claim=NULL,updated_at=NOW()
        WHERE employee_payout_banks.linked_bank IS NULL AND (employee_payout_banks.finish_claim IS NULL OR employee_payout_banks.updated_at < NOW()-interval '2 minutes') RETURNING staff_user_id`;
      if (!saved) return error("Bank setup is already being saved. Refresh and check your bank status.", 409);
      return Response.json({ url: destination.href });
    }

    const [row] = await sql`SELECT pending_session FROM employee_payout_banks
      WHERE environment=${environment} AND staff_user_id=${user.id} AND pending_until > NOW() AND finish_claim IS NULL`;
    if (!row?.pending_session) return error("No open bank setup was found. Select Link my bank to start again.", 409);
    const pending = openBankValue(row.pending_session, `link:${scope}`);
    const details = await plaid(environment, "link/token/get", { link_token: pending.token });
    const results = (details.link_sessions || []).filter(session => session.finished_at).flatMap(session => session.results?.item_add_results || (session.on_success ? [{ public_token: session.on_success.public_token, accounts: session.on_success.metadata?.accounts }] : []));
    if (!results.length) return error("Plaid hasn’t confirmed a bank yet. If you finished, wait a moment and select Check connection.", 409);
    if (results.length !== 1 || results[0].accounts?.length !== 1 || !results[0].public_token) return error("Start again and choose just one checking or savings account.", 422);
    const account = results[0].accounts[0];
    if (account.type !== "depository" || !["checking", "savings"].includes(account.subtype) || !/^\d{2,4}$/.test(account.mask)) {
      return error("Start again and choose a checking or savings account.", 422);
    }

    const claim = randomUUID();
    const [claimed] = await sql`UPDATE employee_payout_banks SET finish_claim=${claim},updated_at=NOW()
      WHERE environment=${environment} AND staff_user_id=${user.id} AND linked_bank IS NULL
      AND pending_session=${row.pending_session} AND finish_claim IS NULL RETURNING staff_user_id`;
    if (!claimed) return error("Bank setup changed. Refresh and check your connection.", 409);
    let accessToken;
    try {
      const exchange = await plaid(environment, "item/public_token/exchange", { public_token: results[0].public_token });
      accessToken = exchange.access_token;
      const accountData = await plaid(environment, "accounts/get", { access_token: accessToken, options: { account_ids: [account.id] } });
      const verified = accountData.accounts?.find(item => item.account_id === account.id && item.type === "depository" &&
        ["checking", "savings"].includes(item.subtype) && /^\d{2,4}$/.test(item.mask));
      if (!verified) throw new Error("Selected account did not match.");
      const linked = { accessToken, accountId: verified.account_id, legalName: pending.legalName, consentedAt: pending.consentedAt, last4: verified.mask };
      const encrypted = sealBankValue(linked, `bank:${scope}`);
      await sql`UPDATE employee_payout_banks SET linked_bank=${encrypted},pending_session=NULL,pending_until=NULL,finish_claim=NULL,updated_at=NOW()
        WHERE environment=${environment} AND staff_user_id=${user.id} AND finish_claim=${claim}`;
      return Response.json({ available: true, bank: bankInfo(linked), sandbox: environment === "sandbox" });
    } catch {
      // A save can succeed even if its response is lost. Only clean up if the claim still exists.
      const [cleared] = await sql`UPDATE employee_payout_banks SET pending_session=NULL,pending_until=NULL,finish_claim=NULL
        WHERE environment=${environment} AND staff_user_id=${user.id} AND finish_claim=${claim} AND linked_bank IS NULL RETURNING staff_user_id`;
      if (cleared && accessToken) await plaid(environment, "item/remove", { access_token: accessToken }).catch(() => {});
      return error("We couldn’t confirm the bank link. Refresh the page before trying again.", 502);
    }
  } catch (failure) {
    if (failure instanceof z.ZodError || failure instanceof SyntaxError) return error("Check your name and confirm that this is your bank account.", 400);
    return error("Bank setup is temporarily unavailable. Try again or contact payroll.", 503);
  }
}
