import type {
  CapabilitiesResponse,
  CopilotAnalyzeRequest,
  CopilotDonePayload,
  CopilotLanguage,
  CreateBeaconRequest,
  FogBeacon,
  IMDCategory,
  RendererBackend,
  SeverityLevel,
  StrandsProvider,
  ViewMode,
} from '../types/clearpath';

// ---------------------------------------------------------------------------
// Domain Constants & Visual Metadata (Unified with IMD India & Blueprint)
// ---------------------------------------------------------------------------

export interface IMDStyleMeta {
  label: string;
  shortLabel: string;
  rangeLabel: string;
  safeSpeedKmh: number;
  hex: string;
  badgeClass: string;
  dotClass: string;
  barClass: string;
  borderAccent: string;
}

export const IMD_META: Record<IMDCategory, IMDStyleMeta> = {
  VERY_DENSE: {
    label: 'Very Dense Fog',
    shortLabel: 'VERY DENSE',
    rangeLabel: '< 50 m',
    safeSpeedKmh: 25,
    hex: '#EF4444',
    badgeClass: 'bg-red-500/15 text-red-300 border-red-500/45',
    dotClass: 'bg-red-500',
    barClass: 'bg-gradient-to-r from-orange-500 to-red-500',
    borderAccent: 'border-l-red-500',
  },
  DENSE: {
    label: 'Dense Fog',
    shortLabel: 'DENSE FOG',
    rangeLabel: '50–199 m',
    safeSpeedKmh: 35,
    hex: '#F97316',
    badgeClass: 'bg-orange-500/15 text-orange-300 border-orange-500/45',
    dotClass: 'bg-orange-500',
    barClass: 'bg-gradient-to-r from-amber-400 to-orange-500',
    borderAccent: 'border-l-orange-500',
  },
  MODERATE: {
    label: 'Moderate Fog',
    shortLabel: 'MODERATE',
    rangeLabel: '200–499 m',
    safeSpeedKmh: 50,
    hex: '#FACC15',
    badgeClass: 'bg-yellow-400/15 text-yellow-200 border-yellow-400/40',
    dotClass: 'bg-yellow-400',
    barClass: 'bg-gradient-to-r from-sky-400 to-yellow-400',
    borderAccent: 'border-l-yellow-400',
  },
  SHALLOW: {
    label: 'Shallow Fog',
    shortLabel: 'SHALLOW',
    rangeLabel: '500–999 m',
    safeSpeedKmh: 70,
    hex: '#38BDF8',
    badgeClass: 'bg-sky-400/15 text-sky-300 border-sky-400/40',
    dotClass: 'bg-sky-400',
    barClass: 'bg-gradient-to-r from-emerald-400 to-sky-400',
    borderAccent: 'border-l-sky-400',
  },
  CLEAR: {
    label: 'Clear Visibility',
    shortLabel: 'CLEAR',
    rangeLabel: '≥ 1000 m',
    safeSpeedKmh: 80,
    hex: '#10B981',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
    dotClass: 'bg-emerald-400',
    barClass: 'bg-emerald-500',
    borderAccent: 'border-l-emerald-500',
  },
};

export const SEVERITY_STYLES: Record<
  SeverityLevel,
  { banner: string; pill: string; speedBadge: string; label: string }
> = {
  CRITICAL: {
    banner: 'border-red-500/45 bg-red-950/35',
    pill: 'bg-red-500/20 text-red-200 border-red-500/50',
    speedBadge: 'bg-red-500/20 text-red-200 border-red-400/40',
    label: 'CRITICAL · RED ALERT',
  },
  HIGH: {
    banner: 'border-orange-500/45 bg-orange-950/30',
    pill: 'bg-orange-500/20 text-orange-200 border-orange-500/50',
    speedBadge: 'bg-orange-500/20 text-orange-200 border-orange-400/40',
    label: 'HIGH RISK · DENSE FOG',
  },
  MODERATE: {
    banner: 'border-yellow-400/40 bg-yellow-950/25',
    pill: 'bg-yellow-400/20 text-yellow-200 border-yellow-400/45',
    speedBadge: 'bg-yellow-400/15 text-yellow-200 border-yellow-400/35',
    label: 'MODERATE CAUTION',
  },
  LOW: {
    banner: 'border-sky-400/35 bg-sky-950/25',
    pill: 'bg-sky-400/15 text-sky-200 border-sky-400/40',
    speedBadge: 'bg-sky-400/15 text-sky-200 border-sky-400/35',
    label: 'LOW RISK · SHALLOW',
  },
  CLEAR: {
    banner: 'border-emerald-500/35 bg-emerald-950/25',
    pill: 'bg-emerald-500/15 text-emerald-200 border-emerald-500/40',
    speedBadge: 'bg-emerald-500/15 text-emerald-200 border-emerald-500/35',
    label: 'CLEAR CORRIDOR',
  },
};

