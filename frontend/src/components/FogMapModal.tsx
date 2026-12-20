import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Compass,
  Gauge,
  Globe2,
  MapPin,
  Navigation,
  Radio,
  ShieldAlert,
  X,
} from 'lucide-react';
import { IMD_META } from '../services/api';
import {
  distanceKm,
  findNearestBeacon,
  resolveBeaconCoordinates,
  type BeaconWithCoords,
  type GpsStatus,
} from '../hooks/useGpsTelemetry';

export interface BroadcastLocationPayload {
  lat: number;
  lng: number;
  corridor: string;
}

export interface FogMapModalProps {
  isOpen: boolean;
  onClose: () => void;
  beacons: readonly BeaconWithCoords[];
  userLat?: number | null;
  userLng?: number | null;
  gpsStatus?: GpsStatus;
  currentSpeedKmh?: number | null;
  safeSpeedKmh?: number;
  isOverspeeding?: boolean;
  activeCorridor?: string;
  onBroadcastHere?: (payload: BroadcastLocationPayload) => void | Promise<void>;
  isBroadcasting?: boolean;
}

interface MapBounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

interface HighwayCorridor {
  id: string;
  name: string;
  shortName: string;
  presetCorridor: string;
  midpoint: { lat: number; lng: number };
  waypoints: ReadonlyArray<{ lat: number; lng: number }>;
  labelAnchor: { lat: number; lng: number; dx?: number; dy?: number };
}

interface CityLandmark {
  name: string;
  lat: number;
  lng: number;
  major?: boolean;
  labelDx?: number;
  labelDy?: number;
}

const SVG_WIDTH = 760;
const SVG_HEIGHT = 460;
const PAD_X = 48;
const PAD_Y = 36;

// Default reference bounds when no custom/outside-region coordinates are active
const DEFAULT_BOUNDS: MapBounds = {
  minLat: 26.52,
  maxLat: 30.65,
  minLng: 76.35,
  maxLng: 81.25,
};

// Reference center when neither live GPS nor custom beacons are active
const DEFAULT_REF_COORDS = { lat: 28.5355, lng: 77.391 };

const HIGHWAY_CORRIDORS: readonly HighwayCorridor[] = [
  {
    id: 'nh44',
    name: 'NH-44 Delhi–Ambala',
    shortName: 'NH-44',
    presetCorridor: 'NH-44 · Ambala Fog Belt',
    midpoint: { lat: 29.55, lng: 76.99 },
    waypoints: [
      { lat: 28.6139, lng: 77.209 },
      { lat: 28.9931, lng: 77.0151 },
      { lat: 29.3909, lng: 76.9635 },
      { lat: 29.6857, lng: 76.9905 },
      { lat: 30.3752, lng: 76.7821 },
    ],
    labelAnchor: { lat: 29.88, lng: 76.94, dx: 12, dy: 0 },
  },
  {
    id: 'eastern-peripheral',
    name: 'Eastern Peripheral Expy',
    shortName: 'EPE',
    presetCorridor: 'Eastern Peripheral Expy · Baghpat–Noida',
    midpoint: { lat: 28.815, lng: 77.45 },
    waypoints: [
      { lat: 28.882, lng: 77.125 },
      { lat: 28.946, lng: 77.275 },
      { lat: 28.742, lng: 77.528 },
      { lat: 28.474, lng: 77.542 },
      { lat: 28.144, lng: 77.332 },
    ],
    labelAnchor: { lat: 28.96, lng: 77.34, dx: 8, dy: -8 },
  },
  {
    id: 'delhi-meerut',
    name: 'Delhi–Meerut Expy',
    shortName: 'DME',
    presetCorridor: 'Delhi–Meerut Expy · Ghaziabad',
    midpoint: { lat: 28.641, lng: 77.367 },
    waypoints: [
      { lat: 28.6139, lng: 77.209 },
      { lat: 28.641, lng: 77.367 },
      { lat: 28.698, lng: 77.521 },
      { lat: 28.9845, lng: 77.7064 },
    ],
    labelAnchor: { lat: 28.88, lng: 77.66, dx: 10, dy: -6 },
  },
  {
    id: 'yamuna',
    name: 'Yamuna Expressway',
    shortName: 'Yamuna Expy',
    presetCorridor: 'Yamuna Expressway · KM 42 (Noida -> Agra)',
    midpoint: { lat: 28.208, lng: 77.595 },
    waypoints: [
      { lat: 28.4744, lng: 77.504 },
      { lat: 28.208, lng: 77.595 },
      { lat: 27.852, lng: 77.651 },
      { lat: 27.4924, lng: 77.6737 },
      { lat: 27.1767, lng: 78.0081 },
    ],
    labelAnchor: { lat: 27.76, lng: 77.66, dx: 12, dy: 2 },
  },
  {
    id: 'agra-lucknow',
    name: 'Agra–Lucknow Expy',
    shortName: 'Agra–Lucknow',
    presetCorridor: 'Agra–Lucknow Expy · Etawah–Kannauj',
    midpoint: { lat: 27.0238, lng: 79.051 },
    waypoints: [
      { lat: 27.1767, lng: 78.0081 },
      { lat: 27.1591, lng: 78.3957 },
      { lat: 26.875, lng: 78.985 },
      { lat: 27.0514, lng: 79.9192 },
      { lat: 26.8467, lng: 80.9462 },
    ],
    labelAnchor: { lat: 27.06, lng: 79.45, dx: 0, dy: -14 },
  },
];

