// node --experimental-default-type=module --test tests/dashboard/agreement-pdf.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { normalizeAgreementFields, requiredAgreementFields, agreementChoiceError } from "../../src/lib/agreement-signing-policy.js";
import { buildAgreementPdf } from "../../src/lib/agreement-pdf.js";

test("USATII proposal and guided agreement retain the original sheet geometry", async () => {
  const customer = { name: "Example Customer" };
  const estimate = {
    id: "sample", title: "Sample estimate",
    metadata: { estimate: true, subtotal: 500, total: 500,
      lineItems: [{ description: "Example work", quantity: 1, unitPrice: 500 }] },
  };
  const proposal = await PDFDocument.load(await buildAgreementPdf({ customer, estimate, documentKind: "proposal" }));
  assert.equal(proposal.getPageCount(), 4);
  assert.equal(proposal.getCreator(), "USATII Operator Proposals");
  const { pdf, formFields } = await buildAgreementPdf({ customer, estimate, includeFormFields: true });
  const agreement = await PDFDocument.load(pdf);
  assert.equal(agreement.getCreator(), "USATII Operator Agreements");
  assert.equal(agreement.getPageCount(), 17);
  assert.equal(formFields.length, 78);
  assert.equal(new Set(formFields.map(field => field.id)).size, formFields.length);
  assert.doesNotMatch(JSON.stringify(formFields), /homeowner|rebuildit|california|cancellation_deadline/i);
  const required = requiredAgreementFields(formFields, new Set());
  assert.ok(required.some(field => field.label === "Operator 1 signature"));
  assert.ok(!required.some(field => /Operator 2|advertising/i.test(field.label)));
  const annotations = required.map(field => ({
    fieldId: field.id, value: "Test", type: ["signature","initials"].includes(field.type) ? "typed-signature" : "text",
  }));
  const signed = normalizeAgreementFields(formFields, annotations, { id: "staff", name: "Test Staff" }, new Date("2026-12-15T06:00:00Z"));
  assert.equal(signed.find(field => field.fieldId === "agreement.representative_date").value, "12/15/2026");
  assert.ok(agreementChoiceError(new Set(["agreement.advertising_logo_initials","agreement.advertising_opt_out_initials"])));
  for (const field of formFields) {
    assert.deepEqual(agreement.getPage(field.pageIndex).getSize(), { width: 612, height: 792 });
    assert.ok(field.x >= 0 && field.y >= 0 && field.x + field.width <= 1 && field.y + field.height <= 1, field.id);
  }
});

test("CEO designation follows the representative, not the operator", async () => {
  const { proposalContact } = await import("../../src/lib/agreement-pdf.js");
  assert.equal(proposalContact({}, {salesRepEmail:"VLAD@usatii.com"}).contact, "vlad@usatii.com (CEO)");
  assert.equal(proposalContact({assignee:"vlad@usatii.com"}).contact, "vlad@usatii.com (CEO)");
  assert.equal(proposalContact({email:"vlad@usatii.com"}, {salesRepEmail:"other@example.com"}).contact, "vlad@usatii.com");
});
