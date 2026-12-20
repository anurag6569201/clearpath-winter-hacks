/**
 * ClearPath AI — Open-World Geospatial & Weather Client
 *
 * Fetches live OpenStreetMap + Open-Meteo context via the backend proxy
 * (`/api/open-world/context` and `/api/open-world/search`) with strict
 * timeouts and graceful null/empty fallbacks.
 */

export type OpenWorldFogRisk = 'LOW' | 'MODERATE' | 'HIGH' | 'SEVERE' | 'UNKNOWN';

export type OpenWorldSource =
  | 'open-meteo+osm'
  | 'open-meteo'
  | 'osm'
  | 'offline-fallback';

export interface OpenWorldLocation {
  lat: number;
  lng: number;
  road: string | null;
  city: string | null;
  display_name: string;
  country: string | null;
  label?: string;
}

export interface OpenWorldWeather {
  temperature_c: number | null;
  relative_humidity_pct: number | null;
  dew_point_c: number | null;
  dew_point_spread_c: number | null;
  visibility_m: number | null;
  weather_code: number | null;
  weather_description: string;
  is_fog_code: boolean;
  wind_speed_kmh: number | null;
  is_day: boolean | null;
  fog_risk: OpenWorldFogRisk;
  observed_at?: string | null;
}

export interface OpenWorldContext {
  source: OpenWorldSource;
  query: string | null;
  location: OpenWorldLocation | null;
  weather: OpenWorldWeather | null;
  fog_risk: OpenWorldFogRisk;
  summary: string;
}

export interface OpenWorldPlaceSuggestion {
  label: string;
  lat: number;
  lng: number;
}

function createTimedSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

/**
 * Fetch open-world OSM + Open-Meteo fog context for any query string or GPS coordinate pair.
 * Never throws; returns `null` if the request fails, times out, or is aborted.
 */
export async function fetchOpenWorldContext(
  params: { query?: string; lat?: number; lng?: number },
  externalSignal?: AbortSignal,
): Promise<OpenWorldContext | null> {
  const search = new URLSearchParams();
  if (params.query && params.query.trim().length > 0) {
    search.set('query', params.query.trim());
  }
  if (
    typeof params.lat === 'number' &&
    Number.isFinite(params.lat) &&
    typeof params.lng === 'number' &&
    Number.isFinite(params.lng)
  ) {
    search.set('lat', params.lat.toFixed(5));
    search.set('lng', params.lng.toFixed(5));
  }

  if ([...search.keys()].length === 0) {
    return null;
  }

  const { signal, cleanup } = createTimedSignal(4000, externalSignal);
  try {
    const res = await fetch(`/api/open-world/context?${search.toString()}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!res.ok) {
      return null;
    }
    const data = (await res.json()) as OpenWorldContext;
    if (!data || typeof data !== 'object' || typeof data.source !== 'string') {
      return null;
    }
    return data;
  } catch {
    return null;
  } finally {
    cleanup();
  }
}

/**
 * Search worldwide roads/cities/highways via `/api/open-world/search?q=...`.
 * Returns an empty array on short queries, network failure, or timeout.
 */
export async function searchOpenWorldPlaces(
  query: string,
  externalSignal?: AbortSignal,
): Promise<Array<OpenWorldPlaceSuggestion>> {
  const cleaned = query.trim();
  if (cleaned.length < 2) {
    return [];
  }

  const { signal, cleanup } = createTimedSignal(3500, externalSignal);
  try {
    const res = await fetch(
      `/api/open-world/search?q=${encodeURIComponent(cleaned)}`,
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal,
      },
    );
    if (!res.ok) {
      return [];
    }
    const raw = (await res.json()) as
      | Array<Record<string, unknown>>
      | { places?: Array<Record<string, unknown>>; results?: Array<Record<string, unknown>> };

    const items = Array.isArray(raw)
      ? raw
      : Array.isArray(raw?.places)
        ? raw.places
        : Array.isArray(raw?.results)
          ? raw.results
          : [];

    const suggestions: OpenWorldPlaceSuggestion[] = [];
    for (const item of items) {
      const lat = Number(item.lat);
      const lng = Number(item.lng);
      const label =
        typeof item.label === 'string' && item.label.trim().length > 0
          ? item.label.trim()
          : typeof item.display_name === 'string'
            ? item.display_name.trim()
            : '';
      if (label && Number.isFinite(lat) && Number.isFinite(lng)) {
        suggestions.push({ label, lat, lng });
      }
    }
    return suggestions;
  } catch {
    return [];
  } finally {
    cleanup();
  }
}