export interface ViewModeInfo {
  id: ViewMode;
  hotkey: string;
  label: string;
  shortLabel: string;
  viewportBadge: string;
  description: string;
}

export const VIEW_MODES: ViewModeInfo[] = [
  {
    id: 'dehaze',
    hotkey: '1',
    label: 'Atmospheric Dehaze',
    shortLabel: 'Dehaze',
    viewportBadge: 'CLEARPATH DEHAZED',
    description: 'Sky-tolerant Koschmieder DCP + Fast Guided Filter restoration',
  },
  {
    id: 'corridor',
    hotkey: '2',
    label: 'Clear-Path Corridor',
    shortLabel: 'Corridor',
    viewportBadge: 'CLEAR-PATH CORRIDOR',
    description: 'Dehazed road + cyan lane corridor guides & crimson brake-light saliency',
  },
  {
    id: 'heatmap',
    hotkey: '3',
    label: 'Fog Density Heatmap',
    shortLabel: 'Heatmap',
    viewportBadge: 'TRANSMISSION HEATMAP',
    description: 'Live optical attenuation veil 1 - t(x) proving depth physics',
  },
  {
    id: 'night_amber',
    hotkey: '4',
    label: 'Night Glare Amber',
    shortLabel: 'Night Amber',
    viewportBadge: 'NIGHT GLARE AMBER',
    description: 'Glare-safe warm amber night curve with high-beam specular roll-off',
  },
];

export const VIEW_MODE_MAP: Record<ViewMode, ViewModeInfo> = {
  dehaze: VIEW_MODES[0],
  corridor: VIEW_MODES[1],
  heatmap: VIEW_MODES[2],
  night_amber: VIEW_MODES[3],
};

export const CORRIDOR_PRESETS = [
  'Yamuna Expressway · KM 42 (Noida -> Agra)',
  'Delhi–Meerut Expy · Ghaziabad',
  'GT Karnal Road · Sonipat',
  'NH-44 · Ambala Fog Belt',
] as const;

export const DEMO_VIDEO_URLS = {
  demo_day: '/demos/dense-morning-fog.mp4',
  demo_night: '/demos/night-fog-headlights.mp4',
} as const;

export function formatRendererLabel(backend: RendererBackend): string {
  switch (backend) {
    case 'webgl2-float':
      return 'WebGL2 FP16';
    case 'webgl2-rgba8':
      return 'WebGL2 RGBA8';
    case 'canvas2d-fallback':
      return 'Canvas2D';
  }
}

export function formatProviderBadge(
  provider: StrandsProvider,
  modelId: string,
  bedrockEnabled: boolean,
): { label: string; isAwsCloud: boolean } {
  if (bedrockEnabled || provider === 'amazon-bedrock') {
    const shortModel = modelId.includes('nova-lite')
      ? 'Nova Lite'
      : modelId.includes('nova-pro')
        ? 'Nova Pro'
        : modelId.includes('nova-micro')
          ? 'Nova Micro'
          : modelId.split('.').pop() || 'Nova';
    return { label: `AWS Bedrock · ${shortModel}`, isAwsCloud: true };
  }
  switch (provider) {
    case 'strands-gemini':
      return { label: 'AWS Strands · Gemini', isAwsCloud: false };
    case 'strands-openai':
      return { label: 'AWS Strands · OpenAI', isAwsCloud: false };
    case 'strands-ollama-local':
      return { label: 'AWS Strands · Ollama Local', isAwsCloud: false };
    case 'strands-local-runtime':
    default:
      return { label: 'AWS Strands OSS · Local Runtime', isAwsCloud: false };
  }
}

// ---------------------------------------------------------------------------
// REST API Helpers
// ---------------------------------------------------------------------------

