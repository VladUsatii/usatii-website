import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { PDFDocument } from 'pdf-lib';

// Exercise the real generator, storage dispatch and editor without external I/O.
register('data:text/javascript,' + encodeURIComponent(`
  let root;
  export function initialize(url) { root = url; }
  export function resolve(name, context, next) {
    const mocks = {
      'server-only': '',
      '@/lib/staff-users': 'export const findStaffUserById = id => ({id,status:"active",name:"Test Staff",email:"staff@example.com"})',
      './portal/paypal.js': 'export const agreementPayPalRequest = (...args) => globalThis.fixture.paypal(...args)',
      '@/lib/database': 'export const neon = () => globalThis.fixture.sql',
      '@/lib/files/storage-references': 'export const hasFileReferences = () => false',
      '@/lib/estimator-store': 'export const getCatalogProduct = id => ({id}), getCatalogProductImage = () => null',
      '@/lib/portal/database': 'export const portalDatabaseUrl = () => "test"',
      '@/lib/mobile/timing': 'export const timedSqlClient = x => x',
      '@/lib/dashboard-acl-context': 'export const currentDashboardAcl = () => null'
    };
    if (Object.hasOwn(mocks, name)) return {shortCircuit:true, url:'data:text/javascript,'+encodeURIComponent(mocks[name])};
    if (name.startsWith('@/')) return next(new URL(name.slice(2)+'.js',root).href,context);
    return next(name,context);
  }
`), { data: new URL('../../src/', import.meta.url).href });

