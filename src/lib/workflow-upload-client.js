import { trackedUpload } from "@/lib/files/upload-client";
export async function uploadWorkFlowFile({ api, path, file, columnId, revision, destination = "Work Flow" }) {
  if (!file?.size || file.size > 25 * 1024 * 1024) throw new Error("Choose a non-empty file up to 25MB.");
  return trackedUpload(file, async ({ signal, transfer }) => {
  const headers = revision ? { "If-Match": `"${revision}"` } : {};
  const prepared = await api(path, { method: "POST", signal, headers, body: JSON.stringify({ action: "presign", fileName: file.name, contentType: file.type || "application/octet-stream", sizeBytes: file.size, ...(columnId ? { columnId } : {}) }) });
  await transfer(prepared.data.uploadURL, prepared.data.headers);
  const result = await api(path, { method: "POST", signal, headers, body: JSON.stringify({ action: "complete", token: prepared.data.token }) });
  const itemId = /targets\/item\/([^/]+)/.exec(path)?.[1];
  if (itemId) window.dispatchEvent(new CustomEvent("work-flow:files-changed", {detail:{itemId}}));
  return result;
  }, { destination });
}
