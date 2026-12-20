import { useCallback, useEffect, useRef, useState } from 'react';
import type { FogBeacon } from '../types/clearpath';

export type GpsStatus =
  | 'idle'
  | 'watching'
  | 'simulated'
  | 'denied'
  | 'unsupported';

export interface BeaconWithCoords extends FogBeacon {
  lat?: number | null;
  lng?: number | null;
}

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface NearestBeaconResult {
  beacon: BeaconWithCoords;
  distanceKm: number;
  resolvedLat: number;
  resolvedLng: number;
}

export interface UseGpsTelemetryOptions {
  safeSpeedKmh: number;
  soundEnabled?: boolean;
  /** Optional declarative toggle to start/stop live GPS watching. */
  enabled?: boolean;
}

export interface UseGpsTelemetryReturn {
  /** Active speed in km/h (simulated speed takes precedence over live GPS). */
  speedKmh: number | null;
  /** Raw live GPS speed in km/h from navigator.geolocation, if available. */
  gpsSpeedKmh: number | null;
  /** Desktop demo simulated speed in km/h, or null when inactive. */
  simulatedSpeedKmh: number | null;
  setSimulatedSpeedKmh: (speed: number | null) => void;
  lat: number | null;
  lng: number | null;
  accuracyM: number | null;
  headingDeg: number | null;
  status: GpsStatus;
  errorMessage: string | null;
  isOverspeeding: boolean;
  overspeedDeltaKmh: number;
  isWatching: boolean;
  startWatching: () => void;
  stopWatching: () => void;
  toggleWatching: () => void;
  /** Optional helper for desktop demos to place the simulated GPS marker. */
  setSimulatedPosition: (lat: number, lng: number) => void;
}

const EARTH_RADIUS_KM = 6371.0;
const CHIME_COOLDOWN_MS = 8000;

/**
 * Default midpoint coordinates for North India winter fog corridors.
 * Mirrors backend/aws_services/beacon_store.py CORRIDOR_MIDPOINTS.
 */
export const CORRIDOR_MIDPOINTS: ReadonlyArray<{
  keywords: readonly string[];
  coords: Coordinates;
}> = [
  {
    keywords: ['yamuna', 'jewar', 'noida -> agra', 'noida-agra'],
    coords: { lat: 28.208, lng: 77.595 },
  },
  {
    keywords: ['meerut', 'ghaziabad', 'hindon', 'dme'],
    coords: { lat: 28.641, lng: 77.367 },
  },
  {
    keywords: ['ambala'],
    coords: { lat: 30.3752, lng: 76.7821 },
  },
  {
    keywords: ['sonipat', 'karnal', 'nh-44', 'nh44', 'panipat'],
    coords: { lat: 29.0588, lng: 77.088 },
  },
  {
    keywords: ['agra-lucknow', 'agra–lucknow', 'lucknow', 'etawah', 'kannauj'],
    coords: { lat: 27.0238, lng: 79.051 },
  },
  {
    keywords: ['eastern peripheral', 'epe', 'kundli', 'palwal'],
    coords: { lat: 28.815, lng: 77.45 },
  },
];

/**
 * Great-circle Haversine distance in kilometers between two WGS84 points.
 */
export function distanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const rLat1 = toRad(lat1);
  const rLat2 = toRad(lat2);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(rLat1) *
      Math.cos(rLat2) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_KM * c;
}

/**
 * Resolves a beacon's coordinates using explicit lat/lng when present,
 * falling back to known Indian winter fog corridor midpoints.
 */
export function resolveBeaconCoordinates(
  beacon: Pick<BeaconWithCoords, 'corridor' | 'lat' | 'lng'>,
): Coordinates | null {
  if (
    typeof beacon.lat === 'number' &&
    Number.isFinite(beacon.lat) &&
    typeof beacon.lng === 'number' &&
    Number.isFinite(beacon.lng)
  ) {
    return { lat: beacon.lat, lng: beacon.lng };
  }

  const lower = (beacon.corridor || '').toLowerCase();
  for (const entry of CORRIDOR_MIDPOINTS) {
    if (entry.keywords.some((kw) => lower.includes(kw))) {
      return entry.coords;
    }
  }
  return null;
}

