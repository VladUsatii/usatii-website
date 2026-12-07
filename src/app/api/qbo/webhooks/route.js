import { createHmac } from "node:crypto";
import { after, NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { QBO_CDC_ENTITY_TYPES, QBO_CORE_ENTITY_TYPES } from "@/lib/qbo/constants";
import { timingSafeStringEqual } from "@/lib/qbo/crypto";
import { getQboOAuthConfig } from "@/lib/qbo/oauth";
import { enqueueQboCloudEvents, createQboSyncRun, recordQboWebhookPayload } from "@/lib/qbo/store";
import { wakeQuickBooksSync } from "@/lib/qbo/wake";

function verifySignature({ rawBody, signature, verifierToken }) {
  if (!signature || !verifierToken) return false;
  const digest = createHmac("sha256", verifierToken).update(rawBody).digest("base64");
  return timingSafeStringEqual(digest, signature);
}

async function postHandler(request) {
  const rawBody = await request.text();
  const signature = String(request.headers.get("intuit-signature") || "").trim();
  const config = getQboOAuthConfig();
  const signatureValid = verifySignature({
    rawBody,
    signature,
    verifierToken: config.webhookVerifierToken,
  });

  if (!signatureValid) {
    return NextResponse.json({ ok: false, error: "Invalid QuickBooks webhook signature." }, { status: 401 });
  }

  let payload;
  try {
    payload = JSON.parse(rawBody || "{}");
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid QuickBooks webhook payload." }, { status: 400 });
  }
  if (Array.isArray(payload)) {
    const valid = payload.every(event => event?.specversion === "1.0" && event.id &&
      event.intuitaccountid && /^qbo\.[^.]+\.[^.]+\.v\d+$/i.test(event.type) &&
      Number.isFinite(Date.parse(event.time)));
    if (!valid) return NextResponse.json({ error: "Invalid QuickBooks CloudEvent." }, { status: 400 });
    const { accepted, queued } = await enqueueQboCloudEvents(payload);
    if (queued && process.env.VERCEL_ENV === "production") after(wakeQuickBooksSync);
    return NextResponse.json({ ok: true, accepted });
  }
  if (!Array.isArray(payload?.eventNotifications)) {
    return NextResponse.json({ error: "Unknown QuickBooks notification format." }, { status: 400 });
  }
  const events = await recordQboWebhookPayload({ payload, signatureValid });
  const eventsByRealm = events.reduce((groups, event) => {
    if (!event.realm_id) return groups;
    const current = groups.get(event.realm_id) || [];
    current.push(event);
    groups.set(event.realm_id, current);
    return groups;
  }, new Map());
  const queuedRuns = await Promise.all(
    Array.from(eventsByRealm.entries()).flatMap(([realmId, realmEvents]) => {
      const entityTypes = [...new Set(realmEvents.map((event) => event.entity_type).filter(Boolean))];
      const cdcEntityTypes = entityTypes.filter((entityType) => QBO_CDC_ENTITY_TYPES.includes(entityType));
      const importEntityTypes = entityTypes.filter(
        (entityType) => QBO_CORE_ENTITY_TYPES.includes(entityType) && !QBO_CDC_ENTITY_TYPES.includes(entityType),
      );
      const eventTimes = realmEvents
        .map((event) => event.event_time)
        .filter(Boolean)
        .map((value) => new Date(value).getTime())
        .filter((value) => !Number.isNaN(value));
      const changedSince = eventTimes.length
        ? new Date(Math.min(...eventTimes)).toISOString()
        : new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const runs = [];
      if (cdcEntityTypes.length) {
        runs.push(createQboSyncRun({
          realmId,
          jobType: "qbo.webhookIngest",
          status: "pending",
          entityTypes: cdcEntityTypes,
          source: "webhook",
          metadata: { eventCount: realmEvents.length, entityTypes: cdcEntityTypes, changedSince },
        }));
      }
      if (importEntityTypes.length) {
        runs.push(createQboSyncRun({
          realmId,
          jobType: "qbo.entityImport",
          status: "pending",
          entityTypes: importEntityTypes,
          source: "webhook",
          metadata: { eventCount: realmEvents.length, entityTypes: importEntityTypes, maxPages: 50 },
        }));
      }
      return runs;
    }),
  );

  if (queuedRuns.length && process.env.VERCEL_ENV === "production") after(wakeQuickBooksSync);
  return NextResponse.json({ ok: true, accepted: events.length });
}

export const POST = withApiMetrics("qbo_webhooks_post", postHandler);
