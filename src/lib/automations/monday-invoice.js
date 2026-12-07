import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import {
  readBillingPages,
  parseBillingAgreement,
  applyBillingAddendum,
} from "@/lib/invoices/agreement-reader";
import { queryMondayConnection } from "./monday-connection";
import { installsBoardId } from "./invoice-workflow";
import { reconcileMondayInvoice } from "@/lib/invoices/monday-reconciliation";
import { problem } from "./definition";

const documentColumn = /^(Contract|CO #\d+|Permit Invoice\/Addendum)$/;
const itemQuery =
  "query($id:ID!){items(ids:[$id]){id name board{id} column_values{id column{title} text ... on FormulaValue{display_value} ... on FileValue{files{__typename ... on FileAssetValue{asset_id}}}}}}";
export async function readInvoiceJob(acl, config) {
  if (!/^\d{1,20}$/.test(String(config.itemId)))
    throw problem("Enter the numeric Monday Installs item ID.");
  const { items } = await queryMondayConnection(acl, config, itemQuery, {
    id: String(config.itemId),
  });
  const job = items?.[0];
  if (String(job?.board.id) !== installsBoardId)
    throw problem("Choose an item on the Monday Installs board.");
  const fields = {},
    files = {},
    sourceDocuments = [];
  for (const value of job.column_values) {
    if (["color_mkz4r46h", "dropdown_mkz840f1"].includes(value.id)) {
      const service = (value.text || "").trim();
      if (service)
        fields.Service = [
          ...new Set(
            [
              ...(fields.Service || "").split(", "),
              ...service.split(/,\s*/),
            ].filter(Boolean),
          ),
        ].join(", ");
      continue;
    }
    const title = value.column.title;
    if (
      !documentColumn.test(title) &&
      !/^(Job Status|Payment Status|Original Contract Price|Final Contract Price|Paid|Owed|Deposit|Material Payment|PP 1|PP2|Final Payment|.* Amount|Deposit Date|MP Date|PP [12] Date|FP Date)$/.test(
        title,
      )
    )
      continue;
    if (Object.hasOwn(fields, title))
      throw problem("Resolve duplicate Monday column: " + title);
    fields[title] = value.display_value ?? value.text;
    if (!value.files) continue;
    files[title] = value.files;
    if (!documentColumn.test(title)) continue;
    for (const file of value.files) {
      if (!file.asset_id)
        throw problem(
          "Upload a readable copy of the document in " + title + ".",
        );
      sourceDocuments.push({ id: String(file.asset_id), column: title });
    }
  }
  if (
    !sourceDocuments.some((d) => d.column === "Contract") ||
    sourceDocuments.length > 20
  )
    throw problem(
      "Choose a job with an agreement and up to 20 billing documents.",
    );
  return { project: job.name, fields, files, sourceDocuments };
}

export async function extractInvoiceScope(acl, config, job) {
  const { assets } = await queryMondayConnection(
    acl,
    config,
    "query($ids:[ID!]!){assets(ids:$ids){id name public_url file_size}}",
    { ids: job.sourceDocuments.map((d) => d.id) },
  );
  const agreements = job.sourceDocuments.filter((d) => d.column === "Contract");
  if (agreements.length !== 1)
    throw problem("Review the job's agreement versions.", 409);
  const changes = job.sourceDocuments
    .filter((d) => d.column !== "Contract")
    .sort((a, b) =>
      a.column.localeCompare(b.column, undefined, { numeric: true }),
    );
  let scope;
  for (const doc of [...agreements, ...changes]) {
    try {
      const asset = assets.find((a) => String(a.id) === doc.id);
      if (
        !asset?.public_url ||
        !/\.pdf$/i.test(asset.name) ||
        !(Number(asset.file_size) > 0 && Number(asset.file_size) <= 32000000)
      )
        throw problem("A readable PDF is required.");
      const response = await fetch(asset.public_url, {
        signal: AbortSignal.timeout(30000),
        cache: "no-store",
      });
      if (!response.ok) throw problem("PDF download failed.");
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength > 32000000)
        throw problem("PDF exceeds the file limit.");
      const pages = await readBillingPages(bytes);
      if (doc.column === "Contract")
        scope = parseBillingAgreement(pages, doc.id);
      else applyBillingAddendum(scope, pages, doc.id);
    } catch (error) {
      throw problem(
        doc.column +
          ": " +
          (error.status ? error.message : "Unable to read this PDF template."),
        409,
      );
    }
  }
  return scope;
}