const CITY_LANDMARKS: readonly CityLandmark[] = [
  { name: 'Ambala', lat: 30.3752, lng: 76.7821, major: true, labelDx: 10, labelDy: 4 },
  { name: 'Karnal', lat: 29.6857, lng: 76.9905, labelDx: -46, labelDy: 4 },
  { name: 'Sonipat', lat: 28.9931, lng: 77.0151, labelDx: -52, labelDy: 4 },
  { name: 'Delhi NCR', lat: 28.6139, lng: 77.209, major: true, labelDx: -68, labelDy: 4 },
  { name: 'Meerut', lat: 28.9845, lng: 77.7064, labelDx: 8, labelDy: 4 },
  { name: 'Noida', lat: 28.4744, lng: 77.504, labelDx: 10, labelDy: 12 },
  { name: 'Mathura', lat: 27.4924, lng: 77.6737, labelDx: -56, labelDy: 4 },
  { name: 'Agra', lat: 27.1767, lng: 78.0081, major: true, labelDx: -38, labelDy: 14 },
  { name: 'Etawah', lat: 26.875, lng: 78.985, labelDx: -18, labelDy: 16 },
  { name: 'Lucknow', lat: 26.8467, lng: 80.9462, major: true, labelDx: -58, labelDy: -10 },
];

function isPointInBounds(
  lat: number,
  lng: number,
  bounds: MapBounds,
  margin = 0,
): boolean {
  return (
    lat >= bounds.minLat - margin &&
    lat <= bounds.maxLat + margin &&
    lng >= bounds.minLng - margin &&
    lng <= bounds.maxLng + margin
  );
}

function boundsIntersect(a: MapBounds, b: MapBounds): boolean {
  return (
    a.minLat <= b.maxLat &&
    a.maxLat >= b.minLat &&
    a.minLng <= b.maxLng &&
    a.maxLng >= b.minLng
  );
}

/**
 * Computes a well-proportioned bounding box around a set of points,
 * accounting for latitude cosine compression and minimum local radar span.
 */
function buildBoundsFromPoints(
  points: ReadonlyArray<{ lat: number; lng: number }>,
  minLatSpan = 0.42,
): MapBounds {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;

  for (const pt of points) {
    if (pt.lat < minLat) minLat = pt.lat;
    if (pt.lat > maxLat) maxLat = pt.lat;
    if (pt.lng < minLng) minLng = pt.lng;
    if (pt.lng > maxLng) maxLng = pt.lng;
  }

  const midLat = (minLat + maxLat) / 2;
  const midLng = (minLng + maxLng) / 2;
  const cosLat = Math.max(0.25, Math.cos((midLat * Math.PI) / 180));
  const usableAspect = (SVG_WIDTH - PAD_X * 2) / (SVG_HEIGHT - PAD_Y * 2);

  let latSpan = Math.max(minLatSpan, (maxLat - minLat) * 1.38);
  let lngSpan = Math.max(minLatSpan / cosLat, (maxLng - minLng) * 1.38);

  // Match viewport aspect ratio so circles/distances aren't distorted
  const currentAspect = (lngSpan * cosLat) / latSpan;
  if (currentAspect < usableAspect) {
    lngSpan = (latSpan * usableAspect) / cosLat;
  } else {
    latSpan = (lngSpan * cosLat) / usableAspect;
  }

  return {
    minLat: Math.max(-85, midLat - latSpan / 2),
    maxLat: Math.min(85, midLat + latSpan / 2),
    minLng: Math.max(-180, midLng - lngSpan / 2),
    maxLng: Math.min(180, midLng + lngSpan / 2),
  };
}

function projectPoint(
  lat: number,
  lng: number,
  bounds: MapBounds,
): { x: number; y: number } {
  const usableW = SVG_WIDTH - PAD_X * 2;
  const usableH = SVG_HEIGHT - PAD_Y * 2;
  const lngSpan = Math.max(1e-6, bounds.maxLng - bounds.minLng);
  const latSpan = Math.max(1e-6, bounds.maxLat - bounds.minLat);

  const x = PAD_X + ((lng - bounds.minLng) / lngSpan) * usableW;
  const y = PAD_Y + ((bounds.maxLat - lat) / latSpan) * usableH;
  return { x, y };
}

function buildPolylinePoints(
  waypoints: ReadonlyArray<{ lat: number; lng: number }>,
  bounds: MapBounds,
): string {
  return waypoints
    .map((pt) => {
      const { x, y } = projectPoint(pt.lat, pt.lng, bounds);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

function computeGraticuleTicks(minVal: number, maxVal: number, targetCount = 4): number[] {
  const span = maxVal - minVal;
  if (!Number.isFinite(span) || span <= 0) return [];
  const rawStep = span / targetCount;
  const niceSteps = [0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 30];
  const step = niceSteps.find((s) => s >= rawStep) ?? Math.ceil(rawStep);
  const first = Math.ceil(minVal / step) * step;
  const ticks: number[] = [];
  for (let v = first; v <= maxVal + step * 0.001; v += step) {
    const rounded = Number(v.toFixed(4));
    if (rounded >= minVal && rounded <= maxVal) {
      ticks.push(rounded);
    }
    if (ticks.length > 10) break;
  }
  return ticks;
}

function formatLatLabel(lat: number, span: number): string {
  const decimals = span < 0.6 ? 2 : span < 2 ? 1 : 0;
  const hemi = lat >= 0 ? 'N' : 'S';
  return `${Math.abs(lat).toFixed(decimals)}°${hemi}`;
}

function formatLngLabel(lng: number, span: number): string {
  const decimals = span < 0.8 ? 2 : span < 2.5 ? 1 : 0;
  const hemi = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lng).toFixed(decimals)}°${hemi}`;
}

function formatCoordPair(lat: number, lng: number): string {
  const latH = lat >= 0 ? 'N' : 'S';
  const lngH = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(3)}°${latH}, ${Math.abs(lng).toFixed(3)}°${lngH}`;
}

function formatScaleLabel(km: number): string {
  if (km < 1) return `~${Math.max(100, Math.round((km * 1000) / 100) * 100)} m`;
  if (km < 10) return `~${km.toFixed(1)} km`;
  if (km < 100) return `~${Math.round(km / 5) * 5} km`;
  if (km < 1000) return `~${Math.round(km / 25) * 25} km`;
  return `~${Math.round(km / 100) * 100} km`;
}

function formatIstTime(iso: string): string {
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    return dt.toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return iso;
  }
}