/**
 * Finds the closest active FogBeacon to a given (lat, lng) coordinate.
 */
export function findNearestBeacon(
  lat: number,
  lng: number,
  beacons: readonly BeaconWithCoords[],
): NearestBeaconResult | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || beacons.length === 0) {
    return null;
  }

  let nearest: NearestBeaconResult | null = null;
  for (const beacon of beacons) {
    const coords = resolveBeaconCoordinates(beacon);
    if (!coords) continue;
    const dist = distanceKm(lat, lng, coords.lat, coords.lng);
    if (!nearest || dist < nearest.distanceKm) {
      nearest = {
        beacon,
        distanceKm: dist,
        resolvedLat: coords.lat,
        resolvedLng: coords.lng,
      };
    }
  }

  return nearest;
}

/**
 * Plays a subtle, non-annoying two-tone cockpit warning chime via Web Audio API.
 */
function playOverspeedChime(audioCtxRef: { current: AudioContext | null }): void {
  if (typeof window === 'undefined') return;

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return;

  try {
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      audioCtxRef.current = new AudioCtx();
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;

    const scheduleTone = (
      freqHz: number,
      startOffset: number,
      durationSec: number,
      peakGain: number,
    ) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqHz, now + startOffset);

      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(
        peakGain,
        now + startOffset + 0.025,
      );
      gain.gain.exponentialRampToValueAtTime(
        0.0001,
        now + startOffset + durationSec,
      );

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now + startOffset);
      osc.stop(now + startOffset + durationSec + 0.02);
    };

    // Soft descending cockpit chime (D5 -> A4)
    scheduleTone(587.33, 0, 0.16, 0.065);
    scheduleTone(440.0, 0.17, 0.22, 0.055);
  } catch {
    // Gracefully ignore autoplay or Web Audio restrictions
  }
}

