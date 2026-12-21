import type { PlayerCoords } from '../../shared/gameTypes';

export type SignalQuality = 'strong' | 'fair' | 'weak' | 'offline';

export function getSignalQuality(connected: boolean, latencyMs: number | null): {
  quality: SignalQuality;
  label: string;
  colorClass: string;
} {
  if (!connected) {
    return { quality: 'offline', label: 'Offline', colorClass: 'text-red-400' };
  }
  if (latencyMs === null) {
    return { quality: 'fair', label: 'In-Room', colorClass: 'text-slate-300' };
  }
  if (latencyMs < 110) {
    return { quality: 'strong', label: 'Strong', colorClass: 'text-emerald-400' };
  }
  if (latencyMs < 260) {
    return { quality: 'fair', label: 'Fair', colorClass: 'text-amber-400' };
  }
  return { quality: 'weak', label: 'Weak', colorClass: 'text-red-400' };
}

/**
 * Computes approximate great-circle distance between two coarse browser GPS fixes.
 * Browser GPS is only approximate (typically 3m-25m outdoors) and cannot determine
 * exact 3D facing angle or separate two players standing side-by-side.
 */
export function computeDistanceMeters(a: PlayerCoords | null, b: PlayerCoords | null): number | null {
  if (!a || !b) return null;
  const maxAgeMs = 120_000;
  const now = Date.now();
  if (now - a.updatedAt > maxAgeMs || now - b.updatedAt > maxAgeMs) return null;

  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return Math.round(2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)));
}

export function formatDistanceLabel(meters: number | null): string | null {
  if (meters === null) return null;
  if (meters < 1000) return `~${meters}m`;
  return `~${(meters / 1000).toFixed(1)}km`;
}
