"use client";

import { trackedUpload } from "@/lib/files/upload-client";
import { upload } from "@vercel/blob/client";

function safeName(value) {
  return String(value || "file.bin").trim().toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "") || "file.bin";
}

export async function directBlobUpload(file, scope) {
  return trackedUpload(file,async({signal,progress,transfer})=>{
  const pathname = `${scope}/${Date.now()}-${safeName(file?.name)}`;
  // The server renders this marker only for an authenticated Playground page.
  // Company uploads keep the original SDK path without another API dependency.
  if (typeof document !== "undefined" && document.querySelector('[data-rebuildit-workspace="playground"]')) {
    const form = new FormData(); form.set("file", file); form.set("scope", scope); form.set("pathname", pathname);
    const response = await transfer("/api/uploads/blob",{},"POST",form);
    const payload = JSON.parse(response.responseText);
    if (response.status < 200 || response.status >= 300) throw new Error(payload.error || "Unable to upload file.");
    return payload.blob;
  }
  const blob = await upload(pathname, file, {
    abortSignal: signal,
    onUploadProgress: ({loaded,total})=>progress(loaded,total),
    access: "public",
    handleUploadUrl: "/api/uploads/blob",
    clientPayload: JSON.stringify({ scope }),
    contentType: file?.type || "application/octet-stream",
    multipart: Number(file?.size || 0) > 5 * 1024 * 1024,
  });
  return {
    url: blob.url,
    downloadUrl: blob.downloadUrl,
    pathname: blob.pathname,
    contentType: blob.contentType || file?.type || "application/octet-stream",
    name: String(file?.name || "file.bin"),
    size: Number(file?.size || 0),
    uploadedAt: new Date().toISOString(),
  };
  },{destination:scope === "inventory" ? "Inventory" : "Files"});
}

export async function deleteDirectBlobUpload(pathname, scope) {
  if (!pathname) return;
  const response = await fetch("/api/uploads/blob", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pathname, scope }),
  });
  if (!response.ok) throw new Error("Unable to remove uploaded file.");
}
