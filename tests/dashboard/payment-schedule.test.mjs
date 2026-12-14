import {test} from "node:test";
import assert from "node:assert/strict";
import {getDocument} from "pdfjs-dist/legacy/build/pdf.mjs";
import {paymentScheduleAmounts, scheduleError} from "../../src/lib/payment-schedule.js";
import {buildAgreementPdf} from "../../src/lib/agreement-pdf.js";

test("installments balance to the cent, with caps, fixed amounts and remainder", () => {
  const split = {milestones:[{label:"Start",percent:50},{label:"Delivery",percent:50}]};
  assert.deepEqual(paymentScheduleAmounts(35.01,split).map(r=>r.calculatedAmount),[17.51,17.5]);
  const custom = {milestones:[{label:"Start",percent:50,maxAmount:10},{label:"Hardware",amount:5},{label:"Delivery",remainingBalance:true}]};
  assert.deepEqual(paymentScheduleAmounts(35,custom).map(r=>r.calculatedAmount),[10,5,20]);
  assert.equal(scheduleError(35,custom),"");
  assert.match(scheduleError(4,custom),/over/);
  assert.match(scheduleError(35,{milestones:[{label:"Start",percent:50}]}),/short/);
});

test("both generated PDFs print every saved milestone and dollar amount", async () => {
  const milestones = ["Deposit","Project start","Substantial completion","Final completion"].map((label,i)=>({label,percent:[10,40,40,10][i],amount:0}));
  const estimate = {title:"Primary estimate",metadata:{estimate:true,subtotal:285,total:285,lineItems:[{description:"Software",quantity:1,unitPrice:285}],paymentSchedule:{milestones}}};
  for (const documentKind of ["proposal","agreement"]) {
    const bytes = await buildAgreementPdf({customer:{name:"Test"},estimate,documentKind});
    const pdf = await getDocument({data:new Uint8Array(bytes),isEvalSupported:false}).promise;
    try {
      const content = await (await pdf.getPage(3)).getTextContent();
      const text = content.items.map(item=>item.str).join(" ").replace(/\s+/g," ");
      assert.match(text,/Deposit \(10%\) \$28\.50/);
      assert.match(text,/Project start \(40%\) \$114\.00/);
      assert.match(text,/Substantial completion \(40%\) \$114\.00/);
      assert.match(text,/Final completion \(10%\) \$28\.50/);
    } finally { await pdf.destroy(); }
  }
});

test("Standard combines the first payments by default and remembers an explicit split", async () => {
  const {defaultStartSchedule,mergeStart} = await import("../../src/lib/payment-schedule.js");
  const standard = {id:"standard", milestones:[
    {label:"Deposit",percent:10},{label:"Project start",percent:40},
    {label:"Substantial completion",percent:40},{label:"Final completion",percent:10}
  ]};
  const merged = defaultStartSchedule(standard);
  const amounts = schedule => paymentScheduleAmounts(285,schedule).map(row=>row.calculatedAmount);
  assert.deepEqual(amounts(merged),[142.50,114,28.50]);
  const split = mergeStart(JSON.parse(JSON.stringify(merged)),false);
  assert.deepEqual(amounts(defaultStartSchedule(split)),[28.50,114,114,28.50]);
  assert.deepEqual(mergeStart(split),merged);
  assert.deepEqual(defaultStartSchedule({...standard,id:"custom"}).milestones,standard.milestones);
  for (const documentKind of ["proposal","agreement"]) {
    const metadata = {estimate:true,total:285,subtotal:285,lineItems:[{description:"Software",quantity:1,unitPrice:285}],paymentSchedule:merged};
    const bytes = await buildAgreementPdf({customer:{name:"Sample"},estimate:{metadata},documentKind});
    const pdf = await getDocument({data:new Uint8Array(bytes),isEvalSupported:false}).promise;
    try {
      const content = await (await pdf.getPage(3)).getTextContent();
      assert.match(content.items.map(item=>item.str).join(" ").replace(/\s+/g," "),/Deposit \+ project start \(50%\) \$142\.50/);
    } finally { await pdf.destroy(); }
  }
});