export async function fetchCapabilities(
  signal?: AbortSignal,
): Promise<CapabilitiesResponse> {
  const res = await fetch('/api/capabilities', {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!res.ok) {
    throw new Error(`Capabilities request failed (${res.status})`);
  }
  return (await res.json()) as CapabilitiesResponse;
}

export async function fetchBeacons(signal?: AbortSignal): Promise<FogBeacon[]> {
  const res = await fetch('/api/beacons', {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!res.ok) {
    throw new Error(`Beacons fetch failed (${res.status})`);
  }
  const data = (await res.json()) as FogBeacon[] | { beacons?: FogBeacon[] };
  if (Array.isArray(data)) {
    return data;
  }
  return Array.isArray(data.beacons) ? data.beacons : [];
}

export async function createBeacon(
  payload: CreateBeaconRequest,
): Promise<FogBeacon> {
  const res = await fetch('/api/beacons', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || `Beacon broadcast failed (${res.status})`);
  }
  const data = (await res.json()) as FogBeacon | { beacon?: FogBeacon };
  if ('beacon_id' in data) {
    return data;
  }
  if (data.beacon) {
    return data.beacon;
  }
  throw new Error('Malformed beacon response');
}

// ---------------------------------------------------------------------------
// SSE Stream Client for POST /api/copilot/analyze/stream
// ---------------------------------------------------------------------------

export interface CopilotStreamCallbacks {
  onToolCall: (evt: {
    step: number;
    tool: string;
    input?: Record<string, unknown>;
  }) => void;
  onToolResult: (evt: {
    step: number;
    tool: string;
    latency_ms?: number;
    summary?: string;
    data?: Record<string, unknown>;
  }) => void;
  onTextDelta: (text: string) => void;
  onDone: (payload: CopilotDonePayload) => void;
  onError: (message: string) => void;
}

function dispatchSseBlock(
  rawBlock: string,
  callbacks: CopilotStreamCallbacks,
  state: { receivedDone: boolean },
): void {
  const lines = rawBlock.split('\n');
  let eventName = 'message';
  const dataLines: string[] = [];

  for (const line of lines) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart());
    }
  }

  if (dataLines.length === 0) return;
  const dataStr = dataLines.join('\n').trim();
  if (!dataStr) return;

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(dataStr) as Record<string, unknown>;
  } catch {
    if (eventName === 'text_delta') {
      callbacks.onTextDelta(dataStr);
    }
    return;
  }

  switch (eventName) {
    case 'tool_call':
      callbacks.onToolCall({
        step: Number(parsed.step ?? 1),
        tool: String(parsed.tool ?? 'strands_tool'),
        input:
          parsed.input && typeof parsed.input === 'object'
            ? (parsed.input as Record<string, unknown>)
            : undefined,
      });
      break;

    case 'tool_result':
      callbacks.onToolResult({
        step: Number(parsed.step ?? 1),
        tool: String(parsed.tool ?? 'strands_tool'),
        latency_ms:
          parsed.latency_ms !== undefined ? Number(parsed.latency_ms) : undefined,
        summary:
          parsed.summary !== undefined ? String(parsed.summary) : undefined,
        data:
          parsed.data && typeof parsed.data === 'object'
            ? (parsed.data as Record<string, unknown>)
            : undefined,
      });
      break;

    case 'text_delta':
      if (typeof parsed.text === 'string') {
        callbacks.onTextDelta(parsed.text);
      }
      break;

    case 'done':
      state.receivedDone = true;
      callbacks.onDone(parsed as unknown as CopilotDonePayload);
      break;

    case 'error':
      callbacks.onError(
        String(parsed.message ?? parsed.error ?? 'Copilot stream error'),
      );
      break;

    default:
      // Defensive handling if backend sends untyped JSON data event containing done payload
      if ('headline' in parsed && 'driver_action' in parsed) {
        state.receivedDone = true;
        callbacks.onDone(parsed as unknown as CopilotDonePayload);
      }
      break;
  }
}

export async function streamCopilotAnalysis(
  request: CopilotAnalyzeRequest,
  callbacks: CopilotStreamCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch('/api/copilot/analyze/stream', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream, application/json',
    },
    body: JSON.stringify(request),
    signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      errText || `Copilot stream failed with HTTP ${res.status}`,
    );
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json') || !res.body) {
    const data = (await res.json()) as CopilotDonePayload;
    callbacks.onDone(data);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  const state = { receivedDone: false };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        if (block.trim().length > 0) {
          dispatchSseBlock(block, callbacks, state);
        }
        boundary = buffer.indexOf('\n\n');
      }
    }

    // Flush any remaining buffered SSE block
    const tail = (buffer + decoder.decode()).replace(/\r\n/g, '\n').trim();
    if (tail.length > 0) {
      dispatchSseBlock(tail, callbacks, state);
    }

    if (!state.receivedDone && !signal?.aborted) {
      callbacks.onError('Stream ended before Copilot completed synthesis.');
    }
  } finally {
    reader.releaseLock();
  }
}