export function useGpsTelemetry(
  options: UseGpsTelemetryOptions,
): UseGpsTelemetryReturn {
  const { safeSpeedKmh, soundEnabled = true, enabled } = options;

  const [isWatching, setIsWatching] = useState<boolean>(Boolean(enabled));
  const [gpsStatus, setGpsStatus] = useState<Exclude<GpsStatus, 'simulated'>>(
    () => {
      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        return 'unsupported';
      }
      return 'idle';
    },
  );
  const [gpsSpeedKmh, setGpsSpeedKmh] = useState<number | null>(null);
  const [simulatedSpeedKmh, setSimulatedSpeedKmhState] = useState<number | null>(
    null,
  );
  const [lat, setLat] = useState<number | null>(null);
  const [lng, setLng] = useState<number | null>(null);
  const [accuracyM, setAccuracyM] = useState<number | null>(null);
  const [headingDeg, setHeadingDeg] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastChimeAtRef = useRef<number>(0);

  // Sync declarative `enabled` prop if the caller provides one
  useEffect(() => {
    if (typeof enabled === 'boolean') {
      setIsWatching(enabled);
    }
  }, [enabled]);

  const stopWatching = useCallback(() => {
    if (
      watchIdRef.current !== null &&
      typeof navigator !== 'undefined' &&
      'geolocation' in navigator
    ) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setIsWatching(false);
    setGpsStatus((prev) => (prev === 'unsupported' ? prev : 'idle'));
  }, []);

  const startWatching = useCallback(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGpsStatus('unsupported');
      setErrorMessage('Geolocation is not supported in this browser.');
      setIsWatching(false);
      return;
    }
    setErrorMessage(null);
    setIsWatching(true);
  }, []);

  const toggleWatching = useCallback(() => {
    if (isWatching) {
      stopWatching();
    } else {
      startWatching();
    }
  }, [isWatching, startWatching, stopWatching]);

  const setSimulatedSpeedKmh = useCallback((speed: number | null) => {
    if (speed === null || !Number.isFinite(speed)) {
      setSimulatedSpeedKmhState(null);
      return;
    }
    const clamped = Math.max(0, Math.min(180, Math.round(speed)));
    setSimulatedSpeedKmhState(clamped);
  }, []);

  const setSimulatedPosition = useCallback((nextLat: number, nextLng: number) => {
    if (!Number.isFinite(nextLat) || !Number.isFinite(nextLng)) return;
    setLat(nextLat);
    setLng(nextLng);
    setAccuracyM(15);
  }, []);

  // Manage navigator.geolocation.watchPosition lifecycle
  useEffect(() => {
    if (!isWatching) {
      if (
        watchIdRef.current !== null &&
        typeof navigator !== 'undefined' &&
        'geolocation' in navigator
      ) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      return;
    }

    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGpsStatus('unsupported');
      setErrorMessage('Geolocation is not supported in this browser.');
      setIsWatching(false);
      return;
    }

    setGpsStatus('watching');
    setErrorMessage(null);

    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        const { coords } = position;
        setGpsStatus('watching');
        setErrorMessage(null);
        setLat(coords.latitude);
        setLng(coords.longitude);
        setAccuracyM(
          typeof coords.accuracy === 'number' && Number.isFinite(coords.accuracy)
            ? Math.round(coords.accuracy)
            : null,
        );
        setHeadingDeg(
          typeof coords.heading === 'number' && Number.isFinite(coords.heading)
            ? Math.round(coords.heading)
            : null,
        );
        if (
          typeof coords.speed === 'number' &&
          Number.isFinite(coords.speed) &&
          coords.speed >= 0
        ) {
          setGpsSpeedKmh(Math.round(coords.speed * 3.6 * 10) / 10);
        } else {
          setGpsSpeedKmh(null);
        }
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGpsStatus('denied');
          setErrorMessage('Location permission denied. Use Demo Speed to test.');
          setIsWatching(false);
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          setErrorMessage('GPS signal unavailable.');
        } else if (err.code === err.TIMEOUT) {
          setErrorMessage('GPS fix timed out — retrying.');
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 2000,
        timeout: 10000,
      },
    );

    watchIdRef.current = watchId;

    return () => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [isWatching]);

  // Clean up AudioContext on unmount
  useEffect(() => {
    return () => {
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => {});
      }
      audioCtxRef.current = null;
    };
  }, []);

  const currentSpeedKmh =
    simulatedSpeedKmh !== null ? simulatedSpeedKmh : gpsSpeedKmh;

  const isOverspeeding =
    currentSpeedKmh !== null &&
    Number.isFinite(safeSpeedKmh) &&
    currentSpeedKmh > safeSpeedKmh;

  const overspeedDeltaKmh =
    isOverspeeding && currentSpeedKmh !== null
      ? Math.max(1, Math.round(currentSpeedKmh - safeSpeedKmh))
      : 0;

  const status: GpsStatus =
    simulatedSpeedKmh !== null ? 'simulated' : gpsStatus;

  // Rate-limited Web Audio warning chime (max once per 8 seconds)
  useEffect(() => {
    if (!isOverspeeding || !soundEnabled) return;

    const triggerIfReady = () => {
      const now = Date.now();
      if (now - lastChimeAtRef.current >= CHIME_COOLDOWN_MS) {
        lastChimeAtRef.current = now;
        playOverspeedChime(audioCtxRef);
      }
    };

    triggerIfReady();
    const intervalId = window.setInterval(triggerIfReady, 1000);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [isOverspeeding, soundEnabled]);

  return {
    speedKmh: currentSpeedKmh,
    gpsSpeedKmh,
    simulatedSpeedKmh,
    setSimulatedSpeedKmh,
    lat,
    lng,
    accuracyM,
    headingDeg,
    status,
    errorMessage,
    isOverspeeding,
    overspeedDeltaKmh,
    isWatching,
    startWatching,
    stopWatching,
    toggleWatching,
    setSimulatedPosition,
  };
}
