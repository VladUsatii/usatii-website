import { z } from 'zod';

const text = (max = 1000) => z.string().trim().max(max).default('');
const id = z.string().regex(/^\d+$/, 'Select a QuickBooks record.').or(z.literal('')).default('');
export const invoiceLineSchema = z.object({
  itemId: id, itemName: text(200), description: text(4000),
  quantity: z.coerce.number().finite().positive().max(1e6),
  rate: z.coerce.number().finite().min(0).max(1e8),
  classId: id, taxCode: z.enum(['NON', 'TAX']).default('NON'),
});
export const invoiceTemplateSchema = z.object({
  name: z.string().trim().min(1).max(120), companyName: text(160),
  companyAddress: text(600), companyEmail: text(160), companyPhone: text(80), license: text(100),
  accent: z.string().regex(/^#[0-9a-f]{6}$/i).default('#303030'),
  title: text(60).default('INVOICE'), productLabel: text(60).default('Product or service'),
  descriptionLabel: text(60).default('Description'), billToLabel: text(60).default('Bill to'),
  detailsLabel: text(60).default('Invoice details'), footer: text(1800),
  termId: id, termDays: z.coerce.number().int().min(0).max(365).default(30),
  defaultClassId: id, defaultItemId: id, showLogo: z.boolean().default(true),
});
export const invoiceDraftSchema = z.object({
  templateId: z.string().uuid().nullable().default(null), template: invoiceTemplateSchema,
  qboCustomerId: id, projectName: text(250), billToName: text(250),
  billingAddress: text(1000), shippingAddress: text(1000), email: z.union([z.string().trim().email().max(320),z.literal('')]).default(''),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  termId: id, memo: text(4000), privateNote: text(4000),
  invoiceNumber: text(21),
  lines: z.array(invoiceLineSchema).min(1).max(100),
});

export const DEFAULT_INVOICE_TEMPLATE = {
  name: 'USATII', companyName: 'USATII', companyAddress: '', companyEmail: '', companyPhone: '', license: '',
  title: 'INVOICE', productLabel: 'Product or service', descriptionLabel: 'Description',
  billToLabel: 'Bill to', detailsLabel: 'Invoice details', accent: '#303030',
  footer: '', termId: '', termDays: 30, defaultClassId: '', defaultItemId: '', showLogo: false,
};

export const money = value => new Intl.NumberFormat('en-US', {style:'currency',currency:'USD'}).format(Number(value)||0);
export function lineAmount(line) { return Math.round((Number(line.quantity) * Number(line.rate) + Number.EPSILON) * 100) / 100; }
export function invoiceSubtotal(draft) { return Math.round(draft.lines.reduce((sum,line)=>sum+lineAmount(line),0)*100)/100; }
export function addInvoiceDays(date, days) { const value = new Date(`${date}T12:00:00Z`); value.setUTCDate(value.getUTCDate()+Number(days)); return value.toISOString().slice(0,10); }

function validDate(value) { const date = new Date(`${value}T12:00:00Z`); return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10)===value; }
export function validateInvoiceForPosting(value) {
  const draft = invoiceDraftSchema.parse(value);
  if (!draft.qboCustomerId) throw new Error('Select the matching QuickBooks customer or project before creating the invoice.');
  if (!validDate(draft.invoiceDate)||!validDate(draft.dueDate)||draft.dueDate<draft.invoiceDate) throw new Error('Use valid dates with the due date on or after the invoice date.');
  if (draft.lines.some(line=>!line.itemId)) throw new Error('Select a QuickBooks product or service for every line.');
  if (!invoiceSubtotal(draft)) throw new Error('The invoice total must be greater than zero.');
  if(draft.lines.some(line=>lineAmount(line)>1e9)||invoiceSubtotal(draft)>1e10)throw new Error('The invoice amount exceeds the supported limit.');
  return draft;
}
function address(value) { return Object.fromEntries(String(value||'').split('\n').filter(Boolean).slice(0,5).map((line,index)=>[`Line${index+1}`,line])); }
export function buildQuickBooksInvoice(value) {
  const draft = validateInvoiceForPosting(value);
  // Explicitly disable CC/ACH on create: QBO can auto-email imported invoices
  // even with EmailStatus=NotSet when online payments inherit company defaults.
  return {
    CustomerRef:{value:draft.qboCustomerId}, TxnDate:draft.invoiceDate, DueDate:draft.dueDate,
    ...(draft.termId?{SalesTermRef:{value:draft.termId}}:{}),
    BillAddr:address(draft.billingAddress), ShipAddr:address(draft.shippingAddress),
    ...(draft.memo?{CustomerMemo:{value:draft.memo}}:{}),
    PrivateNote:[draft.projectName,draft.privateNote].filter(Boolean).join('\n'),
    PrintStatus:'NotSet', EmailStatus:'NotSet',
    AllowOnlineCreditCardPayment:false, AllowOnlineACHPayment:false,
    AllowOnlinePayPalPayment:false, AllowOnlineAffirmPayment:false,
    ...(draft.invoiceNumber?{DocNumber:draft.invoiceNumber}:{}),
    Line:draft.lines.map(line=>({Amount:lineAmount(line),Description:line.description,DetailType:'SalesItemLineDetail',SalesItemLineDetail:{ItemRef:{value:line.itemId},Qty:line.quantity,UnitPrice:line.rate,TaxCodeRef:{value:line.taxCode},...(line.classId?{ClassRef:{value:line.classId}}:{})}})),
  };
}

export function invoiceFromSource(source, template = DEFAULT_INVOICE_TEMPLATE, today = new Date().toISOString().slice(0,10)) {
  return { templateId:null,template:{...template},qboCustomerId:source.qboCustomerId||'',
    projectName:source.projectName||'',billToName:source.name||'',billingAddress:source.billingAddress||'',shippingAddress:source.shippingAddress||source.billingAddress||'',email:source.email||'',
    invoiceDate:today,dueDate:addInvoiceDays(today,template.termDays),termId:template.termId,memo:'',privateNote:'',invoiceNumber:'',
    lines:[{itemId:template.defaultItemId||'',itemName:'',description:source.projectName||'',quantity:1,rate:0,classId:template.defaultClassId||'',taxCode:'NON'}],
  };
}
