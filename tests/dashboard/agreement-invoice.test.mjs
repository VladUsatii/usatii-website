import {test} from "node:test";
import assert from "node:assert/strict";
import {agreementInvoice,sendAgreementInvoice} from "../../src/lib/agreement-invoice.js";

function fixture() {
  return {id:"51",kind:"agreement",metadata:{
    agreementSubmission:{status:"submitted",operatorSigned:true,repSigned:true,sha256:"signed"},
    estimateSnapshot:{title:"Primary estimate",metadata:{
      estimate:true,total:285,lineItems:[
        {description:"NFC puck",quantity:7,unitPrice:5,unitCost:0.6,internalNotes:"private"},
        {description:"Programming Software",quantity:1,unitPrice:250},
        {description:"Extra option",quantity:1,unitPrice:100,group:"Options"}
      ],
      paymentSchedule:{milestones:[
        {label:"Deposit + project start",percent:50},
        {label:"Substantial completion",percent:40},
        {label:"Final completion",remainingBalance:true}
      ]}
    }}
  }};
}
const email = "operator@example.com";

test("PayPal invoice itemizes the signed $285 order and permits milestone payments",async()=>{
  const entry = fixture();
  const body = agreementInvoice(entry,email);
  assert.deepEqual(body.items.map(item=>[item.name,item.quantity,item.unit_amount.value]),[
    ["NFC puck","7","5.00"],["Programming Software","1","250.00"]]);
  assert.doesNotMatch(JSON.stringify(body),/private|unitCost|Extra option/);
  assert.match(body.detail.note,/Deposit \+ project start .*142\.50.*Substantial completion .*114\.00.*Final completion .*28\.50/s);
  assert.equal(body.configuration.partial_payment.allow_partial_payment,true);
  const calls = [];
  const id = await sendAgreementInvoice(entry,email,async (path,payload,key)=>{
    calls.push(path);
    if (path==="search-invoices") return {items:[]};
    if (path==="invoices") return {id:"INV2-TEST"};
    if (path==="invoices/INV2-TEST") return {...body,status:"DRAFT",amount:{currency_code:"USD",value:"285.00"}};
    assert.equal(payload.send_to_recipient,true);
    assert.equal(key,"USATII-51-send");
  },async id=>calls.push("saved "+id));
  assert.equal(id,"INV2-TEST");
  assert.deepEqual(calls,["search-invoices","invoices","saved INV2-TEST","invoices/INV2-TEST","invoices/INV2-TEST/send"]);
});

test("missing recipient, incomplete signatures and inconsistent amounts never reach PayPal", async()=>{
  let count = 0;
  const entry = fixture();
  const send = recipient => sendAgreementInvoice(entry,recipient,()=>{count++;});
  await assert.rejects(send(""),/Operator email/);
  entry.metadata.agreementSubmission.repSigned = false;
  await assert.rejects(send(email),/Completed agreement/);
  entry.metadata.agreementSubmission.repSigned = true;
  entry.metadata.estimateSnapshot.metadata.total = 300;
  await assert.rejects(send(email),/totals/);
  assert.equal(count,0);
});

test("an existing draft addressed to someone else cannot be sent",async()=>{
  const entry = fixture();
  entry.metadata.paypalInvoice = {id:"INV2-TEST"};
  const calls = [];
  await assert.rejects(sendAgreementInvoice(entry,email,async path=>{
    calls.push(path);
    return {...agreementInvoice(entry,"other@example.com"),status:"DRAFT",amount:{currency_code:"USD",value:"285.00"}};
  }),/differs/);
  assert.deepEqual(calls,["invoices/INV2-TEST"]);
});

test("recipient list accepts pasted addresses, deduplicates and enforces PayPal CC limits", async()=>{
  const {invoiceRecipients} = await import("../../src/lib/paypal-recipients.js");
  assert.deepEqual(invoiceRecipients("Buyer@example.com, buyer@example.com;\nbilling@example.com"),["buyer@example.com","billing@example.com"]);
  assert.throws(()=>invoiceRecipients("bad address"),/valid email/);
  assert.throws(()=>invoiceRecipients(Array.from({length:102},(_,i)=>i+"@example.com")),/100 CC/);
});
