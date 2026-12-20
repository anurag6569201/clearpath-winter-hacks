import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CapabilitiesResponse,
  CopilotDonePayload,
  CopilotLanguage,
  DehazeParams,
  FogBeacon,
  FogTelemetry,
  InputSource,
  RendererBackend,
  ToolTraceStep,
  ViewMode,
} from './types/clearpath';
import {
  DEFAULT_CORRIDOR,
  createBeacon,
  fetchBeacons,
  fetchCapabilities,
  IMD_META,
  playVoiceAlert,
  stopVoiceAlert,
  streamCopilotAnalysis,
} from './services/api';
import { downloadBlob } from './services/videoExporter';
import {
  fetchOpenWorldContext,
  type OpenWorldContext,
} from './services/openWorld';
import type { HazardAnalysisResult } from './vision/LiveHazardDetector';
import {
  findNearestBeacon,
  useGpsTelemetry,
} from './hooks/useGpsTelemetry';
import {
  useVoiceCommands,
  type VoiceCommand,
} from './hooks/useVoiceCommands';
import { TopBar } from './components/TopBar';
import { TelemetryStrip } from './components/TelemetryStrip';
import {
  SplitViewport,
  type SplitViewportHandle,
} from './components/SplitViewport';
import { CopilotPanel } from './components/CopilotPanel';
import { ArchitectureModal } from './components/ArchitectureModal';
import { DriveModeHUD } from './components/DriveModeHUD';
import {
  FogMapModal,
  type BroadcastLocationPayload,
} from './components/FogMapModal';

const AUTO_WATCH_INTERVAL_SEC = 12;
const DEMO_SPEED_STEPS: Array<number | null> = [null, 0, 45, 75];

function DriveModeLiveMirror({
  viewportRef,
}: {
  viewportRef: React.RefObject<SplitViewportHandle | null>;
}) {
  const mirrorCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let rafId = 0;
    let lastDrawMs = 0;

    const draw = (nowMs: number) => {
      rafId = requestAnimationFrame(draw);
      if (nowMs - lastDrawMs < 32) return;
      lastDrawMs = nowMs;

      const target = mirrorCanvasRef.current;
      const sources = viewportRef.current?.getCanvases();
      if (!target || !sources?.canvas) return;

      const src = sources.canvas;
      if (src.width === 0 || src.height === 0) return;

      if (target.width !== src.width || target.height !== src.height) {
        target.width = src.width;
        target.height = src.height;
      }

      const ctx = target.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(src, 0, 0, target.width, target.height);
      if (
        sources.overlayCanvas &&
        sources.overlayCanvas.width > 0 &&
        sources.overlayCanvas.height > 0
      ) {
        ctx.drawImage(
          sources.overlayCanvas,
          0,
          0,
          target.width,
          target.height,
        );
      }
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [viewportRef]);

  return (
    <canvas
      ref={mirrorCanvasRef}
      className="block h-full w-full object-cover"
    />
  );
}

