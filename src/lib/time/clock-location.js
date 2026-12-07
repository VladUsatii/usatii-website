export const CLOCK_LOCATION_MAX_ACCURACY_METERS = 75;
export const CLOCK_LOCATION_MAX_AGE_MS = 60_000;

export function clockLocationError(location, now = Date.now()) {
  if (!location || !Number.isFinite(location.latitude) || Math.abs(location.latitude) > 90 || !Number.isFinite(location.longitude) || Math.abs(location.longitude) > 180) {
    return 'Your location is unavailable. Allow location access and try again.';
  }
  if (!Number.isFinite(location.accuracyMeters) || location.accuracyMeters < 0 || location.accuracyMeters > CLOCK_LOCATION_MAX_ACCURACY_METERS) {
    return 'Your location is not precise enough to clock in or out. Enable precise location, move to a clearer signal, and try again.';
  }
  if (!Number.isFinite(location.capturedAt) || now - location.capturedAt > CLOCK_LOCATION_MAX_AGE_MS || location.capturedAt - now > 5_000) {
    return 'Your location reading has expired. Refresh your location and try again.';
  }
  return null;
}
