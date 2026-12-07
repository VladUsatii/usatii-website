import { mobileData, mobileError } from "@/lib/mobile/response";

export async function timeMobileResponse(request, response) {
  const result = await response;
  const body = await result.json();
  if (result.ok) return mobileData(request, body, { status: result.status });
  const code = result.status === 403 ? "FORBIDDEN" : "TIME_ERROR";
  return mobileError(request, code, typeof body.error === "string" ? body.error : body.message || "Timecard request failed.", { status: result.status });
}
