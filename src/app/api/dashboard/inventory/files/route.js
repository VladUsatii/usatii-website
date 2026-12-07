import { playgroundContext } from "@/lib/playground/context";
import { put as putBlob } from "@/lib/blob-storage";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getInventoryRouteContext } from "@/lib/inventory-route";

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

function sanitizeFileName(fileName) {
  const normalized = String(fileName || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");

  return normalized || "file.bin";
}

async function uploadToVercelBlob(file) {
  if (playgroundContext()?.mode === "playground") {
    const pathname = `inventory/${crypto.randomUUID()}-${file.name}`;
    const blob = await putBlob(pathname,file,{contentType:file.type});
    return {...blob,name:file.name,fileName:file.name,sizeBytes:file.size,uploadedAt:new Date().toISOString()};
  }
  const token = String(process.env.BLOB_READ_WRITE_TOKEN || "").trim();
  if (!token) {
    const error = new Error("Blob storage is not configured.");
    error.code = "BLOB_NOT_CONFIGURED";
    throw error;
  }

  const safeName = sanitizeFileName(file.name);
  const pathname = `inventory/${Date.now()}-${Math.random().toString(36).slice(2, 10)}-${safeName}`;

  const response = await fetch(`https://blob.vercel-storage.com/${pathname}`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "x-content-type": file.type || "application/octet-stream",
      "x-add-random-suffix": "1",
    },
    body: file,
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(String(payload?.error || "Unable to upload file."));
    error.code = "BLOB_UPLOAD_FAILED";
    throw error;
  }

  const url = String(payload?.url || payload?.downloadUrl || "").trim();
  if (!url) {
    const error = new Error("Blob upload did not return a URL.");
    error.code = "BLOB_UPLOAD_FAILED";
    throw error;
  }

  return {
    url,
    pathname: String(payload?.pathname || pathname),
    contentType: String(payload?.contentType || file.type || "application/octet-stream"),
    name: String(file.name || safeName),
    size: Number(file.size || 0),
    uploadedAt: new Date().toISOString(),
  };
}

async function postHandler(request) {
  const { session, permissions } = await getInventoryRouteContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!permissions.canProcess) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid upload payload." }, { status: 400 });
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "A file is required." }, { status: 400 });
  }

  if (!file.size || file.size <= 0) {
    return NextResponse.json({ error: "File is empty." }, { status: 400 });
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json({ error: "File exceeds the 15MB limit." }, { status: 400 });
  }

  try {
    const uploaded = await uploadToVercelBlob(file);
    return NextResponse.json({
      ok: true,
      file: uploaded,
    });
  } catch (error) {
    if (String(error?.code || "") === "BLOB_NOT_CONFIGURED") {
      return NextResponse.json(
        { error: "Inventory photo uploads are unavailable until BLOB_READ_WRITE_TOKEN is configured." },
        { status: 503 },
      );
    }

    return NextResponse.json({ error: "Unable to upload inventory file." }, { status: 500 });
  }
}

const aclOriginalPOST = withApiMetrics("dashboard_inventory_file_post", postHandler);

export const POST = withPageAcl("/api/dashboard/inventory/files", "POST", aclOriginalPOST);
