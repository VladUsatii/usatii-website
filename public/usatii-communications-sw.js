self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }

  const title = payload.title || "Incoming USATII call";
  const body = payload.body || "Open the dashboard to answer.";
  const callSessionId = payload.callSessionId || "";
  const targetUrl = payload.url || `/dashboard?tab=communications${callSessionId ? `&callSessionId=${encodeURIComponent(callSessionId)}` : ""}`;

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag: callSessionId ? `rebuildit-call-${callSessionId}` : "rebuildit-call",
      renotify: true,
      requireInteraction: true,
      icon: "/favicon.ico",
      badge: "/favicon.ico",
      data: {
        ...payload,
        url: targetUrl,
      },
      actions: [
        { action: "open", title: "Open" },
      ],
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification?.data?.url || "/dashboard?tab=communications";
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find((client) => client.url.includes("/dashboard"));
    if (existing) {
      await existing.focus();
      return existing.navigate(targetUrl);
    }
    return self.clients.openWindow(targetUrl);
  })());
});
