import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { ingestProviderRuntimeEvents } from "@/lib/communications/callOrchestrator";
import { ingestProviderEvents } from "@/lib/communications/store";

function isWebhookAuthorized(request) {
  const expectedSecret = String(process.env.COMMUNICATIONS_WEBHOOK_SECRET || "").trim();
  if (!expectedSecret) {
    return process.env.NODE_ENV !== "production";
  }

  const provided = String(
    request.headers.get("x-communications-secret")
      || request.nextUrl.searchParams.get("secret")
      || "",
  ).trim();
  return Boolean(provided && provided === expectedSecret);
}

function objectFromSearchParams(params) {
  return Object.fromEntries(
    [...params.entries()].filter(([key]) => key !== "provider" && key !== "secret"),
  );
}

async function readWebhookPayload(request) {
  const contentType = String(request.headers.get("content-type") || "").toLowerCase();
  if (request.method === "GET") {
    return objectFromSearchParams(request.nextUrl.searchParams);
  }

  try {
    if (contentType.includes("application/json")) {
      return await request.json();
    }

    if (contentType.includes("application/x-www-form-urlencoded")) {
      const text = await request.text();
      const params = new URLSearchParams(text);
      return objectFromSearchParams(params);
    }

    const text = await request.text();
    if (!text) {
      return objectFromSearchParams(request.nextUrl.searchParams);
    }

    try {
      return JSON.parse(text);
    } catch {
      const params = new URLSearchParams(text);
      const formPayload = objectFromSearchParams(params);
      return Object.keys(formPayload).length > 0 ? formPayload : objectFromSearchParams(request.nextUrl.searchParams);
    }
  } catch {
    return null;
  }
}

async function handleWebhookRequest(request) {
  if (!isWebhookAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized webhook." }, { status: 401 });
  }

  const payload = await readWebhookPayload(request);
  if (payload == null) {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const providerHint = String(
    request.nextUrl.searchParams.get("provider")
      || request.headers.get("x-communications-provider")
      || payload?.provider
      || payload?.providerName
      || "",
  ).trim();

  try {
    const result = await ingestProviderEvents({
      payload: payload || {},
      providerName: providerHint,
      actorUserId: null,
    });
    let runtime = null;
    try {
      runtime = await ingestProviderRuntimeEvents({
        payload: payload || {},
        providerName: providerHint,
      });
    } catch (error) {
      runtime = {
        ok: false,
        error: String(error?.message || "Unable to process live call runtime event."),
      };
    }
    return NextResponse.json({
      ok: true,
      result,
      runtime,
    });
  } catch (error) {
    return NextResponse.json({ error: String(error?.message || "Unable to process webhook event.") }, { status: 500 });
  }
}

export const GET = withApiMetrics("dashboard_communications_provider_webhook_get", handleWebhookRequest);
export const POST = withApiMetrics("dashboard_communications_provider_webhook_post", handleWebhookRequest);