export function App() {
  const viewportRef = useRef<SplitViewportHandle | null>(null);
  const latestTelemetryRef = useRef<FogTelemetry | null>(null);
  const analysisAbortRef = useRef<AbortController | null>(null);
  const geocodeAbortRef = useRef<AbortController | null>(null);
  const openWorldAbortRef = useRef<AbortController | null>(null);
  const uploadedUrlRef = useRef<string | null>(null);
  const voiceEnabledRef = useRef(true);
  const languageRef = useRef<CopilotLanguage>('en-IN');

  // Input source & uploaded local media state
  const [inputSource, setInputSource] = useState<InputSource>('demo_day');
  const [uploadedFile, setUploadedFile] = useState<{
    url: string;
    name: string;
    kind: 'video' | 'image';
  } | null>(null);

  // WebGL2 vision parameters
  const [dehazeParams, setDehazeParams] = useState<DehazeParams>({
    strength: 0.92,
    viewMode: 'dehaze',
    splitX: 0.5,
    simFogDensity: 0,
    amberGain: 1.0,
    autoSweep: false,
  });

  // Live telemetry & renderer info
  const [telemetry, setTelemetry] = useState<FogTelemetry | null>(null);
  const [rendererInfo, setRendererInfo] = useState<{
    backend: RendererBackend;
    renderer: string;
  }>({
    backend: 'webgl2-float',
    renderer: 'WebGL2 Edge GPU',
  });

  // Backend capabilities & health
  const [capabilities, setCapabilities] = useState<CapabilitiesResponse | null>(
    null,
  );
  const [backendOnline, setBackendOnline] = useState(true);

  // Voice & Copilot configuration
  const [corridor, setCorridor] = useState<string>(DEFAULT_CORRIDOR);
  const [isLocatingPath, setIsLocatingPath] = useState(false);
  const [openWorldContext, setOpenWorldContext] =
    useState<OpenWorldContext | null>(null);
  const [isLoadingOpenWorld, setIsLoadingOpenWorld] = useState(false);
  const [language, setLanguage] = useState<CopilotLanguage>('en-IN');
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isArchModalOpen, setIsArchModalOpen] = useState(false);
  const [isDriveModeOpen, setIsDriveModeOpen] = useState(false);
  const [isFogMapOpen, setIsFogMapOpen] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<'environment' | 'user'>(
    'environment',
  );
  const [isRecording, setIsRecording] = useState(false);
  const [recordingElapsedMs, setRecordingElapsedMs] = useState(0);
  const [hazardAnalysis, setHazardAnalysis] =
    useState<HazardAnalysisResult | null>(null);

  // Live AWS Strands Copilot state
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [autoWatch, setAutoWatch] = useState(false);
  const [autoWatchCountdown, setAutoWatchCountdown] = useState(
    AUTO_WATCH_INTERVAL_SEC,
  );
  const [toolTrace, setToolTrace] = useState<ToolTraceStep[]>([]);
  const [streamingText, setStreamingText] = useState('');
  const [copilotResult, setCopilotResult] =
    useState<CopilotDonePayload | null>(null);
  const [copilotError, setCopilotError] = useState<string | null>(null);

  // Crowdsourced Fog Patch Beacons state
  const [beacons, setBeacons] = useState<FogBeacon[]>([]);
  const [isBroadcastingBeacon, setIsBroadcastingBeacon] = useState(false);
  const [beaconSuccessId, setBeaconSuccessId] = useState<string | null>(null);
  const [beaconError, setBeaconError] = useState<string | null>(null);

  voiceEnabledRef.current = voiceEnabled;
  languageRef.current = language;

  // Derived safe speed limit (Copilot recommendation -> live IMD telemetry -> default 35 km/h)
  const safeSpeedKmh =
    copilotResult?.recommended_max_kmh ??
    (telemetry ? IMD_META[telemetry.imd_category].safeSpeedKmh : 35);

  // Live GPS telemetry + desktop Demo Speed simulator + overspeed alert chime
  const gps = useGpsTelemetry({
    safeSpeedKmh,
    soundEnabled: voiceEnabled,
  });

  const handleCycleDemoSpeed = useCallback(() => {
    const idx = DEMO_SPEED_STEPS.indexOf(gps.simulatedSpeedKmh);
    const next = DEMO_SPEED_STEPS[(idx + 1) % DEMO_SPEED_STEPS.length];
    gps.setSimulatedSpeedKmh(next);
  }, [gps]);

  const nearestBeaconText = useMemo(() => {
    if (beacons.length === 0) return null;
    if (gps.lat !== null && gps.lng !== null) {
      const nearest = findNearestBeacon(gps.lat, gps.lng, beacons);
      if (nearest) {
        const imdLabel = IMD_META[nearest.beacon.imd_category].label;
        return `${imdLabel} fog · ${nearest.distanceKm.toFixed(1)} km ahead (${nearest.beacon.corridor})`;
      }
    }
    const latest = beacons[0];
    return `${IMD_META[latest.imd_category].label} fog reported · ${latest.corridor}`;
  }, [beacons, gps.lat, gps.lng]);

  const handleToggleCameraFacing = useCallback(() => {
    setCameraFacing((prev) =>
      prev === 'environment' ? 'user' : 'environment',
    );
  }, []);

  const handleRecordingStateChange = useCallback(
    (recording: boolean, elapsedMs: number) => {
      setIsRecording(recording);
      setRecordingElapsedMs(elapsedMs);
    },
    [],
  );

  const handleToggleRecord = useCallback(async () => {
    if (isRecording) {
      const result = await viewportRef.current?.stopRecording();
      if (result) {
        downloadBlob(result.blob, result.filename);
      }
    } else {
      viewportRef.current?.startRecording();
    }
  }, [isRecording]);

  // Fetch capabilities + initial beacons on boot
  const loadCapabilities = useCallback(async () => {
    try {
      const caps = await fetchCapabilities();
      setCapabilities(caps);
      setBackendOnline(true);
    } catch {
      setBackendOnline(false);
    }
  }, []);

  const loadBeacons = useCallback(async () => {
    try {
      const list = await fetchBeacons();
      setBeacons(list);
    } catch {
      // ignore if backend not yet up
    }
  }, []);

  useEffect(() => {
    void loadCapabilities();
    void loadBeacons();
  }, [loadCapabilities, loadBeacons]);

  // Clean up object URLs & active speech on unmount
  useEffect(() => {
    return () => {
      analysisAbortRef.current?.abort();
      geocodeAbortRef.current?.abort();
      openWorldAbortRef.current?.abort();
      stopVoiceAlert();
      if (uploadedUrlRef.current) {
        URL.revokeObjectURL(uploadedUrlRef.current);
      }
    };
  }, []);

  // Debounced Open-World OSM + Open-Meteo context lookup for custom paths or GPS fix
  useEffect(() => {
    const trimmed = corridor.trim();
    const isCustomQuery =
      trimmed.length >= 3 && trimmed !== DEFAULT_CORRIDOR && !trimmed.startsWith('GPS ');
    const hasGps = gps.lat !== null && gps.lng !== null;

    if (!isCustomQuery && !hasGps) {
      return;
    }

    const timer = window.setTimeout(() => {
      openWorldAbortRef.current?.abort();
      const controller = new AbortController();
      openWorldAbortRef.current = controller;
      setIsLoadingOpenWorld(true);

      void fetchOpenWorldContext(
        isCustomQuery
          ? { query: trimmed }
          : { lat: gps.lat ?? undefined, lng: gps.lng ?? undefined },
        controller.signal,
      )
        .then((ctx) => {
          if (!controller.signal.aborted && ctx) {
            setOpenWorldContext(ctx);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setIsLoadingOpenWorld(false);
          }
        });
    }, 600);

    return () => {
      window.clearTimeout(timer);
    };
  }, [corridor, gps.lat, gps.lng]);

  // Telemetry callback from SplitViewport
  const handleTelemetry = useCallback((next: FogTelemetry) => {
    latestTelemetryRef.current = next;
    setTelemetry(next);
  }, []);

  const handleRendererInfo = useCallback(
    (info: { backend: RendererBackend; renderer: string }) => {
      setRendererInfo(info);
    },
    [],
  );

  // Voice playback wrappers
  const triggerVoicePlayback = useCallback(
    async (
      spokenText: string,
      audioBase64: string | null | undefined,
      lang: CopilotLanguage,
    ) => {
      if (!spokenText.trim() && !audioBase64) return;
      setIsSpeaking(true);
      try {
        await playVoiceAlert(spokenText, audioBase64, lang);
      } finally {
        setIsSpeaking(false);
      }
    },
    [],
  );

  const handleStopVoice = useCallback(() => {
    stopVoiceAlert();
    setIsSpeaking(false);
  }, []);

  const handleToggleVoice = useCallback(() => {
    setVoiceEnabled((prev) => {
      const next = !prev;
      if (!next) {
        stopVoiceAlert();
        setIsSpeaking(false);
      }
      return next;
    });
  }, []);

  const handleToggleLanguage = useCallback(() => {
    setLanguage((prev) => (prev === 'en-IN' ? 'hi-IN' : 'en-IN'));
  }, []);

  const handleDetectLocation = useCallback(async () => {
    setIsLocatingPath(true);
    geocodeAbortRef.current?.abort();

    const formatCoordsLabel = (lat: number, lng: number) =>
      `GPS ${lat.toFixed(4)}, ${lng.toFixed(4)}`;

    const resolveCoordinates = async (): Promise<{
      lat: number;
      lng: number;
    } | null> => {
      if (gps.lat !== null && gps.lng !== null) {
        return { lat: gps.lat, lng: gps.lng };
      }
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        return null;
      }
      return new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (pos) =>
            resolve({
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
            }),
          () => resolve(null),
          { enableHighAccuracy: true, timeout: 5000, maximumAge: 15000 },
        );
      });
    };

    try {
      const coords = await resolveCoordinates();
      if (!coords) {
        setCorridor((prev) => prev.trim() || DEFAULT_CORRIDOR);
        return;
      }

      const fallbackLabel = formatCoordsLabel(coords.lat, coords.lng);
      const controller = new AbortController();
      geocodeAbortRef.current = controller;

      try {
        const ctx = await fetchOpenWorldContext(
          { lat: coords.lat, lng: coords.lng },
          controller.signal,
        );
        if (ctx) {
          setOpenWorldContext(ctx);
          const resolvedLabel =
            ctx.location?.label ||
            [ctx.location?.road, ctx.location?.city].filter(Boolean).join(' · ') ||
            fallbackLabel;
          setCorridor(resolvedLabel);
        } else {
          setCorridor(fallbackLabel);
        }
      } catch {
        setCorridor(fallbackLabel);
      } finally {
        if (geocodeAbortRef.current === controller) {
          geocodeAbortRef.current = null;
        }
      }
    } finally {
      setIsLocatingPath(false);
    }
  }, [gps.lat, gps.lng]);
  // Source switching & local file upload
  const handleSelectSource = useCallback((source: InputSource) => {
    setInputSource(source);
    if (source === 'demo_night' || source === 'demo_day') {
      setDehazeParams((prev) => ({ ...prev, simFogDensity: 0 }));
    }
  }, []);

  const handleUploadFile = useCallback((file: File) => {
    const isImage = file.type.startsWith('image/');
    const isVideo = file.type.startsWith('video/');
    if (!isImage && !isVideo) return;

    if (uploadedUrlRef.current) {
      URL.revokeObjectURL(uploadedUrlRef.current);
    }
    const url = URL.createObjectURL(file);
    uploadedUrlRef.current = url;
    setUploadedFile({
      url,
      name: file.name,
      kind: isImage ? 'image' : 'video',
    });
    setInputSource('upload');
  }, []);

  // Vision parameter updaters
  const handleViewModeChange = useCallback((viewMode: ViewMode) => {
    setDehazeParams((prev) => ({ ...prev, viewMode }));
  }, []);

  const handleStrengthChange = useCallback((strength: number) => {
    setDehazeParams((prev) => ({ ...prev, strength }));
  }, []);

  const handleSplitChange = useCallback((splitX: number) => {
    setDehazeParams((prev) => ({ ...prev, splitX }));
  }, []);

  const handleAutoSweepChange = useCallback((autoSweep: boolean) => {
    setDehazeParams((prev) => ({ ...prev, autoSweep }));
  }, []);

  const handleSimFogChange = useCallback((simFogDensity: number) => {
    setDehazeParams((prev) => ({ ...prev, simFogDensity }));
  }, []);

  // Trigger AWS Strands Fog Copilot SSE Stream
  const handleAnalyzePath = useCallback(async () => {
    analysisAbortRef.current?.abort();
    const controller = new AbortController();
    analysisAbortRef.current = controller;

    setIsAnalyzing(true);
    setCopilotError(null);
    setToolTrace([]);
    setStreamingText('');

    const t = latestTelemetryRef.current ?? {
      visibility_m: 42,
      imd_category: 'VERY_DENSE' as const,
      fog_density_pct: 82.0,
      contrast_gain_pct: 165.0,
      raw_rms_contrast: 0.14,
      defog_rms_contrast: 0.37,
      raw_edge_density_pct: 19.0,
      defog_edge_density_pct: 62.0,
      saturation_clip_pct: 0.8,
      brake_lights_detected: 0,
      corridor_confidence: 0.72,
      fps: 60,
      frame_ms: 3.1,
      airlight_rgb: [0.85, 0.87, 0.9] as [number, number, number],
    };

    const snapshots = viewportRef.current?.captureCleanSnapshots(640) ?? null;
    const stripDataUri = (b64: string | undefined | null): string | null =>
      b64 ? b64.replace(/^data:image\/[^;]+;base64,/, '') : null;
    let publishedBeaconDuringRun = false;

    try {
      await streamCopilotAnalysis(
        {
          telemetry: {
            visibility_m: Number(t.visibility_m.toFixed(1)),
            imd_category: t.imd_category,
            fog_density_pct: Number(t.fog_density_pct.toFixed(1)),
            contrast_gain_pct: Number(t.contrast_gain_pct.toFixed(1)),
            raw_rms_contrast: Number(t.raw_rms_contrast.toFixed(3)),
            defog_rms_contrast: Number(t.defog_rms_contrast.toFixed(3)),
            raw_edge_density_pct: Number(t.raw_edge_density_pct.toFixed(1)),
            defog_edge_density_pct: Number(t.defog_edge_density_pct.toFixed(1)),
            saturation_clip_pct: Number(t.saturation_clip_pct.toFixed(2)),
            brake_lights_detected: t.brake_lights_detected,
            corridor_confidence: Number(t.corridor_confidence.toFixed(2)),
            fps: Number(t.fps.toFixed(1)),
            frame_ms: Number(t.frame_ms.toFixed(2)),
            airlight_rgb: t.airlight_rgb,
          },
          corridor: corridor.trim() || DEFAULT_CORRIDOR,
          language: languageRef.current,
          defogged_jpeg_b64: stripDataUri(snapshots?.defoggedJpegB64),
          raw_jpeg_b64: stripDataUri(snapshots?.rawJpegB64),
          lat: gps.lat ?? openWorldContext?.location?.lat ?? null,
          lng: gps.lng ?? openWorldContext?.location?.lng ?? null,
        },
        {
          onToolCall: (evt) => {
            if (evt.tool === 'publish_fog_hazard_beacon') {
              publishedBeaconDuringRun = true;
            }
            setToolTrace((prev) => {
              const idx = prev.findIndex(
                (s) => s.step === evt.step && s.tool === evt.tool,
              );
              const nextStep: ToolTraceStep = {
                step: evt.step,
                tool: evt.tool,
                status: 'running',
                input: evt.input,
              };
              if (idx >= 0) {
                const clone = [...prev];
                clone[idx] = { ...clone[idx], ...nextStep };
                return clone;
              }
              return [...prev, nextStep];
            });
          },
          onToolResult: (evt) => {
            if (evt.tool === 'publish_fog_hazard_beacon') {
              publishedBeaconDuringRun = true;
            }
            setToolTrace((prev) => {
              const idx = prev.findIndex(
                (s) => s.step === evt.step && s.tool === evt.tool,
              );
              const updated: ToolTraceStep = {
                step: evt.step,
                tool: evt.tool,
                status: 'done',
                latency_ms: evt.latency_ms,
                summary: evt.summary,
                data: evt.data,
              };
              if (idx >= 0) {
                const clone = [...prev];
                clone[idx] = { ...clone[idx], ...updated };
                return clone;
              }
              return [...prev, updated];
            });
          },
          onTextDelta: (chunk) => {
            setStreamingText((prev) => prev + chunk);
          },
          onDone: (payload) => {
            setBackendOnline(true);
            setCopilotResult(payload);
            setToolTrace((prev) =>
              prev.map((step) =>
                step.status === 'running' ? { ...step, status: 'done' } : step,
              ),
            );
            if (publishedBeaconDuringRun) {
              void loadBeacons();
            }
            if (voiceEnabledRef.current) {
              void triggerVoicePlayback(
                payload.spoken_text,
                payload.audio_base64,
                languageRef.current,
              );
            }
          },
          onError: (msg) => {
            setCopilotError(msg);
          },
        },
        controller.signal,
      );
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setBackendOnline(false);
      setCopilotError(
        err instanceof Error
          ? err.message
          : 'Unable to reach AWS Strands Copilot backend on /api.',
      );
    } finally {
      if (analysisAbortRef.current === controller) {
        setIsAnalyzing(false);
      }
    }
  }, [
    corridor,
    gps.lat,
    gps.lng,
    openWorldContext?.location?.lat,
    openWorldContext?.location?.lng,
    loadBeacons,
    triggerVoicePlayback,
  ]);

  // Auto-Watch (12s interval)
  useEffect(() => {
    if (!autoWatch) {
      setAutoWatchCountdown(AUTO_WATCH_INTERVAL_SEC);
      return;
    }

    const timer = window.setInterval(() => {
      setAutoWatchCountdown((prev) => {
        if (prev <= 1) {
          if (!isAnalyzing) {
            void handleAnalyzePath();
          }
          return AUTO_WATCH_INTERVAL_SEC;
        }
        return prev - 1;
      });
    }, 1000);

    return () => window.clearInterval(timer);
  }, [autoWatch, isAnalyzing, handleAnalyzePath]);

  // 1-Click Share Corridor Fog Alert Beacon (also used by FogMapModal & DriveModeHUD)
  const handleBroadcastBeacon = useCallback(
    async (override?: Partial<BroadcastLocationPayload>) => {
      setIsBroadcastingBeacon(true);
      setBeaconError(null);
      const t = latestTelemetryRef.current;
      const visM = t ? Math.round(t.visibility_m) : 42;
      const imdCat = t?.imd_category ?? 'VERY_DENSE';
      const fogPct = t ? Number(t.fog_density_pct.toFixed(1)) : 82.0;
      const imdLabel = IMD_META[imdCat].label;
      const targetCorridor =
        (override?.corridor ?? corridor).trim() || DEFAULT_CORRIDOR;
      const targetLat =
        override?.lat ?? gps.lat ?? openWorldContext?.location?.lat ?? null;
      const targetLng =
        override?.lng ?? gps.lng ?? openWorldContext?.location?.lng ?? null;

      try {
        const created = await createBeacon({
          corridor: targetCorridor,
          visibility_m: visM,
          imd_category: imdCat,
          fog_density_pct: fogPct,
          summary: `${imdLabel} (~${visM}m visibility, ${fogPct}% veil) reported via ClearPath`,
          lat: targetLat,
          lng: targetLng,
        });
        setBeacons((prev) => [
          created,
          ...prev.filter((b) => b.beacon_id !== created.beacon_id),
        ]);
        setBeaconSuccessId(created.beacon_id);
        window.setTimeout(() => {
          setBeaconSuccessId((cur) =>
            cur === created.beacon_id ? null : cur,
          );
        }, 3200);
      } catch (err: unknown) {
        setBeaconError(
          err instanceof Error
            ? err.message
            : 'Failed to share fog alert.',
        );
      } finally {
        setIsBroadcastingBeacon(false);
      }
    },
    [
      corridor,
      gps.lat,
      gps.lng,
      openWorldContext?.location?.lat,
      openWorldContext?.location?.lng,
    ],
  );

  // Hands-free Web Speech voice commands
  const handleVoiceCommand = useCallback(
    (command: VoiceCommand) => {
      switch (command) {
        case 'analyze':
          if (!isAnalyzing) {
            void handleAnalyzePath();
          }
          break;
        case 'report_fog':
          void handleBroadcastBeacon();
          break;
        case 'drive_mode':
          setIsDriveModeOpen((prev) => !prev);
          break;
        case 'toggle_record':
          void handleToggleRecord();
          break;
        case 'open_map':
          setIsFogMapOpen((prev) => !prev);
          break;
      }
    },
    [isAnalyzing, handleAnalyzePath, handleBroadcastBeacon, handleToggleRecord],
  );

  const voiceCommands = useVoiceCommands({
    onCommand: handleVoiceCommand,
    lang: language,
  });

  // Global Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isArchModalOpen) {
          e.preventDefault();
          setIsArchModalOpen(false);
        } else if (isFogMapOpen) {
          e.preventDefault();
          setIsFogMapOpen(false);
        } else if (isDriveModeOpen) {
          e.preventDefault();
          setIsDriveModeOpen(false);
        }
        return;
      }

      if (isArchModalOpen || isFogMapOpen || isDriveModeOpen) return;

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? '';
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;

      switch (e.key) {
        case '1':
          e.preventDefault();
          handleViewModeChange('dehaze');
          break;
        case '2':
          e.preventDefault();
          handleViewModeChange('corridor');
          break;
        case '3':
          e.preventDefault();
          handleViewModeChange('heatmap');
          break;
        case '4':
          e.preventDefault();
          handleViewModeChange('night_amber');
          break;
        case ' ':
          if (tag !== 'BUTTON') {
            e.preventDefault();
            viewportRef.current?.togglePlayPause();
          }
          break;
        case 'a':
        case 'A':
          e.preventDefault();
          setDehazeParams((prev) => ({ ...prev, autoSweep: !prev.autoSweep }));
          break;
        case 'm':
        case 'M':
          e.preventDefault();
          handleToggleVoice();
          break;
        case 'd':
        case 'D':
          e.preventDefault();
          setIsDriveModeOpen((prev) => !prev);
          break;
        case 'Enter':
          if (tag !== 'BUTTON' && !isAnalyzing) {
            e.preventDefault();
            void handleAnalyzePath();
          }
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isArchModalOpen,
    isFogMapOpen,
    isDriveModeOpen,
    isAnalyzing,
    handleViewModeChange,
    handleToggleVoice,
    handleAnalyzePath,
  ]);

  return (
    <div className="flex min-h-screen lg:h-screen w-screen flex-col bg-[#0F1115] text-[#F3F4F6] lg:overflow-hidden">
      {/* Minimal 56px Classic Header */}
      <TopBar
        inputSource={inputSource}
        uploadedFileName={uploadedFile?.name ?? null}
        onSelectSource={handleSelectSource}
        onUploadFile={handleUploadFile}
        voiceEnabled={voiceEnabled}
        isSpeaking={isSpeaking}
        language={language}
        onToggleVoice={handleToggleVoice}
        onToggleLanguage={handleToggleLanguage}
        onOpenArchitecture={() => setIsArchModalOpen(true)}
        onOpenDriveMode={() => setIsDriveModeOpen(true)}
        onOpenFogMap={() => setIsFogMapOpen(true)}
        beaconCount={beacons.length}
        isRecording={isRecording}
        recordingElapsedMs={recordingElapsedMs}
        onToggleRecord={() => void handleToggleRecord()}
        isVoiceCmdSupported={voiceCommands.isSupported}
        isVoiceCmdListening={voiceCommands.isListening}
        onToggleVoiceCommand={voiceCommands.toggle}
      />

      {/* Main Split Workspace (68–69% Hero Video Stage / 31–32% AWS Fog Assistant Sidebar) */}
      <main className="flex flex-1 min-h-0 flex-col gap-4 p-4 lg:flex-row lg:gap-5 lg:px-6 lg:py-4 lg:overflow-hidden">
        {/* Left Column: Hero Video Frame + Unified Control Bar + Quiet Borderless Metrics Strip */}
        <div className="flex min-h-0 min-w-0 flex-col gap-3 lg:w-[68%] xl:w-[69%]">
          <SplitViewport
            ref={viewportRef}
            inputSource={inputSource}
            cameraFacing={cameraFacing}
            egoSpeedKmh={gps.speedKmh}
            uploadedFile={uploadedFile}
            params={dehazeParams}
            telemetry={telemetry}
            onViewModeChange={handleViewModeChange}
            onStrengthChange={handleStrengthChange}
            onSplitChange={handleSplitChange}
            onAutoSweepChange={handleAutoSweepChange}
            onSimFogChange={handleSimFogChange}
            onTelemetry={handleTelemetry}
            onHazardAnalysis={setHazardAnalysis}
            onRecordingStateChange={handleRecordingStateChange}
            onRecordingError={(msg) => setCopilotError(msg)}
            onRendererInfo={handleRendererInfo}
            onDropFile={handleUploadFile}
            onFallbackToDemo={() => handleSelectSource('demo_day')}
          />

          <TelemetryStrip
            telemetry={telemetry}
            rendererInfo={rendererInfo}
            speedKmh={gps.speedKmh}
            safeSpeedKmh={safeSpeedKmh}
            isOverspeeding={gps.isOverspeeding}
            simulatedSpeedKmh={gps.simulatedSpeedKmh}
            onCycleDemoSpeed={handleCycleDemoSpeed}
            hazardAnalysis={hazardAnalysis}
          />
        </div>

        {/* Right Column: One Cohesive AWS Fog Assistant Sidebar with Segmented Tabs */}
        <aside
          aria-label="AWS Fog Assistant Sidebar"
          className="flex min-h-0 flex-col lg:w-[32%] xl:w-[31%]"
        >
          <CopilotPanel
            capabilities={capabilities}
            backendOnline={backendOnline}
            onRetryCapabilities={() => void loadCapabilities()}
            corridor={corridor}
            onCorridorChange={setCorridor}
            onDetectLocation={() => void handleDetectLocation()}
            isLocatingPath={isLocatingPath}
            openWorldContext={openWorldContext}
            isLoadingOpenWorld={isLoadingOpenWorld}
            language={language}
            isAnalyzing={isAnalyzing}
            autoWatch={autoWatch}
            autoWatchCountdown={autoWatchCountdown}
            onToggleAutoWatch={() => setAutoWatch((prev) => !prev)}
            onAnalyzeNow={() => void handleAnalyzePath()}
            toolTrace={toolTrace}
            streamingText={streamingText}
            result={copilotResult}
            error={copilotError}
            isSpeaking={isSpeaking}
            onReplayVoice={() => {
              if (copilotResult) {
                void triggerVoicePlayback(
                  copilotResult.spoken_text,
                  copilotResult.audio_base64,
                  language,
                );
              }
            }}
            onStopVoice={handleStopVoice}
            telemetry={telemetry}
            beacons={beacons}
            isBroadcastingBeacon={isBroadcastingBeacon}
            beaconSuccessId={beaconSuccessId}
            beaconError={beaconError}
            onBroadcastBeacon={() => void handleBroadcastBeacon()}
          />
        </aside>
      </main>

      {/* Calm Editorial 3-Column AWS Architecture Modal */}
      <ArchitectureModal
        isOpen={isArchModalOpen}
        onClose={() => setIsArchModalOpen(false)}
        capabilities={capabilities}
      />

      {/* Full-Screen Mobile / Windshield Drive Mode HUD */}
      <DriveModeHUD
        isOpen={isDriveModeOpen}
        onClose={() => setIsDriveModeOpen(false)}
        telemetry={telemetry}
        liveSpeedKmh={gps.speedKmh}
        isOverspeeding={gps.isOverspeeding}
        nearestBeaconText={nearestBeaconText}
        isVoiceListening={voiceCommands.isListening}
        onToggleVoiceCommand={voiceCommands.toggle}
        onAnalyzeNow={() => void handleAnalyzePath()}
        onBroadcastBeacon={() => void handleBroadcastBeacon()}
        cameraFacing={cameraFacing}
        onToggleCameraFacing={handleToggleCameraFacing}
        recommendedMaxKmh={safeSpeedKmh}
      >
        <DriveModeLiveMirror viewportRef={viewportRef} />
      </DriveModeHUD>

      {/* Live Highway Fog Patch Beacon Map Modal */}
      <FogMapModal
        isOpen={isFogMapOpen}
        onClose={() => setIsFogMapOpen(false)}
        beacons={beacons}
        userLat={gps.lat}
        userLng={gps.lng}
        gpsStatus={gps.status}
        currentSpeedKmh={gps.speedKmh}
        safeSpeedKmh={safeSpeedKmh}
        isOverspeeding={gps.isOverspeeding}
        activeCorridor={corridor.trim() || DEFAULT_CORRIDOR}
        onBroadcastHere={(payload) => handleBroadcastBeacon(payload)}
        isBroadcasting={isBroadcastingBeacon}
      />
    </div>
  );
}

export default App;
