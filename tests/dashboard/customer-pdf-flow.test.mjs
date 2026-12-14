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
  const draft = await saveCustomerAgreementDraft({customer:await store.getCustomer(1),entryId:agreement.id,annotations:[],baseVersionId:'original',actor:{id:'3'}});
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
  const key = customerPdfKey({customerId:'1',fileName:'large.pdf'});
  const bytes = Buffer.alloc(1100000, 5);
  await writeCustomerObject(key,bytes);
  assert.deepEqual(await readCustomerObject(key),bytes);
  await db.query("DELETE FROM customer_pdf_chunks WHERE storage_key=$1 AND part=1",[key]);
  await assert.rejects(readCustomerObject(key),{code:'NOT_FOUND'});
});