// ---------------------------------------------------------------------------
// Voice Alert Playback (Amazon Polly MP3 Base64 -> Web Speech API en-IN/hi-IN)
// ---------------------------------------------------------------------------

let activeAudioEl: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;
let activeSpeechCleanup: (() => void) | null = null;

export function stopVoiceAlert(): void {
  if (activeSpeechCleanup) {
    const cleanup = activeSpeechCleanup;
    activeSpeechCleanup = null;
    cleanup();
  }
  if (activeAudioEl) {
    try {
      activeAudioEl.pause();
      activeAudioEl.currentTime = 0;
    } catch {
      // ignore cleanup error
    }
    activeAudioEl = null;
  }
  if (activeAudioUrl) {
    URL.revokeObjectURL(activeAudioUrl);
    activeAudioUrl = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore cleanup error
    }
  }
}

function speakWithWebSpeech(
  text: string,
  language: CopilotLanguage,
): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      resolve();
      return;
    }

    let settled = false;
    let startCheckTimer: number | null = null;
    let pollTimer: number | null = null;
    let maxTimeoutTimer: number | null = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (startCheckTimer !== null) window.clearTimeout(startCheckTimer);
      if (pollTimer !== null) window.clearInterval(pollTimer);
      if (maxTimeoutTimer !== null) window.clearTimeout(maxTimeoutTimer);
      if (activeSpeechCleanup === finish) {
        activeSpeechCleanup = null;
      }
      resolve();
    };

    activeSpeechCleanup = finish;

    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = language;
      utterance.rate = 1.03;
      utterance.pitch = 1.0;

      const voices = window.speechSynthesis.getVoices();
      const normalized = language.toLowerCase();
      const langPrefix = normalized.split('-')[0];
      const preferred =
        voices.find((v) => v.lang.toLowerCase() === normalized) ||
        voices.find((v) => v.lang.toLowerCase().includes('en-in')) ||
        voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix)) ||
        voices.find((v) => v.lang.toLowerCase().startsWith('en'));

      if (preferred) {
        utterance.voice = preferred;
      }

      utterance.onend = () => finish();
      utterance.onerror = () => finish();

      window.speechSynthesis.speak(utterance);

      // Headless / autoplay-blocked / muted safety guard:
      // If speechSynthesis never enters speaking/pending within 750ms, resolve cleanly.
      startCheckTimer = window.setTimeout(() => {
        if (
          !window.speechSynthesis.speaking &&
          !window.speechSynthesis.pending
        ) {
          finish();
          return;
        }
        // Poll lightly in case the browser drops the onend event after finishing.
        pollTimer = window.setInterval(() => {
          if (
            !window.speechSynthesis.speaking &&
            !window.speechSynthesis.pending
          ) {
            finish();
          }
        }, 400);
      }, 750);

      // Hard upper bound so UI can never stay stuck on "Stop Audio"
      const maxDurationMs = Math.max(4000, Math.min(20000, text.length * 115));
      maxTimeoutTimer = window.setTimeout(() => {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
        finish();
      }, maxDurationMs);
    } catch {
      finish();
    }
  });
}

export async function playVoiceAlert(
  spokenText: string,
  audioBase64: string | null | undefined,
  language: CopilotLanguage = 'en-IN',
): Promise<'polly' | 'web-speech'> {
  stopVoiceAlert();

  if (audioBase64 && audioBase64.trim().length > 32) {
    try {
      const cleanB64 = audioBase64.replace(/^data:audio\/[^;]+;base64,/, '');
      const binaryStr = atob(cleanB64);
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i += 1) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: 'audio/mpeg' });
      const objectUrl = URL.createObjectURL(blob);
      activeAudioUrl = objectUrl;

      const audio = new Audio(objectUrl);
      activeAudioEl = audio;

      await new Promise<void>((resolve, reject) => {
        audio.onended = () => resolve();
        audio.onerror = () => reject(new Error('Polly MP3 playback error'));
        audio.play().catch(reject);
      });

      stopVoiceAlert();
      return 'polly';
    } catch {
      stopVoiceAlert();
      // Fall through cleanly to Web Speech API
    }
  }

  if (spokenText.trim().length > 0) {
    await speakWithWebSpeech(spokenText, language);
  }
  return 'web-speech';
}
