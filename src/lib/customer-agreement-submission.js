import { invoiceRecipients } from "./paypal-recipients.js";
import { deliverAgreementInvoice } from "./agreement-invoice-delivery.js";
import { pdfStorage } from "@/lib/customer-pdf-storage";
import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { findStaffUserById } from '@/lib/staff-users';
import { finalizeCustomerAgreement } from '@/lib/customers-store';
import { customerPdfKey, readCustomerObject, writeCustomerObject } from '@/lib/customer-r2';
import { isRepresentativeField, AGREEMENT_TEMPLATE_VERSION, normalizeAgreementFields } from '@/lib/agreement-signing-policy';
import { applyPdfAnnotations } from '@/lib/customer-pdf-editor';

export async function submitCustomerAgreement({customer, entry, annotations, baseVersionId, actor, billingEmail}) {
  const conflict=message=>{throw Object.assign(new Error(message),{code:'CONFLICT'});};
  if (entry.metadata?.agreementSubmission?.status==='submitted' || Number(entry.metadata?.signatureCount)>0) conflict('This Agreement is already signed. Its signed pack cannot be edited.');
  if (entry.metadata?.templateVersion!==AGREEMENT_TEMPLATE_VERSION) conflict('Prepare this Agreement again from its Proposal to load the complete signing fields.');
  if (String(baseVersionId)!==String(entry.metadata?.pdfCurrentVersionId || 'original')) conflict('This Agreement changed. Reload before signing.');
  const representativeId=actor.id || entry.metadata?.signatureInvite?.representativeId;
  const staff=representativeId ? await findStaffUserById(representativeId) : null;
  if (!staff || staff.status!=='active' || !staff.name?.trim()) throw Object.assign(new Error('An active staff member with a full name must open or send this Agreement.'),{code:'VALIDATION'});
  const representative={id:String(staff.id),name:staff.name,email:staff.email};
  const now=new Date(), fields=normalizeAgreementFields(entry.metadata.formFields,annotations,representative,now);
  const repSigned=fields.some(a=>a.fieldType==="signature"&&entry.metadata.formFields.some(f=>f.id===a.fieldId&&isRepresentativeField(f)));
  if(!repSigned)conflict("A representative signature is required for submission.");
  const bytes=await applyPdfAnnotations(await readCustomerObject(entry.metadata?.pdfDraft?.baseStorageKey || entry.storageKey),fields);
  const versionId=randomUUID(),storageKey=customerPdfKey({customerId:customer.id,fileId:`agreement-${versionId}`,fileName:'signed-agreement-pack.pdf'});
  const signedAt=now.toISOString(),sha256=createHash('sha256').update(bytes).digest('hex');
  const email = String(actor.id && billingEmail !== undefined ? billingEmail : customer.email || entry.metadata.signatureInvite?.email || (!actor.id && actor.email) || "").trim();
  const recipients = email && !email.endsWith(".invalid") ? invoiceRecipients(email) : [];
  const alreadyBilled = customer.entries.find(row=>row.id===String(entry.metadata.sourceEstimateId) && row.metadata?.paypalInvoice);
  const paypalInvoice = alreadyBilled ? {status:"estimate",sourceId:alreadyBilled.id} : Number(entry.metadata.estimateSnapshot?.metadata?.total) > 0
    ? {status:"pending", email:recipients[0] || "", recipients} : {status:"not_due"};
  const metadata={...entry.metadata,paypalInvoice,storage:pdfStorage(storageKey),pdfDraft:null,signatureStatus:'signed',signedAt,signatureCount:fields.filter(field=>['signature','initials'].includes(field.fieldType)).length,
    pdfCurrentVersionId:versionId,pdfVersions:[...(entry.metadata.pdfVersions || [{id:'original',storageKey:entry.storageKey,sizeBytes:entry.sizeBytes,createdAt:entry.createdAt,label:'Unsigned Agreement'}]),{id:versionId,storageKey,sizeBytes:bytes.length,createdAt:signedAt,label:'Submitted signed pack'}],
    agreementSubmission:{status:'submitted',repSigned,operatorSigned:true,signedAt,sha256,representative,operator:actor.id?{name:customer.name}:{name:actor.name,email:actor.email},completedFieldIds:fields.map(field=>field.fieldId)},
    ...(entry.metadata.signatureInvite?{signatureInvite:{...entry.metadata.signatureInvite,status:'completed',consumedAt:signedAt,tokenHash:''}}:{})};
  await writeCustomerObject(storageKey,bytes,{contentType:'application/pdf'});
  // Retain the uploaded blob on an ambiguous database failure: it may already be committed.
  const signed = await finalizeCustomerAgreement(customer.id,entry.id,{expectedStorageKey:entry.storageKey,storageKey,sizeBytes:bytes.length,metadata,expectedInviteTokenHash:actor.id?null:entry.metadata?.signatureInvite?.tokenHash},actor.id);
  if (paypalInvoice.status === "pending") {
    try {
      const result = await deliverAgreementInvoice(customer.id, entry.id);
      if (result) signed.metadata.paypalInvoice = result;
    } catch {
      // Signing has committed. Keep the queued record available for recovery.
      console.error("Unable to update invoice delivery state", {entryId:entry.id});
    }
  }
  return signed;
}
