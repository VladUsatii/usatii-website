import { playgroundContext } from "@/lib/playground/context";
import "server-only";
import { hasFileReferences } from "@/lib/files/storage-references";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { CopyObjectCommand, DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@/lib/playground/storage";
import { isDatabasePdf, readDatabasePdf, writeDatabasePdf, deleteDatabasePdf } from "@/lib/customer-pdf-storage";
import { getR2Config, R2ConfigError, getR2BucketName, getR2Client, getR2UploadSigningClient } from "@/lib/r2-storage";

const MAX_BYTES = 100 * 1024 * 1024;
const LOCAL_OBJECT_ROOT = path.join("/tmp", "usatii-customer-objects");
const localObjects = new Set();
const CUSTOMER_FILE_EXTENSIONS = {
  photo: new Set(["jpg", "jpeg", "png", "webp", "gif", "heic", "heif", "tif", "tiff", "bmp", "avif"]),
  job_document: new Set(["pdf", "doc", "docx", "xls", "xlsx", "csv", "txt", "rtf", "odt", "ods", "xml", "json", "zip", "md", "yaml", "yml", "log", "dxf", "dwg", "skp", "ifc"]),
  resource: new Set(["pdf", "doc", "docx", "xls", "xlsx", "csv", "txt", "rtf", "odt", "ods", "xml", "json", "zip", "md", "yaml", "yml", "log", "dxf", "dwg", "skp", "ifc"]),
  presentation: new Set(["ppt", "pptx", "pps", "ppsx", "odp", "pdf", "key"]),
  proposal: new Set(["pdf", "doc", "docx", "xls", "xlsx"]),
  agreement: new Set(["pdf", "doc", "docx"]),
  signatures: new Set(["pdf", "doc", "docx", "jpg", "jpeg", "png"]),
};
function safe(value,fallback="file"){return String(value||"").trim().toLowerCase().replace(/[^a-z0-9._-]+/g,"-").replace(/-+/g,"-").replace(/^-+|-+$/g,"")||fallback;}
function localObjectPath(pathname){const normalized=String(pathname||"").replaceAll("\\","/").split("/").filter((part)=>part&&part!=="."&&part!=="..").join("/");if(!normalized)throw Object.assign(new Error("Invalid local object path."),{code:"VALIDATION"});return path.join(LOCAL_OBJECT_ROOT,normalized);}
function mayUseLocalFallback(error){return playgroundContext()?.mode!=="playground"&&process.env.NODE_ENV!=="production"&&["AccessDenied","InvalidAccessKeyId","SignatureDoesNotMatch"].includes(String(error?.Code||error?.code||error?.name||""));}
export function isLocalCustomerObject(pathname){return playgroundContext()?.mode!=="playground"&&process.env.NODE_ENV!=="production"&&localObjects.has(String(pathname));}
export function customerObjectKey({customerId,fileName,fileId=crypto.randomUUID(),guest=false}){const now=new Date();return `customers/${safe(customerId,"unknown")}/${now.getUTCFullYear()}/${String(now.getUTCMonth()+1).padStart(2,"0")}/${guest?"guest-":""}${fileId}-${safe(fileName,"file.bin")}`;}
export function customerPdfKey(options) {
  const key = customerObjectKey(options);
  try {
    getR2Config();
    return key;
  } catch (error) {
    if (!(error instanceof R2ConfigError)) throw error;
    return `pdf-db/${key}`;
  }
}
export function libraryObjectKey({fileName,fileId=crypto.randomUUID()}){const now=new Date();return `library/${now.getUTCFullYear()}/${String(now.getUTCMonth()+1).padStart(2,"0")}/${fileId}-${safe(fileName,"file.bin")}`;}
export async function presignCustomerUpload({customerId,fileName,contentType,sizeBytes,guest=false}){if(!fileName||!contentType||!Number.isFinite(sizeBytes)||sizeBytes<=0||sizeBytes>MAX_BYTES)throw Object.assign(new Error("Invalid upload request."),{code:"VALIDATION"});const pathname=customerObjectKey({customerId,fileName,guest});const uploadURL=await getSignedUrl(getR2UploadSigningClient(),new PutObjectCommand({Bucket:getR2BucketName(),Key:pathname,ContentType:contentType}),{expiresIn:600});return {pathname,uploadURL,headers:{"Content-Type":contentType}};}
export async function verifyCustomerUpload({pathname,contentType,sizeBytes,customerId}){if(!String(pathname).startsWith(`customers/${safe(customerId,"unknown")}/`))throw Object.assign(new Error("Invalid customer upload path."),{code:"VALIDATION"});const head=await getR2Client().send(new HeadObjectCommand({Bucket:getR2BucketName(),Key:pathname}));if(Number(head.ContentLength)!==Number(sizeBytes))throw Object.assign(new Error("Uploaded file size does not match."),{code:"VALIDATION"});if(head.ContentType&&String(head.ContentType).toLowerCase()!==String(contentType).toLowerCase())throw Object.assign(new Error("Uploaded file type does not match."),{code:"VALIDATION"});return true;}
export function validateCustomerFileType({ fileName, contentType, kind }) {
  const allowed = CUSTOMER_FILE_EXTENSIONS[String(kind || "").toLowerCase()];
  const extension = String(fileName || "").trim().toLowerCase().split(".").pop();
  if (!allowed || !extension || !allowed.has(extension)) throw Object.assign(new Error("This file type is not supported in the selected Customer section."), { code: "VALIDATION" });
  if (kind === "photo" && !String(contentType || "").toLowerCase().startsWith("image/")) throw Object.assign(new Error("Customer photos must use an image content type."), { code: "VALIDATION" });
  return true;
}
export async function presignLibraryUpload({fileName,contentType,sizeBytes}){if(!fileName||!contentType||!Number.isFinite(sizeBytes)||sizeBytes<0||sizeBytes>MAX_BYTES)throw Object.assign(new Error("Invalid upload request."),{code:"VALIDATION"});const pathname=libraryObjectKey({fileName});const uploadURL=await getSignedUrl(getR2UploadSigningClient(),new PutObjectCommand({Bucket:getR2BucketName(),Key:pathname,ContentType:contentType}),{expiresIn:600});return {pathname,uploadURL,headers:{"Content-Type":contentType}};}
export async function verifyLibraryUpload({pathname,contentType,sizeBytes}){if(!String(pathname).startsWith("library/"))throw Object.assign(new Error("Invalid library upload path."),{code:"VALIDATION"});const head=await getR2Client().send(new HeadObjectCommand({Bucket:getR2BucketName(),Key:pathname}));if(Number(head.ContentLength)!==Number(sizeBytes))throw Object.assign(new Error("Uploaded file size does not match."),{code:"VALIDATION"});if(head.ContentType&&String(head.ContentType).toLowerCase()!==String(contentType).toLowerCase())throw Object.assign(new Error("Uploaded file type does not match."),{code:"VALIDATION"});return true;}

export async function reserveStagedLibraryUpload({ uploadId, contentType, sizeBytes, contentMd5 }) {
  const key = `library-staging/${uploadId}`;
  const headers = { "Content-Type": contentType, "Content-Length": String(sizeBytes), "Content-MD5": contentMd5, "If-None-Match": "*" };
  const command = new PutObjectCommand({ Bucket: getR2BucketName(), Key: key, ContentType: contentType, ContentLength: sizeBytes, ContentMD5: contentMd5, IfNoneMatch: "*" });
  const uploadUrl = await getSignedUrl(getR2UploadSigningClient(), command, {
    expiresIn: 600, signableHeaders: new Set(Object.keys(headers).map(name => name.toLowerCase())),
  });
  return { uploadUrl, headers };
}

export async function promoteStagedLibraryUpload({ uploadId, storageKey, contentType, sizeBytes }) {
  const bucket = getR2BucketName(), client = getR2Client(), key = `library-staging/${uploadId}`;
  const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
  if (Number(head.ContentLength) !== sizeBytes || head.ContentType !== contentType || !head.ETag) {
    throw Object.assign(new Error("Uploaded file does not match the reservation."), { code: "VALIDATION" });
  }
  await client.send(new CopyObjectCommand({
    Bucket: bucket, Key: storageKey, CopySource: `${bucket}/${key}`, CopySourceIfMatch: head.ETag,
    MetadataDirective: "REPLACE", ContentType: contentType, ContentDisposition: "attachment",
  }));
}

export async function removeStagedLibraryUpload(uploadId) {
  await getR2Client().send(new DeleteObjectCommand({ Bucket: getR2BucketName(), Key: `library-staging/${uploadId}` }));
}
export async function customerDownloadURL(pathname,{download=false,fileName="file"}={}){return getSignedUrl(getR2Client(),new GetObjectCommand({Bucket:getR2BucketName(),Key:pathname,...(download?{ResponseContentDisposition:`attachment; filename="${safe(fileName,"file").replaceAll('"',"")}"`}:{})}),{expiresIn:300});}
export async function readCustomerObject(pathname){if(isDatabasePdf(pathname))return readDatabasePdf(pathname);if(isLocalCustomerObject(pathname))return readFile(localObjectPath(pathname));try{const response=await getR2Client().send(new GetObjectCommand({Bucket:getR2BucketName(),Key:pathname}));if(!response.Body)throw Object.assign(new Error("The PDF file is unavailable."),{code:"NOT_FOUND"});return Buffer.from(await response.Body.transformToByteArray());}catch(error){if(playgroundContext()?.mode!=="playground"&&process.env.NODE_ENV!=="production")try{const bytes=await readFile(localObjectPath(pathname));localObjects.add(String(pathname));return bytes;}catch{}throw error;}}
export async function writeCustomerObject(pathname,body,{contentType="application/octet-stream"}={}){if(isDatabasePdf(pathname))return writeDatabasePdf(pathname,body);try{await getR2Client().send(new PutObjectCommand({Bucket:getR2BucketName(),Key:pathname,Body:body,ContentType:contentType}));return pathname;}catch(error){if(!mayUseLocalFallback(error))throw error;const destination=localObjectPath(pathname);await mkdir(path.dirname(destination),{recursive:true});await writeFile(destination,body);localObjects.add(String(pathname));return pathname;}}
export async function deleteCustomerObject(pathname,referenceOptions){if(!pathname)return;if(await hasFileReferences(pathname,referenceOptions))return;if(isDatabasePdf(pathname))return deleteDatabasePdf(pathname);if(isLocalCustomerObject(pathname)){await unlink(localObjectPath(pathname)).catch(()=>{});localObjects.delete(String(pathname));return;}await getR2Client().send(new DeleteObjectCommand({Bucket:getR2BucketName(),Key:pathname}));}
