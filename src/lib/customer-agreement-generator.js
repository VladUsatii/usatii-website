import { pdfStorage } from "@/lib/customer-pdf-storage";
import { catalogPictureBytes, catalogPicturePath } from "@/lib/catalog-picture";
import "server-only";
import { buildAgreementPdf } from "@/lib/agreement-pdf";
import { createGeneratedAgreementEntry, createGeneratedProposalEntry, getCustomer, replaceCustomerFileVersion } from "@/lib/customers-store";
import { customerPdfKey, deleteCustomerObject, readCustomerObject, writeCustomerObject } from "@/lib/customer-r2";
import { snapshotAgreementDocuments, resolveAgreementProductDocuments } from "@/lib/agreement-product-documents";
import { getCatalogProductImage } from "@/lib/estimator-store";

const MAX_PRODUCT_IMAGE_BYTES=15*1024*1024;
import { AGREEMENT_TEMPLATE_VERSION, PROPOSAL_TEMPLATE_VERSION } from "@/lib/agreement-signing-policy";
const safeName=(value)=>String(value||"agreement").trim().replace(/[^a-z0-9]+/gi,"-").replace(/^-+|-+$/g,"").toLowerCase()||"agreement";
function safeRemoteImageUrl(value){try{const url=new URL(value),hostname=url.hostname.toLowerCase();if(url.protocol!=="https:"||hostname==="localhost"||hostname.endsWith(".local")||hostname==="0.0.0.0"||hostname==="::1"||/^127\./.test(hostname)||/^10\./.test(hostname)||/^192\.168\./.test(hostname)||/^169\.254\./.test(hostname)||/^172\.(1[6-9]|2\d|3[01])\./.test(hostname))return null;return url;}catch{return null;}}
async function readRemoteProductImage(value){const url=safeRemoteImageUrl(value);if(!url)return null;try{const response=await fetch(url,{signal:AbortSignal.timeout(10000)}),declaredSize=Number(response.headers.get("content-length")||0),contentType=response.headers.get("content-type")||"";if(!response.ok||!contentType.startsWith("image/")||declaredSize>MAX_PRODUCT_IMAGE_BYTES)return null;const bytes=Buffer.from(await response.arrayBuffer());return bytes.length<=MAX_PRODUCT_IMAGE_BYTES?bytes:null;}catch{return null;}}

export async function estimateProductImages(lineItems) {
  return (await Promise.all(lineItems.map(async (line, index) => {
    let imageUrl = line.imageUrl || "";
    let bytes;
    if (line.catalogProductId && (!imageUrl || imageUrl === catalogPicturePath(line.catalogProductId))) {
      try {
        imageUrl = (await getCatalogProductImage(line.catalogProductId))?.imageUrl || "";
        bytes = catalogPictureBytes(imageUrl);
      } catch { return null; }
    }
    bytes ||= await readRemoteProductImage(imageUrl);
    return bytes ? { index, lineId: line.id || "", bytes } : null;
  }))).filter(Boolean);
}

async function documentAssets(customer,estimate,{includeAttachments=true}={}){
  const photoEntries=(customer.entries||[]).filter((entry)=>entry.type==="file"&&entry.kind==="photo"&&(entry.metadata?.photoRole==="before"||entry.metadata?.source==="sales_expert"));
  const beforePhotos=await Promise.all(photoEntries.map(async(entry)=>({name:entry.name||entry.title,mimeType:entry.mimeType,bytes:await readCustomerObject(entry.storageKey)})));
  const lineItems=Array.isArray(estimate.metadata?.lineItems)?estimate.metadata.lineItems:[];
  const refs=includeAttachments?[...(estimate.metadata?.files||[]),...lineItems.flatMap(line=>line.files||[])]:[];
  const attachmentIds=new Set(refs.map(file=>String(file?.id||"")).filter(Boolean));
  const attachmentEntries=estimate.agreementAttachmentSnapshots || [...attachmentIds].map(id=>{
    const entry=(customer.entries||[]).find(entry=>String(entry.id)===id&&entry.type==="file"&&entry.status!=="Archived");
    if(!entry)throw Object.assign(new Error("An attached Agreement document is missing. Restore it before preparing the Agreement."),{code:"VALIDATION"});
    return entry;
  }).filter(entry=>entry.mimeType==="application/pdf"||/\.pdf$/i.test(entry.name||""));
  const attachments=await Promise.all(attachmentEntries.map(async(entry)=>({id:entry.id,name:entry.name||entry.title,kind:entry.metadata?.agreementDocumentKind||(/warrant|manufacturer|product[- ]?spec/i.test(entry.name||entry.title||"")?"warranty":"exhibit"),formFields:entry.metadata?.formFields||[],bytes:await readCustomerObject(entry.storageKey)})));
  const productImages = await estimateProductImages(lineItems);
  return {photoEntries,beforePhotos,attachmentEntries,attachments,productImages};
}

