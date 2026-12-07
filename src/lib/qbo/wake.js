import 'server-only';
import { send } from '@vercel/queue';
import { playgroundContext } from '@/lib/playground/context';

export async function wakeQuickBooksSync() {
  if (process.env.VERCEL_ENV !== 'production' || playgroundContext()?.mode === 'playground') return;
  const now = Date.now();
  const bucketEnd = (Math.floor(now / 5000) + 1) * 5000;
  try {
    await send('quickbooks-sync-wake', {}, {
      idempotencyKey: String(bucketEnd),
      delaySeconds: Math.ceil((bucketEnd - now) / 1000),
    });
  } catch {
    console.error('QuickBooks wake failed. The existing queue check will recover pending jobs.');
  }
}
