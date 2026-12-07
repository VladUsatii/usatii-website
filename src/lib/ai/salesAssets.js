import "server-only";

import { randomUUID } from "node:crypto";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { createAiSalesPhoto, getAiSalesPhotoForUser, removeAiSalesPhotosForUser } from "@/lib/ai/store";
import { getR2BucketName, getR2Client } from "@/lib/r2-storage";

function decodeImage(value) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(String(value || ""));
  if (!match) return null;
  const bytes = Buffer.from(match[2], "base64");
  if (!bytes.length || bytes.length > 15 * 1024 * 1024) return null;
  return { bytes, mimeType: match[1].toLowerCase(), extension: match[1].split("/")[1].replace("jpeg", "jpg") };
}

export async function persistAiSalesSourcePhotos({ user, conversationId, images = [] } = {}) {
  const results = [];
  try {
    for (const value of images.slice(0, 4)) {
      const image = decodeImage(value);
      if (!image) throw new Error("An attached photo was invalid or too large.");
      const storageKey = `ai-sales/${String(user?.id || "unknown").replace(/[^a-zA-Z0-9_-]/g, "_")}/${conversationId}/before-${randomUUID()}.${image.extension}`;
      await getR2Client().send(new PutObjectCommand({ Bucket: getR2BucketName(), Key: storageKey, Body: image.bytes, ContentType: image.mimeType, CacheControl: "private, max-age=3600" }));
      let photo;
      try {
        photo = await createAiSalesPhoto({ user, conversationId, storageKey, mimeType: image.mimeType, sizeBytes: image.bytes.length });
      } catch (error) {
        await getR2Client().send(new DeleteObjectCommand({ Bucket: getR2BucketName(), Key: storageKey })).catch(() => null);
        throw error;
      }
      results.push({ id: photo.id, type: "sales_before_photo", mimeType: photo.mimeType, url: photo.url, conceptual: false });
    }
  } catch (error) {
    await removeAiSalesPhotos({ user, conversationId, photoIds: results.map((photo)=>photo.id) });
    throw error;
  }
  return results;
}

export async function removeAiSalesPhotos({user,conversationId,photoIds=[]}={}){
  const deleted=await removeAiSalesPhotosForUser({user,conversationId,photoIds});
  await deletePrunedAiSalesPhotos(deleted);
}

export async function loadAiRunPhotoDataUrls({user,conversationId,photoIds=[]}={}){
  const urls=[];
  for(const photoId of photoIds.slice(0,4)){
    const photo=await getAiSalesPhotoForUser({user,photoId});
    if(!photo||photo.conversationId!==String(conversationId))throw Object.assign(new Error("An attached photo is no longer available."),{code:"AI_PHOTO_UNAVAILABLE"});
    let object;
    try{object=await getR2Client().send(new GetObjectCommand({Bucket:getR2BucketName(),Key:photo.storageKey}));}
    catch(error){
      if(["NoSuchKey","NotFound"].includes(error?.name)||error?.$metadata?.httpStatusCode===404)throw Object.assign(new Error("An attached photo is no longer available."),{code:"AI_PHOTO_UNAVAILABLE"});
      throw error;
    }
    if(!object.Body)throw Object.assign(new Error("An attached photo could not be read."),{code:"AI_PHOTO_UNAVAILABLE"});
    const bytes=Buffer.from(await object.Body.transformToByteArray());
    if(!bytes.length||bytes.length>15*1024*1024)throw Object.assign(new Error("An attached photo is empty or too large."),{code:"AI_PHOTO_UNAVAILABLE"});
    urls.push(`data:${photo.mimeType};base64,${bytes.toString("base64")}`);
  }
  return urls;
}

export async function deletePrunedAiSalesPhotos(photos=[]) {
  await Promise.all((Array.isArray(photos)?photos:[]).map((photo)=>photo?.storageKey?getR2Client().send(new DeleteObjectCommand({Bucket:getR2BucketName(),Key:photo.storageKey})).catch(()=>null):null));
}
