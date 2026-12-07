export function readIntuitTid(response) {
  const headers = response?.headers;
  if (!headers || typeof headers.get !== "function") return "";
  return String(headers.get("intuit_tid") || headers.get("intuit-tid") || headers.get("Intuit-Tid") || "").trim();
}

export function createQboRequestError({
  message,
  response,
  payload = {},
  endpoint = "",
  operation = "",
  code = "QBO_REQUEST_FAILED",
} = {}) {
  const error = new Error(message || "QuickBooks request failed.");
  error.code = code;
  error.status = response?.status || null;
  error.statusText = response?.statusText || "";
  error.intuitTid = readIntuitTid(response);
  error.endpoint = endpoint;
  error.operation = operation;
  error.quickBooksPayload = payload;
  return error;
}

export function qboErrorMetadata(error, fallbackMessage = "QuickBooks request failed.") {
  const metadata = {
    message: String(error?.message || fallbackMessage).slice(0, 500),
  };
  if (error?.intuitTid) metadata.intuit_tid = String(error.intuitTid).slice(0, 128);
  if (error?.status) metadata.status = Number(error.status);
  if (error?.statusText) metadata.statusText = String(error.statusText).slice(0, 128);
  if (error?.endpoint) metadata.endpoint = String(error.endpoint).slice(0, 300);
  if (error?.operation) metadata.operation = String(error.operation).slice(0, 128);
  if (error?.code) metadata.code = String(error.code).slice(0, 128);
  return metadata;
}
