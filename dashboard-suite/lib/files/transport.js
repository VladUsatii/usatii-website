"use client";
// XMLHttpRequest exposes actual bytes sent; fetch does not provide upload progress.
export function sendFile(url, file, { headers = {}, method = "PUT", body = file, signal, onProgress = () => {} } = {}) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(method, url);
    Object.entries(headers || {}).forEach(([key, value]) => request.setRequestHeader(key, value));
    const abort = () => request.abort();
    const cleanup = () => signal?.removeEventListener("abort", abort);
    request.upload.onprogress = event => { if (event.lengthComputable) onProgress(event.loaded, event.total); };
    request.onload = () => { cleanup(); if (request.status >= 200 && request.status < 300) { onProgress(file.size, file.size); resolve(request); } else reject(new Error(`Storage rejected the upload (${request.status}). Please retry.`)); };
    request.onerror = () => { cleanup(); reject(new Error("The upload connection was interrupted. Check your connection and retry.")); };
    request.onabort = () => { cleanup(); reject(new DOMException("Upload cancelled", "AbortError")); };
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) { cleanup(); reject(new DOMException("Upload cancelled", "AbortError")); return; }
    request.send(body);
  });
}

