import { clockLocationError } from "./clock-location";

export function getClockLocation({ signal } = {}) {
  return new Promise((resolve, reject) => {
    const geo = globalThis.navigator?.geolocation;
    if (!geo) return reject(new Error("Location is unavailable on this device."));
    let watchId, settled = false, lastError;
    const finish = (error, location) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      if (watchId !== undefined) geo.clearWatch(watchId);
      signal?.removeEventListener("abort", abort);
      if (error) reject(error); else resolve(location);
    };
    const abort = () => finish(new DOMException("Location request cancelled.", "AbortError"));
    // Browser timeouts can exclude time spent waiting for permission or visibility.
    const deadline = setTimeout(() => finish(new Error(lastError || "Location timed out. Check this site's location permission, then retry.")), 15000);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) return abort();
    const success = ({ coords, timestamp }) => {
      const location = { latitude: coords.latitude, longitude: coords.longitude, accuracyMeters: coords.accuracy, capturedAt: timestamp };
      lastError = clockLocationError(location);
      if (!lastError) finish(null, location);
      else if (!geo.watchPosition) finish(new Error(lastError));
    };
    const failure = error => {
      if (error.code === 1) finish(new Error("Location is blocked. Allow location for this site in your browser and device settings, then retry."));
      else lastError = error.code === 2 ? "Your device could not find its location. Check Location Services and retry." : "Location timed out. Check this site's location permission, then retry.";
    };
    try {
      const options = { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 };
      if (geo.watchPosition) {
        watchId = geo.watchPosition(success, failure, options);
        if (settled) geo.clearWatch(watchId);
      } else geo.getCurrentPosition(success, failure, options);
    } catch (error) { finish(error); }
  });
}
