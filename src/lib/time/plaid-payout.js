import "server-only";

export function plaidEnvironment() {
  const environment = process.env.PLAID_ENV;
  if (!process.env.PLAID_CLIENT_ID || !process.env.PLAID_SECRET) return null;
  if (environment === "sandbox") return environment;
  if (environment === "production" && process.env.VERCEL_ENV === "production") return environment;
  return null;
}

export function payoutBank(staffId) {
  const bank = JSON.parse(process.env.PLAID_PAYOUT_BANKS || "{}")[staffId];
  return bank?.accessToken && bank?.accountId && bank?.legalName && /^\d{4}$/.test(bank.last4) ? bank : null;
}

export async function plaid(environment, path, body) {
  const response = await fetch(`https://${environment}.plaid.com/${path}`, {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(8000),
    headers: {
      "Content-Type": "application/json",
      "PLAID-CLIENT-ID": process.env.PLAID_CLIENT_ID,
      "PLAID-SECRET": process.env.PLAID_SECRET,
      "Plaid-Version": "2020-09-14",
    },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error("Plaid request failed."), { plaidCode: data.error_code });
  return data;
}
