import "server-only";
import { createEntry } from "@/lib/customers-store";
import { customerPdfKey, writeCustomerObject, deleteCustomerObject } from "@/lib/customer-r2";
import { pdfStorage } from "@/lib/customer-pdf-storage";
import { estimateProductImages } from "@/lib/customer-agreement-generator";
import { isIncludedEstimateLine } from "./estimator-calculations.js";
import { renderVisionBoard } from "./vision-board-pdf.js";

export async function generateVisionBoard({customer, actorId, estimateId, workflow}) {
  const estimate = customer.entries.find(entry => entry.id === estimateId && entry.metadata?.estimate &&
    entry.status !== "Archived" && !entry.metadata.archived);
  if (estimateId && !estimate) throw Object.assign(new Error("Estimate not found."),{code:"NOT_FOUND"});
  const lines = (estimate?.metadata.lineItems || []).filter(isIncludedEstimateLine);
  if (!lines.length && !workflow) throw Object.assign(new Error("Add a product or workflow image first."),{code:"VALIDATION"});
  const materials = [];
  for (let offset=0; offset<lines.length; offset+=4) {
    const batch = lines.slice(offset,offset+4);
    const images = await estimateProductImages(batch);
    batch.forEach((line,index)=>materials.push({
      caption:line.description || line.name || line.category || "Product",
      category:[line.category,line.subcategory].filter(Boolean).join(" / "),
      bytes:images.find(image=>image.index===index)?.bytes,
    }));
  }
  const project = customer.jobName || customer.name;
  const title = `Vision Board — ${estimate?.title || project}`;
  const pdf = await renderVisionBoard({project,operator:customer.name,materials,workflow});
  const name = `vision-board-${customer.id}-${Date.now()}.pdf`;
  const storageKey = customerPdfKey({customerId:customer.id,fileName:name});
  await writeCustomerObject(storageKey,pdf,{contentType:"application/pdf"});
  try {
    return await createEntry(customer.id,{
      type:"file",kind:"vision_board",status:"Ready",title,name,mimeType:"application/pdf",
      storageKey,sizeBytes:pdf.length,metadata:{
        source:"vision_board_pdf",storage:pdfStorage(storageKey),sourceEstimateId:estimate?.id,
        hasWorkflow:Boolean(workflow),productCount:materials.length,
      },
    },actorId);
  } catch(error) {
    await deleteCustomerObject(storageKey).catch(()=>{});
    throw error;
  }
}