async function previewResult(id, draft, runId, acl) {
  const { renderInvoicePdf } = await import("@/lib/invoices/pdf");
  const { encryptSecret } = await import("./store");
  const { invoicePaymentEvidence } =
    await import("@/lib/invoices/payment-evidence");
  const evidence = await invoicePaymentEvidence(draft, acl);
  await getWorkFlowSql().query(
    "INSERT INTO automation_values(scope,key,value) VALUES($1,$2,$3::jsonb) ON CONFLICT DO NOTHING",
    [
      "run:" + runId,
      "invoice-payment-evidence:" + id,
      JSON.stringify(
        encryptSecret(
          JSON.stringify({
            quickBooks: evidence,
            monday: draft.paymentSources,
          }),
        ),
      ),
    ],
  );
  const pdf = await renderInvoicePdf(draft.definition, draft.options);
  const artifactId = createHash("sha256").update(pdf).digest("hex");
  await getWorkFlowSql().query(
    "INSERT INTO automation_values(scope,key,value) VALUES($1,$2,$3::jsonb) ON CONFLICT DO NOTHING",
    [
      "run:" + runId,
      "invoice-pdf:" + artifactId,
      JSON.stringify(encryptSecret(pdf.toString("base64"))),
    ],
  );
  return {
    artifactId,
    stage: draft.stage,
    amountDue: draft.options.balance,
    installmentDue: draft.options.installmentDue,
    invoiceNumber: draft.definition.invoiceNumber,
    paymentEvidence: evidence.status,
    evidenceId: id,
    pdfUrl: new URL(
      "/api/dashboard/accounting/invoices/preview/" + id + "/pdf/",
      process.env.NEXTAUTH_URL || "https://www.usatii.com",
    ).href,
  };
}

export async function generateMondayInvoice(config, acl, runId) {
  if (!acl.pages.workflow?.write || !acl.pages.invoices?.write)
    throw problem("Monday and Invoicing access are required.", 403);
  const observedAt = new Date().toISOString();
  const job = await readInvoiceJob(acl, config);
  if (
    !/^(Paid in Full|Collect (Deposit|Material Payment|Progress Payment( 2)?|Final Payment))$/.test(
      job.fields["Payment Status"] || "",
    )
  )
    throw problem(
      "No collectible installment for payment status " +
        (job.fields["Payment Status"] || "blank") +
        ".",
    );
  const sql = getWorkFlowSql();
  await sql.query(
    "CREATE TABLE IF NOT EXISTS automation_invoice_previews(id uuid PRIMARY KEY, item_id text NOT NULL, stage text NOT NULL, fingerprint text NOT NULL, observed_at timestamptz NOT NULL, draft jsonb NOT NULL, UNIQUE(item_id,stage))",
  );
  const fingerprint = createHash("sha256")
    .update("invoice-payment-schedule-v2:" + JSON.stringify(job))
    .digest("hex");
  const [prior] = await sql.query(
    "SELECT id,draft FROM automation_invoice_previews WHERE item_id=$1 AND fingerprint=$2",
    [String(config.itemId), fingerprint],
  );
  if (prior) return previewResult(prior.id, prior.draft, runId, acl);
  const scope = await extractInvoiceScope(acl, config, job);
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
  }).format(new Date());
  const draft = reconcileMondayInvoice(job, scope, date);
  draft.billingEmail = scope.billingEmail;
  draft.paymentSources = {
    boardId: installsBoardId,
    itemId: String(config.itemId),
    observedAt,
    documents: job.sourceDocuments,
    payments: draft.options.schedule.map(({ key, label, date, received }) => ({
      label,
      date,
      received,
      receiptIds: (
        job.files[
          {
            deposit: "Deposit",
            material: "Material Payment",
            progress: "PP 1",
            progress2: "PP2",
            final: "Final Payment",
          }[key]
        ] || []
      )
        .map((file) => file.asset_id)
        .filter(Boolean),
    })),
  };
  await sql.query(
    "CREATE TABLE IF NOT EXISTS automation_invoice_numbers (item_id text NOT NULL, stage text NOT NULL, number bigint GENERATED ALWAYS AS IDENTITY UNIQUE, PRIMARY KEY(item_id,stage))",
  );
  const [identity] = await sql.query(
    "INSERT INTO automation_invoice_numbers(item_id,stage) VALUES($1,$2) ON CONFLICT(item_id,stage) DO UPDATE SET item_id=EXCLUDED.item_id RETURNING number",
    [String(config.itemId), draft.stage],
  );
  draft.definition.invoiceNumber =
    "RI-" + String(identity.number).padStart(6, "0");
  const [saved] = await sql.query(
    "INSERT INTO automation_invoice_previews(id,item_id,stage,draft,observed_at,fingerprint) VALUES($1,$2,$3,$4::jsonb,$5,$6) ON CONFLICT(item_id,stage) DO UPDATE SET draft=CASE WHEN automation_invoice_previews.fingerprint=EXCLUDED.fingerprint THEN automation_invoice_previews.draft ELSE EXCLUDED.draft END,fingerprint=EXCLUDED.fingerprint,observed_at=EXCLUDED.observed_at WHERE automation_invoice_previews.observed_at <= EXCLUDED.observed_at RETURNING id,draft",
    [
      randomUUID(),
      String(config.itemId),
      draft.stage,
      JSON.stringify(draft),
      observedAt,
      fingerprint,
    ],
  );
  if (!saved)
    throw problem(
      "A newer preview was generated for this installment. Open its run.",
      409,
    );
  return previewResult(saved.id, saved.draft, runId, acl);
}
