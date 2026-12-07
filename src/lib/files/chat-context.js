import "server-only";
import { parseFileReferences } from "@/lib/files/references";
import { resolveFile } from "@/lib/files/store";
import { readCustomerObject } from "@/lib/customer-r2";
export async function referencedChatFiles(actor, text) {
  const refs=[...new Set(parseFileReferences(text).map(file=>file.ref))];
  if(refs.length>4)throw Object.assign(new Error("Reference up to four files per message."),{status:400});
  const documents=[],images=[];
  for(const ref of refs){
    const file=await resolveFile(actor,ref);
    const image=/^image\/(jpeg|png|webp)$/.test(file.mimeType);
    const supported=image||["application/pdf","application/vnd.openxmlformats-officedocument.wordprocessingml.document","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet","text/plain","text/csv"].includes(file.mimeType);
    // Unsupported formats stay navigable references without claiming their content was read.
    if(!supported)continue;
    if(file.sizeBytes>(image?6:2)*1024*1024)throw Object.assign(new Error(`${file.name} is too large for chat analysis. Use a file under ${image?6:2} MB.`),{status:400});
    const bytes=await readCustomerObject(file.storageKey),dataUrl=`data:${file.mimeType};base64,${bytes.toString("base64")}`;
    if(image)images.push(dataUrl);else documents.push({name:file.name,mimeType:file.mimeType,dataUrl});
  }
  return {documents,images};
}