function samePaymentTerms(a, b) {
  return a?.total === b?.total && JSON.stringify(a?.paymentSchedule ?? null) === JSON.stringify(b?.paymentSchedule ?? null);
}

export async function generateCustomerProposal({customerId,estimateId,actorUserId,actorEmail,refresh=false}={}){
  const customer=await getCustomer(customerId);if(!customer)throw Object.assign(new Error("Customer not found."),{code:"NOT_FOUND"});
  const estimate=(customer.entries||[]).find((entry)=>String(entry.id)===String(estimateId)&&entry.metadata?.estimate);if(!estimate)throw Object.assign(new Error("Estimate not found."),{code:"NOT_FOUND"});
  const existing=(customer.entries||[]).find((entry)=>entry.type==="file"&&entry.kind==="proposal"&&String(entry.metadata?.sourceEstimateId||"")===String(estimate.id)&&entry.metadata?.archived!==true&&entry.status!=="Archived");
  const snapshot = existing?.metadata?.estimateSnapshot?.metadata;
  const samePayments = samePaymentTerms(snapshot, estimate.metadata);
  if (existing) {
    const linked = customer.entries.find(entry => entry.kind === "agreement" && entry.status !== "Archived" &&
      String(entry.metadata?.sourceProposalId) === String(existing.id));
    const locked = Number(existing.metadata?.signatureCount) > 0 || linked;
    if (!refresh && samePayments && (locked || existing.metadata?.templateVersion === PROPOSAL_TEMPLATE_VERSION)) return existing;
    if (locked) throw Object.assign(new Error("This proposal is already in use. Duplicate the estimate to prepare new payment terms, or remove its unsigned agreement draft first."), {code:"CONFLICT"});
  }
  const assets=await documentAssets(customer,estimate,{includeAttachments:false}),generatedAt=new Date();
  const attachmentIds=new Set([...(estimate.metadata?.files||[]),...(estimate.metadata?.lineItems||[]).flatMap(line=>line.files||[])].map(file=>String(file?.id||"")));
  const agreementAttachmentSnapshots=[...attachmentIds].filter(Boolean).map(id=>{
    const attachment=(customer.entries||[]).find(entry=>String(entry.id)===id&&entry.type==='file'&&entry.status!=='Archived');
    if(!attachment)throw Object.assign(new Error('An attached document is missing. Restore it before creating the Proposal.'),{code:'VALIDATION'});
    return structuredClone(attachment);
  }).filter(entry=>entry.mimeType==='application/pdf'||/\.pdf$/i.test(entry.name||''));
  const estimateSnapshot={...structuredClone(estimate),agreementAttachmentSnapshots,agreementDocuments:await snapshotAgreementDocuments(estimate)};
  if (!estimateSnapshot.metadata.salesRepEmail && !estimateSnapshot.metadata.salesRepName && !customer.assignee && actorEmail) {
    estimateSnapshot.metadata.salesRepEmail = actorEmail;
  }
  const pdf=await buildAgreementPdf({customer,estimate:estimateSnapshot,beforePhotos:assets.beforePhotos,productImages:assets.productImages,generatedAt,documentKind:"proposal"});
  const fileName=`${safeName(customer.jobName||customer.name)}-${safeName(estimate.title)}-proposal.pdf`,storageKey=customerPdfKey({customerId,fileName});
  await writeCustomerObject(storageKey,pdf,{contentType:"application/pdf"});
  if(existing){
    const versionId=crypto.randomUUID();
    return replaceCustomerFileVersion(customerId,existing.id,{expectedStorageKey:existing.storageKey,storageKey,sizeBytes:pdf.length,metadata:{...existing.metadata,storage:pdfStorage(storageKey),templateVersion:PROPOSAL_TEMPLATE_VERSION,estimateSnapshot,generatedAt:generatedAt.toISOString(),pdfCurrentVersionId:versionId,pdfVersions:[...(existing.metadata?.pdfVersions||[{id:'original',storageKey:existing.storageKey,sizeBytes:existing.sizeBytes,label:'Original Proposal'}]),{id:versionId,storageKey,sizeBytes:pdf.length,createdAt:generatedAt.toISOString(),label:'Proposal without signing paperwork'}]}},actorUserId);
  }
  const result=await createGeneratedProposalEntry(customerId,{type:"file",name:fileName,title:`${estimate.title} Proposal`,kind:"proposal",mimeType:"application/pdf",sizeBytes:pdf.length,storageKey,status:"Ready for Review",metadata:{storage:pdfStorage(storageKey),customerSection:"proposal",source:"generated_from_estimate",sourceEstimateId:estimate.id,generatedAt:generatedAt.toISOString(),templateVersion:PROPOSAL_TEMPLATE_VERSION,estimateSnapshot}},actorUserId);if(!result.created)await deleteCustomerObject(storageKey).catch(()=>{});return result.entry;
}

