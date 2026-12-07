import { distanceMeters } from "./clock-engine";

// Vehicle-speed movement for 30s starts travel; 3min below walking speed ends
// it. A five-minute manual override is also enforced by the server.
export class TravelDetector {
  previous = null;
  candidate = null;
  since = null;
  reset() { this.previous = null; this.candidate = null; this.since = null; }
  observe(sample, currentType, manualUntil = 0) {
    const now = Number(sample.timestamp);
    if (!Number.isFinite(now) || !Number.isFinite(sample.accuracyMeters) || sample.accuracyMeters > 75 || sample.accuracyMeters < 0 || now < manualUntil) { this.reset(); return null; }
    const previous = this.previous;
    this.previous = sample;
    if (previous && (now <= previous.timestamp || now - previous.timestamp > 45000)) { this.candidate = null; this.since = null; }
    let speed = sample.speed;
    if (!Number.isFinite(speed) || speed < 0) {
      if (!previous || now <= previous.timestamp || now - previous.timestamp > 45000) return null;
      const distance = distanceMeters(previous.latitude, previous.longitude, sample.latitude, sample.longitude);
      if (distance == null) return null;
      const uncertainty = Math.max(previous.accuracyMeters, sample.accuracyMeters);
      speed = distance <= uncertainty ? 0 : distance / ((now - previous.timestamp) / 1000);
    }
    const target = speed >= 4.5 && speed <= 60 ? "travel" : speed >= 0 && speed <= 1 ? "regular" : null;
    if (!target || target === currentType) { this.candidate = null; this.since = null; return null; }
    if (target !== this.candidate) { this.candidate = target; this.since = now; return null; }
    return now - this.since >= (target === "travel" ? 30000 : 180000) ? target : null;
  }
}
