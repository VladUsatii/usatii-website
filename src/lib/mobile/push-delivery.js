// APNs collapse IDs only coalesce pending alerts; they do not prevent an
// already-delivered notification from sounding again on an outbox retry.
export async function deliverPendingDevicePushes({ devices, completedDeviceIds = [], onDeviceCompleted, send }) {
  const completed = new Set(completedDeviceIds.map(String));
  const pending = devices.filter((device) => !completed.has(String(device.id)));
  const results = await Promise.all(pending.map(async (device) => {
    try {
      const result = await send(device);
      let reason;
      try { reason = JSON.parse(result.error || "{}").reason; } catch { /* Transport error. */ }
      const terminal = result.statusCode === 410 ||
        (result.statusCode === 400 && ["BadDeviceToken", "DeviceTokenNotForTopic"].includes(reason));
      if ((result.ok || terminal) && onDeviceCompleted) await onDeviceCompleted(String(device.id));
      return { sent: Boolean(result.ok), failed: !result.ok && !terminal };
    } catch {
      return { sent: false, failed: true };
    }
  }));
  return {
    skipped: false,
    attempted: results.length,
    sent: results.filter((result) => result.sent).length,
    failed: results.filter((result) => result.failed).length,
  };
}
