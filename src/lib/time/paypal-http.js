import "server-only";
import { mobileData, mobileError } from "@/lib/mobile/response";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { listActiveStaffUsers } from "@/lib/staff-users";
import { canPayOut } from "@/lib/time/payout-access";
import { paypalEmployeeEmail, paypalEnabled } from "@/lib/time/paypal-api";
import { playgroundContext } from "@/lib/playground/context";
import { paypalPeriod } from "./paypal-periods";
import { cancelUnpaidPaypalInvoice, externalPaypalCoverage, createCustomPaypalInvoice, listTimecardPaypalInvoices } from "@/lib/time/paypal-invoices";

function canManageInvoices(acl) {
  return !acl.user.localOwnerBypass && !playgroundContext() &&
    (canPayOut(acl) || (acl.user.role === "admin" && acl.pages.time?.write));
}

export async function postTimecardPaypal(request) {
  if (!canManageInvoices(currentDashboardAcl())) return Response.json({ error: "Access denied." }, { status: 403 });
  if (!paypalEnabled()) return Response.json({ error: "PayPal is unavailable." }, { status: 503 });
  if (!request.headers.get("content-type")?.startsWith("application/json")) return Response.json({ error: "Send JSON." }, { status: 415 });
  const body = await request.json().catch(() => null);
  let period;
  try { period = paypalPeriod(body?.startDay, body?.endDay); }
  catch (error) { return Response.json({ error: error.message }, { status: 400 }); }
  const staff = (await listActiveStaffUsers()).find(user => String(user.id) === body.staffUserId &&
    String(user.email).trim().toLowerCase() === paypalEmployeeEmail);
  if (!staff) return Response.json({ error: "PayPal timecard account unavailable." }, { status: 404 });
  const cancel = typeof body.cancelInvoice === "string";
  const result = cancel ? await cancelUnpaidPaypalInvoice(body.cancelInvoice, period) : await createCustomPaypalInvoice(staff.id, period);
  const error = result.skipped ? "Invoice sync is running. Try again shortly." : result.error;
  return error ? Response.json({ error }, { status: result.status || 409 }) : Response.json(result, { status: cancel ? 200 : 201 });
}

export async function getTimecardPaypal(request, { mobile = false } = {}) {
  const acl = currentDashboardAcl();
  const id = new URL(request.url).searchParams.get("staffUserId");
  const own = !mobile && (!id || id === String(acl.user.id));
  const canPay = canManageInvoices(acl);
  if (!own && !canPay) {
    return mobile ? mobileError(request, "FORBIDDEN", "Access denied.", { status: 403 })
      : Response.json({ error: "Access denied." }, { status: 403 });
  }
  const respond = data => mobile ? mobileData(request, data) : Response.json(data);
  const person = own ? acl.user : (await listActiveStaffUsers()).find(user => mobile
    ? String(user.email || "").trim().toLowerCase() === paypalEmployeeEmail
    : String(user.id) === id);
  if (String(person?.email || "").toLowerCase() !== paypalEmployeeEmail) return respond({ eligible: false });
  const connected = paypalEnabled();
  const invoices = connected ? await listTimecardPaypalInvoices() : [];
  return respond({
    eligible: true, connected, canPay, employeeName: person.name,
    ...(canPay && connected && !mobile ? { externalCoverage: await externalPaypalCoverage(person.id) } : {}),
    invoices: invoices.map(invoice => ({ ...invoice, checkoutUrl: canPay ? invoice.checkoutUrl : null })),
  });
}
