"use client";
import { useEffect, useRef, useState } from "react";
import { InstallerTravelDetector } from "./installer-travel-policy";
import { TravelDetector } from "./travel-detection";

export function useAutoTravel({ enabled, onClock, onMeal, timeType, manualTypeUntil, busy, onSwitch, travelPolicy }) {
  const latest = useRef({ timeType, manualTypeUntil, busy, onSwitch, travelPolicy });
  useEffect(() => { latest.current = { timeType, manualTypeUntil, busy, onSwitch }; });
  const [error, setError] = useState("");
  useEffect(() => {
    if (!enabled || !onClock || onMeal) return;
    if (!navigator.geolocation) return;
    const detector = travelPolicy ? new InstallerTravelDetector(travelPolicy) : new TravelDetector();
    let active = true, sending = false;
    const watch = navigator.geolocation.watchPosition(async position => {
      if (!active || Date.now() - position.timestamp > 45000 || document.visibilityState === "hidden") { detector.reset(); return; }
      setError("");
      const current = latest.current;
      const target = detector.observe({ timestamp: position.timestamp, latitude: position.coords.latitude, longitude: position.coords.longitude, accuracyMeters: position.coords.accuracy, speed: position.coords.speed }, current.timeType || "regular", current.manualTypeUntil ? +new Date(current.manualTypeUntil) : 0);
      if (!target || sending || current.busy) return;
      sending = true;
      try { await current.onSwitch(target,{latitude:position.coords.latitude,longitude:position.coords.longitude,accuracyMeters:position.coords.accuracy}); } finally { sending = false; detector.reset(); }
    }, () => { if (active) { detector.reset(); setError("Allow location access to detect travel time automatically."); } }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
    return () => { active = false; navigator.geolocation.clearWatch(watch); };
  }, [enabled, onClock, onMeal,travelPolicy]);
  return enabled ? error : "";
}
