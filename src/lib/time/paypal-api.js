import "server-only";

export const paypalEmployeeEmail = String(process.env.TIMECARD_PAYPAL_EMPLOYEE_EMAIL || "").trim().toLowerCase();
export const paypalBillingEmail = () => process.env.TIMECARD_PAYPAL_BILL_TO?.trim();
export const paypalEnabled = () => Boolean(
  process.env.VERCEL_ENV === "production" && process.env.TIMECARD_PAYPAL_ENABLED === "1" &&
  process.env.TIMECARD_PAYPAL_CLIENT_ID && process.env.TIMECARD_PAYPAL_CLIENT_SECRET &&
  process.env.TIMECARD_PAYPAL_WEBHOOK_ID && paypalBillingEmail()
);

const base = "https://api-m.paypal.com";
async function request(path, options) {
  const result = await fetch(base + path, { ...options, cache: "no-store", signal: AbortSignal.timeout(10000) });
  if (!result.ok) throw new Error(`PayPal request failed (${result.status}).`);
  const body = await result.text();
  return body ? JSON.parse(body) : null;
}

export async function paypalClient() {
  const credentials = Buffer.from(`${process.env.TIMECARD_PAYPAL_CLIENT_ID}:${process.env.TIMECARD_PAYPAL_CLIENT_SECRET}`).toString("base64");
  const { access_token: token } = await request("/v1/oauth2/token", {
    method: "POST", headers: { Authorization: `Basic ${credentials}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  });
  return (path, body, requestId) => request(path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation",
      ...(requestId ? { "PayPal-Request-Id": requestId } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export function paypalCheckoutUrl(raw) {
  try {
    const url = new URL(raw);
    return url.origin === "https://www.paypal.com" && /^\/invoice\/p\/?$/.test(url.pathname) ? url.href : null;
  } catch {
    return null;
  }
}