export async function generateCustomerAgreement({customerId,estimateId,proposalId,actorUserId}={}){
  const customer=await getCustomer(customerId);if(!customer)throw Object.assign(new Error("Customer not found."),{code:"NOT_FOUND"});
  const proposal=(customer.entries||[]).find(entry=>String(entry.id)===String(proposalId)&&entry.kind==='proposal'&&entry.metadata?.sourceEstimateId&&entry.status!=='Archived');
  if(!proposal||String(proposal.metadata.sourceEstimateId)!==String(estimateId))throw Object.assign(new Error("Choose a generated Proposal before preparing the Agreement."),{code:"VALIDATION"});
  const estimate=proposal.metadata.estimateSnapshot;
  if(!estimate)throw Object.assign(new Error("Refresh this older Proposal before converting it, so the Agreement uses the exact work and price you reviewed."),{code:"VALIDATION"});
  const existing=(customer.entries||[]).find(entry=>entry.type==='file'&&entry.kind==='agreement'&&String(entry.metadata?.sourceProposalId)===String(proposal.id)&&entry.status!=='Archived');
  if(existing&&(existing.metadata?.agreementSubmission?.status==="submitted"||existing.metadata?.templateVersion===AGREEMENT_TEMPLATE_VERSION||Number(existing.metadata?.signatureCount||0)>0))return existing;
  const liveEstimate = customer.entries.find(entry => String(entry.id) === String(estimateId) && entry.metadata?.estimate);
  if (liveEstimate && !samePaymentTerms(liveEstimate.metadata, estimate.metadata)) {
    throw Object.assign(new Error("Payment terms changed. Refresh the proposal and review the new amounts before preparing the agreement."), {code:"CONFLICT"});
  }
  const estimateSnapshot=structuredClone(estimate);
  const assets=await documentAssets(customer,estimate);
  const productDocuments=await resolveAgreementProductDocuments(estimate.agreementDocuments||[],assets.attachments);
  assets.attachments=[...assets.attachments.filter(attachment=>!productDocuments.some(document=>document.name===attachment.name)),...productDocuments];
  const generatedAt=new Date(),{pdf,formFields}=await buildAgreementPdf({customer,estimate,beforePhotos:assets.beforePhotos,attachments:assets.attachments,productImages:assets.productImages,generatedAt,includeFormFields:true}),fileName=`${safeName(customer.jobName||customer.name)}-${safeName(estimate.title)}-agreement.pdf`,storageKey=customerPdfKey({customerId,fileName});
  await writeCustomerObject(storageKey,pdf,{contentType:"application/pdf"});
  const versionId=crypto.randomUUID();
  const metadata={...(existing?.metadata||{}),...(existing?{pdfVersions:[...(existing.metadata?.pdfVersions||[{id:"original",storageKey:existing.storageKey,sizeBytes:existing.sizeBytes,label:"Earlier unsigned Agreement"}]),{id:versionId,storageKey,sizeBytes:pdf.length,createdAt:generatedAt.toISOString(),label:"Prepared Agreement"}],pdfCurrentVersionId:versionId}:{}),storage:pdfStorage(storageKey),customerSection:"agreement",source:"generated_from_proposal",sourceProposalId:proposalId||existing?.metadata?.sourceProposalId||null,sourceEstimateId:estimate.id,estimateSnapshot,generatedAt:generatedAt.toISOString(),beforePhotoEntryIds:assets.photoEntries.map((photo)=>photo.id),exhibitEntryIds:assets.attachmentEntries.map((attachment)=>attachment.id),formFields,pdfDraft:null,templateVersion:AGREEMENT_TEMPLATE_VERSION};
  {
    if(existing){
      const updated=await replaceCustomerFileVersion(customerId,existing.id,{expectedStorageKey:existing.storageKey,storageKey,sizeBytes:pdf.length,metadata},actorUserId);
      if(!updated)throw Object.assign(new Error("Agreement not found."),{code:"NOT_FOUND"});

      return updated;
    }
    const result=await createGeneratedAgreementEntry(customerId,{type:"file",name:fileName,title:`${estimate.title} Agreement`,kind:"agreement",mimeType:"application/pdf",sizeBytes:pdf.length,storageKey,status:"Awaiting Signature",metadata},actorUserId);
    if(!result.created)await deleteCustomerObject(storageKey).catch(()=>{});
    return result.entry;
  }
}
