"use client";
import { sendFile } from "@/lib/files/transport";
export { sendFile } from "@/lib/files/transport";
let snapshot = [];
const listeners = new Set();
const publish = () => { for (const listener of listeners) listener(); };
const update = (id, patch) => { snapshot = snapshot.map(task => task.id === id ? { ...task, ...patch } : task); publish(); };
export const uploadStore = {
  subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  getSnapshot: () => snapshot,
  getServerSnapshot: () => EMPTY,
  dismiss(id) { const task = snapshot.find(task => task.id === id); if (task?.state === "uploading" || task?.state === "saving") return; if (task?.preview) URL.revokeObjectURL(task.preview); snapshot = snapshot.filter(task => task.id !== id); publish(); },
};
const EMPTY = [];

export async function trackedUpload(file, task, { destination = "Files", author = "You", target = null } = {}) {
  const id = crypto.randomUUID();
  const run = async () => {
    const controller = new AbortController();
    update(id, { state: "uploading", progress: 0, loaded: 0, error: "", cancel: () => controller.abort() });
    try {
      const result = await task({ signal: controller.signal, progress: (loaded,total) => update(id,{loaded,progress:Math.min(100,Math.round(loaded/total*100))}), transfer: async (url, headers, method = "PUT", body = file) => {
        const response = await sendFile(url, file, { headers, method, body, signal: controller.signal, onProgress: (loaded, total) => update(id, { loaded, progress: Math.min(100, Math.round(loaded / total * 100)) }) });
        update(id, { state: "saving" });
        return response;
      } });
      window.dispatchEvent(new CustomEvent("files:uploaded", { detail: { destination, target, result } }));
      update(id, { state: "complete", progress: 100, loaded: file.size, cancel: null });
      setTimeout(() => uploadStore.dismiss(id), 8000);
      return result;
    } catch (error) {
      update(id, { state: error.name === "AbortError" ? "cancelled" : "failed", error: error.name === "AbortError" ? "Upload cancelled" : error.message, cancel: null });
      throw error;
    }
  };
  snapshot = [...snapshot, { id, startedAt: new Date().toISOString(), name: file.name, type: file.type, size: file.size, loaded: 0, progress: 0, state: "uploading", destination, author, preview: file.type?.startsWith("image/") ? URL.createObjectURL(file) : null, retry: () => run().catch(() => {}) }];
  publish();
  if (file.type === "application/pdf" && file.size <= 25 * 1024 * 1024) {
    (async () => {
      let document;
      try {
        const pdf = await import("pdfjs-dist/build/pdf.mjs");
        pdf.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        document = await pdf.getDocument({data:new Uint8Array(await file.arrayBuffer())}).promise;
        const page = await document.getPage(1), viewport = page.getViewport({scale:0.25}), canvas = window.document.createElement("canvas");
        canvas.width=viewport.width; canvas.height=viewport.height;
        await page.render({canvasContext:canvas.getContext("2d"),viewport}).promise;
        const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
        if(blob && snapshot.some(task=>task.id===id)) update(id,{preview:URL.createObjectURL(blob)});
      } catch { /* Keep the file extension fallback when a thumbnail cannot be rendered. */ }
      finally { await document?.destroy(); }
    })();
  }
  return run();
}