interface PlottedBeacon {
  beacon: BeaconWithCoords;
  lat: number;
  lng: number;
  x: number;
  y: number;
  color: string;
  inViewport: boolean;
}

export function FogMapModal({
  isOpen,
  onClose,
  beacons,
  userLat = null,
  userLng = null,
  gpsStatus = 'idle',
  currentSpeedKmh = null,
  safeSpeedKmh,
  isOverspeeding = false,
  activeCorridor,
  onBroadcastHere,
  isBroadcasting = false,
}: FogMapModalProps) {
  const [selectedBeaconId, setSelectedBeaconId] = useState<string | null>(null);
  const [highlightedCorridorId, setHighlightedCorridorId] = useState<
    string | null
  >(null);
  const [viewScope, setViewScope] = useState<'auto' | 'all'>('auto');
  const [broadcastFeedback, setBroadcastFeedback] = useState<string | null>(
    null,
  );

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  // Clear temporary broadcast confirmation message when modal closes
  useEffect(() => {
    if (!isOpen) {
      setBroadcastFeedback(null);
    }
  }, [isOpen]);

  const hasLiveGps =
    typeof userLat === 'number' &&
    Number.isFinite(userLat) &&
    typeof userLng === 'number' &&
    Number.isFinite(userLng);

  // Resolve coordinates for all beacons once
  const resolvedBeacons = useMemo(
    () =>
      beacons
        .map((beacon) => {
          const coords = resolveBeaconCoordinates(beacon);
          if (!coords) return null;
          return { beacon, lat: coords.lat, lng: coords.lng };
        })
        .filter(
          (
            item,
          ): item is { beacon: BeaconWithCoords; lat: number; lng: number } =>
            item !== null,
        ),
    [beacons],
  );

  const userOutsideDefault =
    hasLiveGps && !isPointInBounds(userLat, userLng, DEFAULT_BOUNDS, 0.25);

  const anyBeaconOutsideDefault = useMemo(
    () =>
      resolvedBeacons.some(
        (b) => !isPointInBounds(b.lat, b.lng, DEFAULT_BOUNDS, 0.25),
      ),
    [resolvedBeacons],
  );

  // Dynamic worldwide bounding box calculation
  const mapBounds = useMemo<MapBounds>(() => {
    const allPoints: Array<{ lat: number; lng: number }> = [];
    if (hasLiveGps) {
      allPoints.push({ lat: userLat, lng: userLng });
    }
    for (const b of resolvedBeacons) {
      allPoints.push({ lat: b.lat, lng: b.lng });
    }

    // If user explicitly requests "All Beacons" and we have points outside default bounds
    if (viewScope === 'all' && allPoints.length > 0) {
      if (!userOutsideDefault && !anyBeaconOutsideDefault) {
        return DEFAULT_BOUNDS;
      }
      return buildBoundsFromPoints(allPoints, 0.45);
    }

    // Auto framing:
    // 1. User has live GPS outside the default reference region -> frame local GPS + nearby beacons (within 350 km)
    if (userOutsideDefault && hasLiveGps) {
      const localPoints: Array<{ lat: number; lng: number }> = [
        { lat: userLat, lng: userLng },
      ];
      for (const b of resolvedBeacons) {
        if (distanceKm(userLat, userLng, b.lat, b.lng) <= 350) {
          localPoints.push({ lat: b.lat, lng: b.lng });
        }
      }
      return buildBoundsFromPoints(localPoints, 0.36);
    }

    // 2. Any custom beacon outside default region (when GPS is off or inside default) -> frame all points
    if (anyBeaconOutsideDefault && allPoints.length > 0) {
      return buildBoundsFromPoints(allPoints, 0.45);
    }

    // 3. Otherwise keep the crisp default reference corridor bounds
    return DEFAULT_BOUNDS;
  }, [
    hasLiveGps,
    userLat,
    userLng,
    resolvedBeacons,
    userOutsideDefault,
    anyBeaconOutsideDefault,
    viewScope,
  ]);

  const mapCenter = useMemo(
    () => ({
      lat: (mapBounds.minLat + mapBounds.maxLat) / 2,
      lng: (mapBounds.minLng + mapBounds.maxLng) / 2,
    }),
    [mapBounds],
  );

  const effectiveLat = hasLiveGps
    ? userLat
    : anyBeaconOutsideDefault
      ? mapCenter.lat
      : DEFAULT_REF_COORDS.lat;
  const effectiveLng = hasLiveGps
    ? userLng
    : anyBeaconOutsideDefault
      ? mapCenter.lng
      : DEFAULT_REF_COORDS.lng;

  const showReferenceCorridors = useMemo(
    () => boundsIntersect(mapBounds, DEFAULT_BOUNDS),
    [mapBounds],
  );

  const visibleCorridors = useMemo(() => {
    if (!showReferenceCorridors) return [];
    return HIGHWAY_CORRIDORS.filter((corridor) =>
      corridor.waypoints.some((pt) =>
        isPointInBounds(pt.lat, pt.lng, mapBounds, 0.5),
      ),
    );
  }, [showReferenceCorridors, mapBounds]);

  const visibleLandmarks = useMemo(() => {
    if (!showReferenceCorridors) return [];
    return CITY_LANDMARKS.filter((city) =>
      isPointInBounds(city.lat, city.lng, mapBounds, 0.1),
    );
  }, [showReferenceCorridors, mapBounds]);

  const latTicks = useMemo(
    () => computeGraticuleTicks(mapBounds.minLat, mapBounds.maxLat, 4),
    [mapBounds],
  );
  const lngTicks = useMemo(
    () => computeGraticuleTicks(mapBounds.minLng, mapBounds.maxLng, 5),
    [mapBounds],
  );

  // Scale bar distance for a 48px line in SVG coordinates
  const scaleBarLabel = useMemo(() => {
    const usableW = SVG_WIDTH - PAD_X * 2;
    const totalKm = distanceKm(
      mapCenter.lat,
      mapBounds.minLng,
      mapCenter.lat,
      mapBounds.maxLng,
    );
    const barKm = (48 / usableW) * totalKm;
    return formatScaleLabel(barKm);
  }, [mapBounds, mapCenter]);

  const plottedBeacons = useMemo<PlottedBeacon[]>(() => {
    const coordCounts = new Map<string, number>();

    return resolvedBeacons.map(({ beacon, lat, lng }) => {
      const base = projectPoint(lat, lng, mapBounds);
      const inViewport = isPointInBounds(lat, lng, mapBounds, 0.05);

      const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
      const dupIndex = coordCounts.get(key) ?? 0;
      coordCounts.set(key, dupIndex + 1);

      let x = base.x;
      let y = base.y;
      if (dupIndex > 0) {
        const angle = (dupIndex * 137.5 * Math.PI) / 180;
        const radius = 14 + Math.min(dupIndex, 4) * 3;
        x = base.x + Math.cos(angle) * radius;
        y = base.y + Math.sin(angle) * radius;
      }

      const meta = IMD_META[beacon.imd_category] ?? IMD_META.MODERATE;
      return {
        beacon,
        lat,
        lng,
        x,
        y,
        color: meta.hex,
        inViewport,
      };
    });
  }, [resolvedBeacons, mapBounds]);

  const nearestResult = useMemo(
    () => findNearestBeacon(effectiveLat, effectiveLng, beacons),
    [effectiveLat, effectiveLng, beacons],
  );

  // Default selection to nearest beacon or first plotted beacon
  const selectedPlotted = useMemo(() => {
    if (selectedBeaconId) {
      const found = plottedBeacons.find(
        (b) => b.beacon.beacon_id === selectedBeaconId,
      );
      if (found) return found;
    }
    if (nearestResult) {
      const nearestMatch = plottedBeacons.find(
        (b) => b.beacon.beacon_id === nearestResult.beacon.beacon_id,
      );
      if (nearestMatch) return nearestMatch;
    }
    return plottedBeacons[0] ?? null;
  }, [plottedBeacons, selectedBeaconId, nearestResult]);

  const userPoint = useMemo(
    () => projectPoint(effectiveLat, effectiveLng, mapBounds),
    [effectiveLat, effectiveLng, mapBounds],
  );

  if (!isOpen) return null;

  const trimmedActiveCorridor = activeCorridor?.trim() || '';
  const highlightedCorridor = visibleCorridors.find(
    (c) => c.id === highlightedCorridorId,
  );

  const broadcastTargetLat = hasLiveGps
    ? userLat
    : highlightedCorridor?.midpoint.lat ?? effectiveLat;
  const broadcastTargetLng = hasLiveGps
    ? userLng
    : highlightedCorridor?.midpoint.lng ?? effectiveLng;
  const broadcastTargetCorridor =
    highlightedCorridor?.presetCorridor ||
    trimmedActiveCorridor ||
    'Current Road · Any Path';

  const handleBroadcastClick = async () => {
    if (!onBroadcastHere || isBroadcasting) return;

    setBroadcastFeedback(null);
    try {
      await onBroadcastHere({
        lat: Number(broadcastTargetLat.toFixed(5)),
        lng: Number(broadcastTargetLng.toFixed(5)),
        corridor: broadcastTargetCorridor,
      });
      setBroadcastFeedback('Fog beacon broadcast to live radar.');
    } catch {
      setBroadcastFeedback('Failed to broadcast beacon. Try again.');
    }
  };

  const selectedMeta = selectedPlotted
    ? IMD_META[selectedPlotted.beacon.imd_category] ?? IMD_META.MODERATE
    : null;
  const selectedDistance = selectedPlotted
    ? distanceKm(
        effectiveLat,
        effectiveLng,
        selectedPlotted.lat,
        selectedPlotted.lng,
      )
    : null;

  const nearestMeta = nearestResult
    ? IMD_META[nearestResult.beacon.imd_category] ?? IMD_META.MODERATE
    : null;

  const latSpan = mapBounds.maxLat - mapBounds.minLat;
  const lngSpan = mapBounds.maxLng - mapBounds.minLng;
  const visibleBeaconCount = plottedBeacons.filter((b) => b.inViewport).length;
  const hasOffscreenBeacons = visibleBeaconCount < plottedBeacons.length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="fog-map-modal-title"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 sm:p-4 backdrop-blur-sm animate-hud-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="custom-scrollbar flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-white/[0.09] bg-[#15181E] shadow-[0_24px_64px_rgba(0,0,0,0.65)]"
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-4 border-b border-white/[0.07] px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="fog-map-modal-title"
                className="text-[16px] font-semibold tracking-[-0.015em] text-[#F3F4F6]"
              >
                Live Fog Beacon Radar Map
              </h2>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-medium text-[#B4BAC6]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#4DB380]" />
                {plottedBeacons.length} active{' '}
                {plottedBeacons.length === 1 ? 'beacon' : 'beacons'}
              </span>
              {currentSpeedKmh !== null && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium ${
                    isOverspeeding
                      ? 'border-[#E05A5A]/40 bg-[#E05A5A]/15 text-[#E05A5A]'
                      : 'border-white/[0.08] bg-white/[0.04] text-[#B4BAC6]'
                  }`}
                >
                  <Gauge className="h-3 w-3" />
                  {Math.round(currentSpeedKmh)} km/h
                  {safeSpeedKmh !== undefined && (
                    <span className="text-[#848C9B]">/ ≤{safeSpeedKmh}</span>
                  )}
                </span>
              )}
              {(userOutsideDefault || hasOffscreenBeacons) && (
                <button
                  type="button"
                  onClick={() =>
                    setViewScope((prev) => (prev === 'auto' ? 'all' : 'auto'))
                  }
                  className="inline-flex items-center gap-1 rounded-full border border-[#68A3D9]/35 bg-[#68A3D9]/12 px-2.5 py-0.5 text-[11px] font-medium text-[#93C5FD] hover:bg-[#68A3D9]/20 transition-colors cursor-pointer"
                >
                  <Globe2 className="h-3 w-3" />
                  {viewScope === 'auto' ? 'Show All Beacons' : 'Focus Local GPS'}
                </button>
              )}
            </div>
            <p className="mt-0.5 text-[12.5px] text-[#848C9B]">
              Dynamic 2-hour TTL fog radar framing your live GPS position and
              active hazards across any road or highway worldwide.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close fog map"
            className="rounded-lg p-1.5 text-[#848C9B] hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Nearest Fog Patch Ahead Banner */}
        <div className="border-b border-white/[0.07] bg-[#101217] px-5 py-3">
          {nearestResult && nearestMeta ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <div
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border"
                  style={{
                    borderColor: `${nearestMeta.hex}40`,
                    backgroundColor: `${nearestMeta.hex}18`,
                    color: nearestMeta.hex,
                  }}
                >
                  <AlertTriangle className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#848C9B]">
                      Nearest Fog Patch Ahead
                    </span>
                    <span
                      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium ${nearestMeta.badgeClass}`}
                    >
                      IMD {nearestMeta.shortLabel} ·{' '}
                      {Math.round(nearestResult.beacon.visibility_m)}m
                    </span>
                    <span className="font-mono text-[11.5px] font-semibold text-[#F3F4F6]">
                      {nearestResult.distanceKm < 1
                        ? `${Math.round(nearestResult.distanceKm * 1000)} m away`
                        : `${nearestResult.distanceKm.toFixed(1)} km away`}
                    </span>
                  </div>
                  <p className="truncate text-[12.5px] text-[#D1D5DB]">
                    {nearestResult.beacon.corridor} — Cap speed at ≤
                    {nearestMeta.safeSpeedKmh} km/h
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[#848C9B]">
                  {hasLiveGps
                    ? gpsStatus === 'simulated'
                      ? 'Demo GPS'
                      : 'Live GPS'
                    : 'Map Center'}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedBeaconId(nearestResult.beacon.beacon_id)
                  }
                  className="rounded-lg border border-white/[0.09] bg-white/[0.04] px-2.5 py-1 text-[11.5px] font-medium text-[#F3F4F6] hover:bg-white/[0.09] transition-colors cursor-pointer"
                >
                  Inspect
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2.5 text-[12.5px] text-[#848C9B]">
              <ShieldAlert className="h-4 w-4 text-[#4DB380]" />
              <span>No active fog beacons reported in monitored areas.</span>
            </div>
          )}
        </div>

        {/* Main Content: Interactive SVG Radar Map + Inspector Sidebar */}
        <div className="custom-scrollbar grid flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[1fr_310px]">
          {/* Left: Dynamic Worldwide SVG Radar Map */}
          <div className="flex flex-col border-b border-white/[0.07] bg-[#0D1015] p-4 lg:border-b-0 lg:border-r">
            <div className="relative overflow-hidden rounded-xl border border-white/[0.08] bg-[#0B0E13]">
              <svg
                viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
                className="h-auto w-full select-none"
                role="img"
                aria-label="Interactive Live Fog Beacon Radar Map"
              >
                <defs>
                  <filter
                    id="beacon-glow"
                    x="-60%"
                    y="-60%"
                    width="220%"
                    height="220%"
                  >
                    <feGaussianBlur stdDeviation="3.5" result="blur" />
                    <feMerge>
                      <feMergeNode in="blur" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>

                  <radialGradient id="map-vignette" cx="45%" cy="48%" r="70%">
                    <stop offset="0%" stopColor="#161C27" />
                    <stop offset="100%" stopColor="#0B0E13" />
                  </radialGradient>

                  <clipPath id="map-viewport-clip">
                    <rect
                      x={PAD_X - 18}
                      y={PAD_Y - 14}
                      width={SVG_WIDTH - (PAD_X - 18) * 2}
                      height={SVG_HEIGHT - (PAD_Y - 14) * 2}
                      rx={8}
                    />
                  </clipPath>
                </defs>

                {/* Base Map Canvas */}
                <rect
                  x={0}
                  y={0}
                  width={SVG_WIDTH}
                  height={SVG_HEIGHT}
                  fill="url(#map-vignette)"
                />

                {/* Dynamic Lat/Lng Graticule Grid */}
                {latTicks.map((latLine) => {
                  const { y } = projectPoint(latLine, mapBounds.minLng, mapBounds);
                  return (
                    <g key={`lat-${latLine}`}>
                      <line
                        x1={PAD_X - 18}
                        y1={y}
                        x2={SVG_WIDTH - PAD_X + 18}
                        y2={y}
                        stroke="rgba(255,255,255,0.048)"
                        strokeDasharray="3 5"
                      />
                      <text
                        x={6}
                        y={y + 3}
                        fill="rgba(148,163,184,0.45)"
                        fontSize="8.5"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {formatLatLabel(latLine, latSpan)}
                      </text>
                    </g>
                  );
                })}

                {lngTicks.map((lngLine) => {
                  const { x } = projectPoint(mapBounds.minLat, lngLine, mapBounds);
                  return (
                    <g key={`lng-${lngLine}`}>
                      <line
                        x1={x}
                        y1={PAD_Y - 14}
                        x2={x}
                        y2={SVG_HEIGHT - PAD_Y + 14}
                        stroke="rgba(255,255,255,0.048)"
                        strokeDasharray="3 5"
                      />
                      <text
                        x={x}
                        y={SVG_HEIGHT - 8}
                        textAnchor="middle"
                        fill="rgba(148,163,184,0.45)"
                        fontSize="8.5"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {formatLngLabel(lngLine, lngSpan)}
                      </text>
                    </g>
                  );
                })}

                {/* Clipped Map Features */}
                <g clipPath="url(#map-viewport-clip)">
                  {/* Concentric Radar Range Rings around User / Map Center when outside reference corridors */}
                  {visibleCorridors.length === 0 && (
                    <g pointerEvents="none">
                      {[70, 140, 210].map((r) => (
                        <circle
                          key={`ring-${r}`}
                          cx={userPoint.x}
                          cy={userPoint.y}
                          r={r}
                          fill="none"
                          stroke="rgba(104, 163, 217, 0.12)"
                          strokeDasharray="4 5"
                        />
                      ))}
                      <line
                        x1={userPoint.x - 220}
                        y1={userPoint.y}
                        x2={userPoint.x + 220}
                        y2={userPoint.y}
                        stroke="rgba(104, 163, 217, 0.08)"
                      />
                      <line
                        x1={userPoint.x}
                        y1={userPoint.y - 220}
                        x2={userPoint.x}
                        y2={userPoint.y + 220}
                        stroke="rgba(104, 163, 217, 0.08)"
                      />
                    </g>
                  )}

                  {/* Reference Highway Corridors (rendered when intersecting active viewport) */}
                  {visibleCorridors.map((corridor) => {
                    const points = buildPolylinePoints(
                      corridor.waypoints,
                      mapBounds,
                    );
                    const isHighlighted = highlightedCorridorId === corridor.id;
                    const anchor = projectPoint(
                      corridor.labelAnchor.lat,
                      corridor.labelAnchor.lng,
                      mapBounds,
                    );
                    return (
                      <g
                        key={corridor.id}
                        onClick={() =>
                          setHighlightedCorridorId((prev) =>
                            prev === corridor.id ? null : corridor.id,
                          )
                        }
                        className="cursor-pointer"
                      >
                        <polyline
                          points={points}
                          fill="none"
                          stroke="transparent"
                          strokeWidth={16}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <polyline
                          points={points}
                          fill="none"
                          stroke={
                            isHighlighted
                              ? 'rgba(104, 163, 217, 0.45)'
                              : 'rgba(148, 163, 184, 0.22)'
                          }
                          strokeWidth={isHighlighted ? 7 : 5}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <polyline
                          points={points}
                          fill="none"
                          stroke={isHighlighted ? '#93C5FD' : '#475569'}
                          strokeWidth={isHighlighted ? 2.4 : 1.75}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        {isPointInBounds(
                          corridor.labelAnchor.lat,
                          corridor.labelAnchor.lng,
                          mapBounds,
                        ) && (
                          <text
                            x={anchor.x + (corridor.labelAnchor.dx ?? 0)}
                            y={anchor.y + (corridor.labelAnchor.dy ?? 0)}
                            fill={isHighlighted ? '#E2E8F0' : '#7C8799'}
                            fontSize="10"
                            fontWeight={isHighlighted ? 600 : 500}
                            fontFamily="Inter, sans-serif"
                          >
                            {corridor.shortName}
                          </text>
                        )}
                      </g>
                    );
                  })}

                  {/* Reference City Landmarks (when in viewport) */}
                  {visibleLandmarks.map((city) => {
                    const { x, y } = projectPoint(city.lat, city.lng, mapBounds);
                    return (
                      <g key={city.name} pointerEvents="none">
                        <circle
                          cx={x}
                          cy={y}
                          r={city.major ? 3.5 : 2.3}
                          fill={city.major ? '#CBD5E1' : '#64748B'}
                          stroke="#0B0E13"
                          strokeWidth={1.2}
                        />
                        <text
                          x={x + (city.labelDx ?? 8)}
                          y={y + (city.labelDy ?? 4)}
                          fill={city.major ? '#CBD5E1' : '#64748B'}
                          fontSize={city.major ? '10.5' : '9.5'}
                          fontWeight={city.major ? 600 : 400}
                        >
                          {city.name}
                        </text>
                      </g>
                    );
                  })}

                  {/* User GPS Position Dot */}
                  <g pointerEvents="none">
                    <circle
                      cx={userPoint.x}
                      cy={userPoint.y}
                      r={14}
                      fill="rgba(56, 189, 248, 0.15)"
                    >
                      <animate
                        attributeName="r"
                        values="8;20;8"
                        dur="2.6s"
                        repeatCount="indefinite"
                      />
                      <animate
                        attributeName="opacity"
                        values="0.55;0.08;0.55"
                        dur="2.6s"
                        repeatCount="indefinite"
                      />
                    </circle>
                    <circle
                      cx={userPoint.x}
                      cy={userPoint.y}
                      r={5.5}
                      fill="#38BDF8"
                      stroke="#0B0E13"
                      strokeWidth={2}
                    />
                    <rect
                      x={userPoint.x - 18}
                      y={userPoint.y - 23}
                      width={36}
                      height={14}
                      rx={4}
                      fill="rgba(11, 14, 19, 0.88)"
                      stroke="rgba(56, 189, 248, 0.45)"
                      strokeWidth={0.8}
                    />
                    <text
                      x={userPoint.x}
                      y={userPoint.y - 13}
                      textAnchor="middle"
                      fill="#7DD3FC"
                      fontSize="8.5"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {hasLiveGps ? 'YOU' : 'CTR'}
                    </text>
                    {trimmedActiveCorridor && visibleCorridors.length === 0 && (
                      <text
                        x={userPoint.x}
                        y={userPoint.y + 20}
                        textAnchor="middle"
                        fill="#CBD5E1"
                        fontSize="10"
                        fontWeight="500"
                      >
                        {trimmedActiveCorridor.slice(0, 38)}
                      </text>
                    )}
                  </g>

                  {/* Active FogBeacon Pulsing Severity Markers */}
                  {plottedBeacons
                    .filter((item) => item.inViewport)
                    .map((item) => {
                      const isSelected =
                        selectedPlotted?.beacon.beacon_id ===
                        item.beacon.beacon_id;
                      const pulseDur =
                        item.beacon.imd_category === 'VERY_DENSE'
                          ? '1.5s'
                          : item.beacon.imd_category === 'DENSE'
                            ? '2.1s'
                            : '2.8s';

                      return (
                        <g
                          key={item.beacon.beacon_id}
                          onClick={() =>
                            setSelectedBeaconId(item.beacon.beacon_id)
                          }
                          className="cursor-pointer"
                          role="button"
                          tabIndex={0}
                          aria-label={`${item.beacon.corridor}, ${item.beacon.imd_category} fog, ${Math.round(item.beacon.visibility_m)} meters`}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSelectedBeaconId(item.beacon.beacon_id);
                            }
                          }}
                        >
                          <circle
                            cx={item.x}
                            cy={item.y}
                            r={10}
                            fill={item.color}
                            opacity={0.35}
                          >
                            <animate
                              attributeName="r"
                              values="8;24;8"
                              dur={pulseDur}
                              repeatCount="indefinite"
                            />
                            <animate
                              attributeName="opacity"
                              values="0.5;0.04;0.5"
                              dur={pulseDur}
                              repeatCount="indefinite"
                            />
                          </circle>

                          {isSelected && (
                            <circle
                              cx={item.x}
                              cy={item.y}
                              r={13}
                              fill="none"
                              stroke="#F3F4F6"
                              strokeWidth={1.6}
                              strokeDasharray="3 2"
                            />
                          )}

                          <circle
                            cx={item.x}
                            cy={item.y}
                            r={isSelected ? 7.5 : 6.2}
                            fill={item.color}
                            stroke="#0B0E13"
                            strokeWidth={1.8}
                            filter="url(#beacon-glow)"
                          />

                          {isSelected && (
                            <g pointerEvents="none">
                              <rect
                                x={
                                  item.x + 66 > SVG_WIDTH - PAD_X
                                    ? item.x - 63
                                    : item.x + 11
                                }
                                y={item.y - 11}
                                width={52}
                                height={18}
                                rx={5}
                                fill="rgba(15, 17, 21, 0.92)"
                                stroke={item.color}
                                strokeWidth={1}
                              />
                              <text
                                x={
                                  item.x + 66 > SVG_WIDTH - PAD_X
                                    ? item.x - 37
                                    : item.x + 37
                                }
                                y={item.y + 1}
                                textAnchor="middle"
                                fill="#F3F4F6"
                                fontSize="9.5"
                                fontWeight="600"
                                fontFamily="JetBrains Mono, monospace"
                              >
                                {Math.round(item.beacon.visibility_m)}m
                              </text>
                            </g>
                          )}
                        </g>
                      );
                    })}
                </g>

                {/* Compass & Dynamic Scale Legend Overlay */}
                <g transform={`translate(${SVG_WIDTH - 96}, 16)`}>
                  <rect
                    x={0}
                    y={0}
                    width={80}
                    height={36}
                    rx={7}
                    fill="rgba(15, 17, 21, 0.84)"
                    stroke="rgba(255,255,255,0.08)"
                  />
                  <text
                    x={40}
                    y={14}
                    textAnchor="middle"
                    fill="#94A3B8"
                    fontSize="8.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    N ↑ RADAR
                  </text>
                  <line
                    x1={16}
                    y1={25}
                    x2={64}
                    y2={25}
                    stroke="#64748B"
                    strokeWidth={1.5}
                  />
                  <text
                    x={40}
                    y={33}
                    textAnchor="middle"
                    fill="#64748B"
                    fontSize="7.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {scaleBarLabel}
                  </text>
                </g>
              </svg>
            </div>

            {/* Map Legend & Visible Reference Corridor Chips */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#848C9B]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#E05A5A]" />
                  Very Dense (&lt;50m)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#E09643]" />
                  Dense (50–199m)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#D4B44A]" />
                  Moderate (200–499m)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#38BDF8]" />
                  {hasLiveGps ? 'Your GPS' : 'Map Center'}
                </span>
              </div>

              {visibleCorridors.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1">
                  {visibleCorridors.map((c) => {
                    const active = highlightedCorridorId === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() =>
                          setHighlightedCorridorId((prev) =>
                            prev === c.id ? null : c.id,
                          )
                        }
                        className={`rounded-md border px-2 py-0.5 text-[10.5px] transition-colors cursor-pointer ${
                          active
                            ? 'border-[#68A3D9]/50 bg-[#68A3D9]/15 text-[#E2E8F0]'
                            : 'border-white/[0.07] bg-white/[0.02] text-[#848C9B] hover:text-[#D1D5DB]'
                        }`}
                      >
                        {c.shortName}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <span className="font-mono text-[10.5px] text-[#848C9B]">
                  {formatCoordPair(mapCenter.lat, mapCenter.lng)}
                </span>
              )}
            </div>
          </div>

          {/* Right: Beacon Inspector + Broadcast Action */}
          <div className="flex flex-col justify-between gap-4 bg-[#12151B] p-4">
            <div className="space-y-4">
              {/* Selected Beacon Detail Card */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#848C9B]">
                    Beacon Inspector
                  </span>
                  <Compass className="h-3.5 w-3.5 text-[#64748B]" />
                </div>

                {selectedPlotted && selectedMeta ? (
                  <div
                    className={`rounded-xl border border-white/[0.08] border-l-2 ${selectedMeta.borderAccent} bg-[#171B22] p-3.5`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-[13px] font-semibold leading-snug text-[#F3F4F6]">
                        {selectedPlotted.beacon.corridor}
                      </h3>
                      <span
                        className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${selectedMeta.badgeClass}`}
                      >
                        {selectedMeta.shortLabel}
                      </span>
                    </div>

                    <p className="mt-2 text-[12px] leading-relaxed text-[#B4BAC6]">
                      {selectedPlotted.beacon.summary}
                    </p>

                    <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg border border-white/[0.06] bg-[#101217] p-2.5 text-center">
                      <div>
                        <p className="text-[10px] text-[#848C9B]">Visibility</p>
                        <p className="font-mono text-[12.5px] font-semibold text-[#F3F4F6]">
                          {Math.round(selectedPlotted.beacon.visibility_m)}m
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#848C9B]">Fog</p>
                        <p className="font-mono text-[12.5px] font-semibold text-[#F3F4F6]">
                          {Math.round(selectedPlotted.beacon.fog_density_pct)}%
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#848C9B]">Distance</p>
                        <p className="font-mono text-[12.5px] font-semibold text-[#F3F4F6]">
                          {selectedDistance !== null
                            ? `${selectedDistance.toFixed(1)} km`
                            : '—'}
                        </p>
                      </div>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1 text-[10.5px] text-[#848C9B]">
                      <span className="inline-flex items-center gap-1 font-mono">
                        <MapPin className="h-3 w-3" />
                        {formatCoordPair(
                          selectedPlotted.lat,
                          selectedPlotted.lng,
                        )}
                      </span>
                      <span>
                        {formatIstTime(selectedPlotted.beacon.timestamp_ist)} IST
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-white/[0.07] bg-[#171B22] p-4 text-[12px] text-[#848C9B]">
                    Click any pulsing fog marker on the map to inspect visibility,
                    safe speed cap, and path summary.
                  </div>
                )}
              </div>

              {/* Compact List of Active Beacons */}
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#848C9B]">
                  Active Fog Beacons ({plottedBeacons.length})
                </span>
                <div className="custom-scrollbar mt-2 max-h-44 space-y-1.5 overflow-y-auto pr-1">
                  {plottedBeacons.map((item) => {
                    const meta =
                      IMD_META[item.beacon.imd_category] ?? IMD_META.MODERATE;
                    const active =
                      selectedPlotted?.beacon.beacon_id ===
                      item.beacon.beacon_id;
                    const dist = distanceKm(
                      effectiveLat,
                      effectiveLng,
                      item.lat,
                      item.lng,
                    );
                    return (
                      <button
                        key={item.beacon.beacon_id}
                        type="button"
                        onClick={() => {
                          setSelectedBeaconId(item.beacon.beacon_id);
                          if (!item.inViewport) {
                            setViewScope('all');
                          }
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors cursor-pointer ${
                          active
                            ? 'border-white/[0.18] bg-white/[0.07]'
                            : 'border-white/[0.06] bg-[#171B22]/70 hover:bg-white/[0.05]'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${meta.dotClass}`}
                          />
                          <div className="min-w-0">
                            <p className="truncate text-[11.5px] font-medium text-[#F3F4F6]">
                              {item.beacon.corridor}
                            </p>
                            <p className="font-mono text-[10px] text-[#848C9B]">
                              {Math.round(item.beacon.visibility_m)}m ·{' '}
                              {dist.toFixed(1)} km
                            </p>
                          </div>
                        </div>
                        <span
                          className="shrink-0 font-mono text-[10px] font-semibold"
                          style={{ color: meta.hex }}
                        >
                          ≤{meta.safeSpeedKmh}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Broadcast Beacon Here Footer CTA */}
            <div className="border-t border-white/[0.07] pt-3">
              <button
                type="button"
                disabled={!onBroadcastHere || isBroadcasting}
                onClick={handleBroadcastClick}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#E09643]/40 bg-[#E09643]/15 px-4 py-2.5 text-[12.5px] font-semibold text-[#F3F4F6] hover:bg-[#E09643]/25 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <Radio
                  className={`h-4 w-4 text-[#E09643] ${
                    isBroadcasting ? 'animate-pulse' : ''
                  }`}
                />
                {isBroadcasting ? 'Broadcasting Beacon…' : 'Broadcast Beacon Here'}
              </button>
              <div className="mt-2 flex items-center justify-between gap-2 text-[10.5px] text-[#848C9B]">
                <span className="inline-flex min-w-0 items-center gap-1 truncate">
                  <Navigation className="h-3 w-3 shrink-0 text-[#38BDF8]" />
                  <span className="truncate">{broadcastTargetCorridor}</span>
                </span>
                <span className="shrink-0 font-mono">
                  {formatCoordPair(broadcastTargetLat, broadcastTargetLng)}
                </span>
              </div>
              {broadcastFeedback && (
                <p className="mt-1.5 text-[11px] text-[#4DB380]">
                  {broadcastFeedback}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
