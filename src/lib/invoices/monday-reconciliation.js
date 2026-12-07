import { z } from "zod";
import { DEFAULT_INVOICE_TEMPLATE } from "./model";

const cents = z.number().int().safe();
const required = z.string().trim().min(1);
export const signedScopeSchema = z.object({
  customer: required,
  billingAddress: z.string().trim(),
  billingEmail: z.string().email().optional(),
  blockers: z.array(required),
  documents: z.array(
    z.object({
      assetId: required,
      role: z.enum(["agreement", "addendum", "supporting"]),
      executed: z.boolean(),
      netCents: cents,
      lines: z.array(
        z.object({
          name: required,
          detail: required,
          page: z.number().int().positive(),
          quantity: z.number().positive().nullable().optional(),
          unitRateCents: cents.nullable().optional(),
          amountCents: cents,
        }),
      ),
    }),
  ),
  installments: z.object({
    deposit: cents.nonnegative(),
    material: cents.nonnegative(),
    progress: cents.nonnegative(),
    progress2: cents.nonnegative(),
    final: cents.nonnegative(),
  }),
});
const stages = [
  ["deposit", "Collect Deposit", "Deposit Amount", "Deposit", "Deposit Date"],
  [
    "material",
    "Collect Material Payment",
    "MP Amount",
    "Material Payment",
    "MP Date",
  ],
  ["progress", "Collect Progress Payment", "PP 1 Amount", "PP 1", "PP 1 Date"],
  [
    "progress2",
    "Collect Progress Payment 2",
    "PP 2 Amount",
    "PP2",
    "PP 2 Date",
  ],
  [
    "final",
    "Collect Final Payment",
    "Final Payment Amount",
    "Final Payment",
    "FP Date",
  ],
];
const fail = (message) => {
  throw Object.assign(new Error(message), { status: 409 });
};
function boardCents(value, label) {
  if (value == null || value === "" || value === "null") return null;
  const raw = String(value).replace(/[$,]/g, "").trim();
  if (!/^-?\d+(\.\d{1,2}0*)?$/.test(raw))
    fail("Review Monday amount: " + label);
  const result = Math.round(Number(raw) * 100);
  if (!Number.isSafeInteger(result)) fail("Invalid Monday amount: " + label);
  return result;
}
export function reconcileMondayInvoice(
  { fields, files, sourceDocuments, project },
  extraction,
  date,
) {
  const scope = signedScopeSchema.parse(extraction);
  if (!scope.billingAddress && !scope.billingEmail)
    fail("Verify the billing contact.");
  if (scope.blockers.length) fail(scope.blockers.join(" · "));
  const settled = fields["Payment Status"] === "Paid in Full";
  const stage = settled
    ? ["settled", "Paid in Full"]
    : stages.find(([, status]) => status === fields["Payment Status"]);
  const stageIndex = settled ? stages.length : stages.indexOf(stage);
  if (!stage)
    fail(
      "No collectible installment for payment status " +
        (fields["Payment Status"] || "blank") +
        ".",
    );
  if (
    !fields["Job Status"] ||
    /cancel|issue|legal|recission|rescission|refund|incomplete paperwork/i.test(
      fields["Job Status"],
    )
  )
    fail("Review Job Status before billing: " + fields["Job Status"]);
  const docs = scope.documents;
  if (
    docs.length !== sourceDocuments.length ||
    new Set(docs.map((d) => d.assetId)).size !== docs.length
  )
    fail("Every source file must be accounted for exactly once.");
  const lines = [];
  let total = 0;
  for (const source of sourceDocuments) {
    const doc = docs.find((d) => d.assetId === source.id);
    if (!doc) fail("Missing document review: " + source.column);
    if (
      doc.role === "supporting" &&
      source.column === "Permit Invoice/Addendum" &&
      !doc.netCents &&
      !doc.lines.length
    )
      continue;
    if (
      !doc.executed ||
      !doc.lines.length ||
      doc.role !== (source.column === "Contract" ? "agreement" : "addendum")
    )
      fail("Verify signed terms in " + source.column);
    if (doc.lines.reduce((sum, l) => sum + l.amountCents, 0) !== doc.netCents)
      fail("Signed line amounts do not reconcile in " + source.column);
    total += doc.netCents;
    for (const line of doc.lines) {
      const quantity = line.quantity ?? 1;
      const rate =
        line.unitRateCents ?? (quantity === 1 ? line.amountCents : null);
      if (rate === null || Math.round(quantity * rate) !== line.amountCents)
        fail(
          "Check quantity and unit price on page " +
            line.page +
            " of " +
            source.column,
        );
      lines.push({
        itemName:
          doc.role === "agreement"
            ? fields.Service || fail("Verify the Monday Service column.")
            : line.name,
        description: line.detail,
        quantity,
        rate: rate / 100,
      });
    }
  }
  for (const [column, amountColumn] of [
    ["Contract", "Original Contract Price"],
    ...Array.from({ length: 4 }, (_, i) => [
      "CO #" + (i + 1),
      "CO #" + (i + 1) + " Amount",
    ]),
  ]) {
    const ids = sourceDocuments
      .filter((s) => s.column === column)
      .map((s) => s.id);
    if (column === "Contract" && !ids.length) fail("Missing agreement.");
    const amount = docs
      .filter((d) => ids.includes(d.assetId))
      .reduce((sum, d) => sum + d.netCents, 0);
    if ((boardCents(fields[amountColumn], amountColumn) ?? 0) !== amount)
      fail(amountColumn + " disagrees with signed documents.");
  }
  if (
    total <= 0 ||
    boardCents(fields["Final Contract Price"], "Final Contract Price") !==
      total ||
    Object.values(scope.installments).reduce((a, b) => a + b, 0) !== total
  )
    fail("Reconcile the signed payment schedule and Final Contract Price.");
  const schedule = [];
  let paid = 0,
    currentStagePaid = 0;
  for (const [
    index,
    [key, , amountLabel, fileLabel, dateLabel],
  ] of stages.entries()) {
    const amount = boardCents(fields[amountLabel], amountLabel);
    const hasDate = Boolean(fields[dateLabel]),
      hasReceipt = Boolean(files[fileLabel]?.length);
    if (hasDate !== hasReceipt)
      fail("Verify receipt and date for " + fileLabel + ".");
    if (hasDate) {
      if (
        amount === null ||
        amount <= 0 ||
        amount > scope.installments[key] ||
        index > stageIndex ||
        (index < stageIndex && amount !== scope.installments[key])
      )
        fail("Reconcile recorded payment: " + fileLabel);
      paid += amount;
      if (index === stageIndex) currentStagePaid = amount;
    } else if (index < stageIndex && scope.installments[key] > 0)
      fail("Missing earlier payment: " + fileLabel);
    if (
      !hasDate &&
      key === stage[0] &&
      amount !== null &&
      amount !== 0 &&
      amount !== scope.installments[key]
    )
      fail(amountLabel + " differs from the signed installment.");
    const scheduled = scope.installments[key];
    if (index > stageIndex && amount !== null && amount !== scheduled)
      fail(amountLabel + " differs from the signed future installment.");
    const received = hasDate ? amount : 0;
    schedule.push({
      key,
      label: {
        deposit: "Deposit",
        material: "Material payment",
        progress: "Progress payment 1",
        progress2: "Progress payment 2",
        final: "Final payment",
      }[key],
      scheduled: scheduled / 100,
      received: received / 100,
      date: fields[dateLabel] || "",
      status: !scheduled
        ? "Not scheduled"
        : received === scheduled
          ? "Received"
          : key === stage[0]
            ? "Due now"
            : "Upcoming",
      remaining: (scheduled - received) / 100,
    });
  }
  for (const [label, expected] of [
    ["Paid", paid],
    ["Owed", total - paid],
  ]) {
    const value = boardCents(fields[label], label);
    if (value !== null && value !== expected)
      fail("Reconcile Monday " + label + " with documented payments.");
  }
  const due = settled ? 0 : scope.installments[stage[0]] - currentStagePaid,
    future = total - paid - due;
  if ((settled ? paid !== total : due <= 0) || future < 0)
    fail("No positive collectible installment.");
  return {
    stage: stage[0],
    definition: {
      template: { ...DEFAULT_INVOICE_TEMPLATE, termDays: 0 },
      projectName: project,
      billToName: scope.customer,
      billingAddress: scope.billingAddress || scope.billingEmail,
      invoiceDate: date,
      dueDate: "",
      lines,
      memo: "",
    },
    options: {
      payment: paid / 100,
      total: total / 100,
      balance: (total - paid) / 100,
      installmentDue: due / 100,
      schedule,
      future: future / 100,
      termName: "Stage payment",
      settled,
      draftLabel: false,
    },
  };
}