test('generate, reopen, convert and save a draft without R2', async t => {
  delete process.env.USATII_WORK_R2_BUCKET;
  const customer = { id:'1', name:'Example', entries:[{
    id:'2', title:'Primary estimate', status:'Draft', metadata:{
      estimate:true, total:35, subtotal:35, lineItems:[
        {catalogProductId:'1', description:'NFC puck', quantity:1, unitPrice:5},
        {catalogProductId:'2', description:'Software', quantity:1, unitPrice:30}
      ]
    }
  }] };
  const {PGlite}=await import('@electric-sql/pglite');
  const db = new PGlite();
  t.after(() => db.close());
  globalThis.fixture={sql:async (parts,...values)=>{
    const query=parts.reduce((s,p,i)=>s+(i?'$'+i:'')+p,'');
    return (await db.query(query, values)).rows;
  }};
  await db.exec("CREATE TABLE portal_users (id bigint primary key, role text, is_active boolean, email text); INSERT INTO portal_users VALUES(3,'admin',true,'example@example.com');");
  const store=await import('../../src/lib/customers-store.js');
  await store.ensureCustomersSchema();
  await db.exec("INSERT INTO customers (id,name,job_name,status,job_type) VALUES (1,'Example','Test','Active','Software')");
  await db.query("INSERT INTO customer_entries (customer_id,type,title,status,metadata) VALUES (1,'estimate','Primary estimate','Draft',$1)",[JSON.stringify(customer.entries[0].metadata)]);
  const {generateCustomerProposal,generateCustomerAgreement} = await import('../../src/lib/customer-agreement-generator.js');
  const {readCustomerObject,writeCustomerObject,customerPdfKey} = await import('../../src/lib/customer-r2.js');
  const {saveCustomerAgreementDraft} = await import('../../src/lib/customer-pdf-editor.js');
  const args = {customerId:'1',estimateId:'1',actorUserId:'3'};
  const proposal = await generateCustomerProposal(args);
  assert.equal(proposal.metadata.storage,'postgres');
  assert.equal((await generateCustomerProposal(args)).id, proposal.id);
  const pages = async key => (await PDFDocument.load(await readCustomerObject(key))).getPageCount();
  assert.equal(await pages(proposal.storageKey),4);
  const paymentSchedule = {id:"estimate-custom",name:"Custom schedule",milestones:[
    {label:"Hardware",amount:5,paymentType:"fixed"},{label:"Launch",remainingBalance:true}
  ]};
  await db.query("UPDATE customer_entries SET metadata=metadata || $1::jsonb WHERE id=1",[JSON.stringify({paymentSchedule})]);
  await assert.rejects(generateCustomerAgreement({...args,proposalId:proposal.id}),{code:"CONFLICT"});
  const revised = await generateCustomerProposal(args);
  assert.equal(revised.id,proposal.id);
  assert.notEqual(revised.storageKey,proposal.storageKey);
  assert.deepEqual(revised.metadata.estimateSnapshot.metadata.paymentSchedule,paymentSchedule);
  const agreement = await generateCustomerAgreement({...args,proposalId:proposal.id});
  assert.deepEqual(agreement.metadata.estimateSnapshot.metadata.paymentSchedule,paymentSchedule);
  const original = agreement.storageKey;
  const scope = {id:"scope",fieldId:"agreement.project_details",type:"text",
    value:"NFC Digital Loyalty System: " + "Custom-branded digital rewards and NFC enrollment. ".repeat(28) + "\n\nDelivery acceptance marker"};
  const scopeField = agreement.metadata.formFields.find(f=>f.id===scope.fieldId);
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  async function verifyScope(key) {
    const pdf = await getDocument({data:new Uint8Array(await readCustomerObject(key)),isEvalSupported:false}).promise;
    try {
      const content = await (await pdf.getPage(scopeField.pageIndex+1)).getTextContent();
      const first = content.items.find(item=>item.str.startsWith("NFC Digital"));
      const last = content.items.find(item=>item.str.includes("Delivery acceptance marker"));
      assert.ok(first && last);
      assert.ok(Math.abs(first.transform[5] - (792*(1-scopeField.y)-14)) < 1);
      assert.ok(last.transform[5] < first.transform[5]-40);
      assert.ok(last.transform[5] > 792*(1-scopeField.y-scopeField.height));
    } finally {await pdf.destroy();}
  }
  const draft = await saveCustomerAgreementDraft({customer:await store.getCustomer(1),entryId:agreement.id,annotations:[scope],baseVersionId:'original',actor:{id:'3'}});
  await verifyScope(draft.storageKey);
  assert.notEqual(draft.storageKey, original);
  assert.equal(await pages(draft.storageKey),await pages(original));
  const deleted = await store.deleteEntry('1',draft.id,'3');
  assert.equal(deleted.id,draft.id);
  const replacement = await generateCustomerAgreement({...args,proposalId:proposal.id});
  assert.notEqual(replacement.id,draft.id);
  for (const flags of [{signatureCount:1},{agreementSubmission:{status:'submitted'}},{signatureInvite:{status:'processing'}}]) {
    await db.query("UPDATE customer_entries SET metadata=$1 WHERE id=$2",[JSON.stringify({...replacement.metadata,...flags}),replacement.id]);
    await assert.rejects(store.deleteEntry('1',replacement.id,'3'),{code:'CONFLICT'});
  }
  assert.ok((await store.getCustomer(1)).entries.some(entry=>entry.id===replacement.id));
  await db.query("UPDATE customer_entries SET metadata=$1 WHERE id=$2",[JSON.stringify(replacement.metadata),replacement.id]);
  const {submitCustomerAgreement} = await import('../../src/lib/customer-agreement-submission.js');
  const {deliverAgreementInvoice} = await import('../../src/lib/agreement-invoice-delivery.js');
  const {requiredAgreementFields} = await import('../../src/lib/agreement-signing-policy.js');
  const fields = requiredAgreementFields(replacement.metadata.formFields, new Set());
  const annotations = fields.map(field => ({fieldId:field.id,value:"Test",
    type:["signature","initials"].includes(field.type) ? "typed-signature" : "text"}));
  annotations.push(scope);
  const submit = {customer:await store.getCustomer(1),entry:replacement,actor:{id:"3"},baseVersionId:"original",
    billingEmail:"operator@example.com", annotations};
  let sent = 0, created = 0, invoice;
  globalThis.fixture.paypal = async (path,body) => {
    if (path==="search-invoices") return {items:[]};
    if (path==="invoices") {
      created++;
      invoice = {...body,id:"INV2-TEST",amount:{currency_code:"USD",value:"35.00"},status:"DRAFT"};
      return invoice;
    }
    if (path==="invoices/INV2-TEST") return invoice;
    if (path==="invoices/INV2-TEST/send" && body.send_to_recipient) {
      sent++;
      invoice.status="SENT";
      throw new Error("Lost response after PayPal accepted the request");
    }
    throw new Error("Unexpected request");
  };
  await assert.rejects(submitCustomerAgreement({...submit,annotations:[]}),{code:"VALIDATION"});
  assert.equal(created,0);
  const signed = await submitCustomerAgreement(submit);
  assert.equal(signed.status,"Signed");
  await verifyScope(signed.storageKey);
  assert.equal(signed.metadata.paypalInvoice.status,"failed");
  assert.equal(sent,1);
  assert.equal(invoice.primary_recipients[0].billing_info.email_address,submit.billingEmail);
  assert.match(invoice.detail.note,/Hardware .*5.00.*Launch .*30.00/s);
  const retried = await Promise.all([1,2].map(()=>deliverAgreementInvoice("1",replacement.id)));
  assert.equal(retried.filter(result=>result?.status==="sent").length,1);
  assert.equal(created,1);
  assert.equal(sent,1);
  assert.equal(await deliverAgreementInvoice("1",replacement.id),null);
  const {generateVisionBoard} = await import('../../src/lib/customer-vision-board.js');
  const {readFile} = await import('node:fs/promises');
  const workflow = await readFile('public/nfc-tools.webp');
  const boardInput = {customer:await store.getCustomer(1),actorId:'3',estimateId:'1',workflow};
  await assert.rejects(generateVisionBoard({...boardInput,estimateId:'999'}),{code:"NOT_FOUND"});
  await assert.rejects(generateVisionBoard({...boardInput,workflow:Buffer.from("invalid")}),{code:"VALIDATION"});
  const board = await generateVisionBoard(boardInput);
  assert.equal(board.kind,"vision_board");
  assert.equal(board.metadata.hasWorkflow,true);
  assert.equal(board.metadata.productCount,2);
  const saved = (await store.getCustomer(1)).entries.find(row=>row.id===board.id);
  assert.equal(await pages(saved.storageKey),1);
  assert.equal(await pages((await generateVisionBoard({...boardInput,estimateId:null})).storageKey),1);
  // Explicit send from a separate estimate, then resend and later sign it.
  const direct = await store.createEntry("1",{type:"note",title:"Test estimate",metadata:customer.entries[0].metadata},"3");
  let draftInvoice, reminders=0, requests=0;
  globalThis.fixture.paypal = async (path,body,key,method)=>{
    requests++;
    if(path==="search-invoices") return {items:[]};
    if(path==="invoices"){
      draftInvoice={...body,id:"INV2-DIRECT",status:"DRAFT",amount:{currency_code:"USD",value:"35.00"}};
      return draftInvoice;
    }
    if(path==="invoices/INV2-DIRECT") return draftInvoice;
    if(path.endsWith("/send")) {draftInvoice.status="SENT";return {};}
    if(method==="PUT") {draftInvoice={...draftInvoice,...body};return {};}
    if(path.endsWith("/remind")) {reminders++;return {};}
    throw new Error("Unknown PayPal operation");
  };
  const manual = {requestId:crypto.randomUUID(),recipients:["buyer@example.com","accounting@example.com"]};
  const first = await deliverAgreementInvoice("1",direct.id,{manual});
  assert.equal(first.status,"sent");
  assert.deepEqual(draftInvoice.additional_recipients,["accounting@example.com"]);
  assert.equal(await deliverAgreementInvoice("1",direct.id,{manual}),null);
  const resent = await deliverAgreementInvoice("1",direct.id,{manual:{requestId:crypto.randomUUID(),recipients:["buyer@example.com","other@example.com"]}});
  assert.equal(resent.id,first.id);
  assert.deepEqual(draftInvoice.additional_recipients,["other@example.com"]);
  assert.equal(reminders,1);
  const beforeSigning=requests;
  const directArgs={...args,estimateId:direct.id};
  const directProposal=await generateCustomerProposal(directArgs);
  const directAgreement=await generateCustomerAgreement({...directArgs,proposalId:directProposal.id});
  const after = await submitCustomerAgreement({...submit,customer:await store.getCustomer("1"),entry:directAgreement});
  assert.equal(after.metadata.paypalInvoice.status,"estimate");
  assert.equal(requests,beforeSigning);
  const key = customerPdfKey({customerId:'1',fileName:'large.pdf'});
  const bytes = Buffer.alloc(1100000, 5);
  await writeCustomerObject(key,bytes);
  assert.deepEqual(await readCustomerObject(key),bytes);
  await db.query("DELETE FROM customer_pdf_chunks WHERE storage_key=$1 AND part=1",[key]);
  await assert.rejects(readCustomerObject(key),{code:'NOT_FOUND'});
});
