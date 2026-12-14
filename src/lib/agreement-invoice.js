import { paymentScheduleAmounts, scheduleError } from "./payment-schedule.js";
import { isIncludedEstimateLine } from "./estimator-calculations.js";

const cents = value => Math.round(Number(value) * 100);
const money = value => ({currency_code:"USD", value:(value / 100).toFixed(2)});
const clean = value => String(value || "").trim().replace(/\s+/g," ");
const check = (condition, message) => {
  if (!condition) throw Object.assign(new Error(message), {code:"BILLING_REVIEW"});
};

export function agreementInvoice(entry, email) {
  const {agreementSubmission: signed, estimateSnapshot: estimate} = entry.metadata;
  check(entry.kind === "agreement" && signed?.status === "submitted" && signed.repSigned && signed.operatorSigned &&
    signed.sha256 && estimate?.metadata?.estimate, "Completed agreement and estimate required.");
  check(/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email), "Add the Operator email to the customer record, then retry.");
  const data = estimate.metadata;
  const total = cents(data.total), tax = cents(data.tax || 0);
  const lines = (data.lineItems || []).filter(isIncludedEstimateLine);
  const prices = lines.map(row => Number(row.quantity) * Number(row.unitPrice));
  const subtotal = prices.reduce((a,b)=>a+b,0);
  check(total > 0 && tax >= 0 && total >= tax && subtotal > 0 && prices.every(n=>n>=0) &&
    Math.abs(cents(subtotal + Number(data.markup || 0) - Number(data.discount || 0) + Number(data.tax || 0)) - total) <= 1,
    "Review the signed estimate totals before invoicing.");
  const schedule = data.paymentSchedule;
  check(!scheduleError(data.total,schedule), "Review the signed payment schedule.");
  const payments = schedule ? paymentScheduleAmounts(data.total,schedule) : [{label:"Single payment",calculatedAmount:data.total}];
  const terms = payments.map(row => clean(row.label) + " — $" + money(cents(row.calculatedAmount)).value).join("\n");
  check(terms.length <= 1000, "The schedule exceeds PayPal’s terms limit.");

  // Allocate order-wide price adjustments across included lines without revealing internal costs.
  let running = 0, allocated = 0;
  const items = lines.map((row,i) => {
    running += prices[i];
    const cumulative = Math.round((total - tax) * running / subtotal);
    const amount = cumulative - allocated;
    allocated = cumulative;
    const qty = Number(row.quantity);
    const exact = qty > 0 && Number.isInteger(qty) && amount % qty === 0;
    const description = [!exact && [qty,row.unit || "units"].join(" "),row.details,
      ...(Array.isArray(row.configuration) ? row.configuration.map(option=>[option.group,option.value].join(": ")) : [])
    ].filter(Boolean).join(" · ");
    return {
      name: clean([row.category,row.subcategory,row.description || row.name].filter(Boolean).join(" ")).slice(0,200) || "Estimate item",
      ...(description ? {description:clean(description).slice(0,1000)} : {}),
      quantity:exact ? String(qty) : "1", unit_amount:money(exact ? amount / qty : amount)
    };
  });
  if (tax) items.push({name:"Sales tax",quantity:"1",unit_amount:money(tax)});
  check(items.length <= 100,"This agreement exceeds PayPal’s invoice item limit.");
  const number = "USATII-" + entry.id;
  const note = [clean(estimate.title).slice(0,160), "Payment schedule per signed agreement", terms,
    Number(data.discount)>0 && "Prices include a $" + money(cents(data.discount)).value + " discount."].filter(Boolean).join("\n");
  return {
    detail:{invoice_number:number, currency_code:"USD", reference:"Agreement " + entry.id,
      payment_term:{term_type:"NO_DUE_DATE"}, note},
    primary_recipients:[{billing_info:{email_address:email}}],
    items, configuration:{allow_tip:false,partial_payment:{allow_partial_payment:true}}
  };
}

export async function sendAgreementInvoice(entry, email, paypal, remember) {
  const body = agreementInvoice(entry,email);
  const number = body.detail.invoice_number;
  let id = entry.metadata.paypalInvoice?.id;
  if (!id) {
    const found = await paypal("search-invoices",{invoice_number:number});
    const matches = (found.items || []).filter(invoice=>invoice.detail?.invoice_number === number);
    check(matches.length <= 1,"Multiple invoices match. Review PayPal before retrying.");
    const created = matches[0] || await paypal("invoices",body,number);
    id = created.id || created.href?.match(/\/(INV2-[A-Z0-9-]+)$/)?.[1];
    check(/^INV2-[A-Z0-9-]+$/.test(id || ""),"PayPal did not return an invoice ID.");
    await remember(id);
  }
  check(/^INV2-[A-Z0-9-]+$/.test(id),"Invalid PayPal invoice ID.");
  const path = "invoices/" + id;
  const invoice = await paypal(path);
  const recipients = invoice.primary_recipients || [];
  check(invoice.detail?.invoice_number === number && invoice.amount?.currency_code === "USD" &&
    cents(invoice.amount.value) === cents(entry.metadata.estimateSnapshot.metadata.total) &&
    recipients.length === 1 && recipients[0].billing_info?.email_address?.toLowerCase() === email.toLowerCase() &&
    invoice.configuration?.partial_payment?.allow_partial_payment && invoice.detail?.note === body.detail.note,
    "The PayPal invoice differs from the signed agreement. Review it in PayPal.");
  if (invoice.status === "DRAFT") {
    await paypal(path + "/send",{send_to_recipient:true,send_to_invoicer:false},number+"-send");
  } else {
    check(["SENT","PARTIALLY_PAID","PAID","PAYMENT_PENDING","MARKED_AS_PAID"].includes(invoice.status),
      "Check this invoice’s status in PayPal before retrying.");
  }
  return id;
}
