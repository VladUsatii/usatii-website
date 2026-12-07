import 'server-only';
import { send } from '@vercel/queue';
import { playgroundContext } from '@/lib/playground/context';

export const importWakeTopic = 'work-flow-import-wake';

export function usesImportWakeQueue() {
  return process.env.VERCEL_ENV === 'production' && playgroundContext()?.mode !== 'playground';
}

export async function wakeWorkFlowImports(delaySeconds = 0) {
  if (!usesImportWakeQueue()) return;
  // Coalesce bursts and deliver after the bucket closes so every producer's
  // committed rows are visible to the consumer.
  const now = Date.now();
  const due = (Math.floor((now + delaySeconds * 1000) / 5000) + 1) * 5000;
  try {
    await send(importWakeTopic, {}, {
      delaySeconds: Math.ceil((due - now) / 1000),
      idempotencyKey: String(due),
      retentionSeconds: 172800,
    });
  } catch {
    // The import and webhook receipt are already durable in Postgres.
    console.error('Work Flow import wake failed. Scheduled recovery will check for work.');
  }
}
