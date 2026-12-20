import { useCallback, useEffect, useRef, useState } from 'react';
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
  CORRIDOR_PRESETS,
  createBeacon,
  fetchBeacons,
  fetchCapabilities,
  IMD_META,
  playVoiceAlert,
  stopVoiceAlert,
  streamCopilotAnalysis,
} from './services/api';
import { TopBar } from './components/TopBar';
import { TelemetryStrip } from './components/TelemetryStrip';
import {
  SplitViewport,
  type SplitViewportHandle,
} from './components/SplitViewport';
import { ViewModeBar } from './components/ViewModeBar';
import { CopilotPanel } from './components/CopilotPanel';
import { ProofAndBeaconCard } from './components/ProofAndBeaconCard';
import { ArchitectureModal } from './components/ArchitectureModal';

const AUTO_WATCH_INTERVAL_SEC = 12;

export function App() {
  const viewportRef = useRef<SplitViewportHandle | null>(null);
  const latestTelemetryRef = useRef<FogTelemetry | null>(null);
  const analysisAbortRef = useRef<AbortController | null>(null);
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
  const [corridor, setCorridor] = useState<string>(CORRIDOR_PRESETS[0]);
  const [language, setLanguage] = useState<CopilotLanguage>('en-IN');
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isArchModalOpen, setIsArchModalOpen] = useState(false);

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
      stopVoiceAlert();
      if (uploadedUrlRef.current) {
        URL.revokeObjectURL(uploadedUrlRef.current);
      }
    };
  }, []);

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

  // Source switching & local file upload
  const handleSelectSource = useCallback((source: InputSource) => {
    setInputSource(source);
    // Automatically select Night Glare Amber when switching to night glare clip,
    // and return to Atmospheric Dehaze on Dawn Fog for effortless demo pacing!
    if (source === 'demo_night') {
      setDehazeParams((prev) => ({ ...prev, simFogDensity: 0 }));
    } else if (source === 'demo_day') {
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
          corridor,
          language: languageRef.current,
          defogged_jpeg_b64: stripDataUri(snapshots?.defoggedJpegB64),
          raw_jpeg_b64: stripDataUri(snapshots?.rawJpegB64),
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
  }, [corridor, loadBeacons, triggerVoicePlayback]);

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

  // 1-Click Broadcast Crowdsourced Fog Patch Beacon
  const handleBroadcastBeacon = useCallback(async () => {
    setIsBroadcastingBeacon(true);
    setBeaconError(null);
    const t = latestTelemetryRef.current;
    const visM = t ? Math.round(t.visibility_m) : 42;
    const imdCat = t?.imd_category ?? 'VERY_DENSE';
    const fogPct = t ? Number(t.fog_density_pct.toFixed(1)) : 82.0;
    const imdLabel = IMD_META[imdCat].label;

    try {
      const created = await createBeacon({
        corridor,
        visibility_m: visM,
        imd_category: imdCat,
        fog_density_pct: fogPct,
        summary: `${imdLabel} (~${visM}m visibility, ${fogPct}% veil) reported via ClearPath Cockpit`,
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
          : 'Failed to broadcast fog beacon.',
      );
    } finally {
      setIsBroadcastingBeacon(false);
    }
  }, [corridor]);

  // Global Automotive Cockpit Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isArchModalOpen) {
          e.preventDefault();
          setIsArchModalOpen(false);
        }
        return;
      }

      if (isArchModalOpen) return;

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
    isAnalyzing,
    handleViewModeChange,
    handleToggleVoice,
    handleAnalyzePath,
  ]);

  return (
    <div className="flex min-h-screen lg:h-screen w-screen flex-col bg-[#090D16] text-slate-100 lg:overflow-hidden">
      {/* Top Cockpit Navigation Bar (~52px) */}
      <TopBar
        inputSource={inputSource}
        uploadedFileName={uploadedFile?.name ?? null}
        onSelectSource={handleSelectSource}
        onUploadFile={handleUploadFile}
        telemetry={telemetry}
        voiceEnabled={voiceEnabled}
        isSpeaking={isSpeaking}
        language={language}
        onToggleVoice={handleToggleVoice}
        onToggleLanguage={handleToggleLanguage}
        onOpenArchitecture={() => setIsArchModalOpen(true)}
      />

      {/* Main 16:9 Split Cockpit Body (~68% Vision Stage / ~32% AWS Copilot Rail) */}
      <main className="flex flex-1 min-h-0 flex-col gap-2.5 p-2.5 lg:flex-row lg:overflow-hidden">
        {/* Left Main Vision Stage (~68%) */}
        <div className="flex min-h-0 min-w-0 flex-col gap-2 lg:w-[68%]">
          <TelemetryStrip telemetry={telemetry} rendererInfo={rendererInfo} />

          <SplitViewport
            ref={viewportRef}
            inputSource={inputSource}
            uploadedFile={uploadedFile}
            params={dehazeParams}
            telemetry={telemetry}
            onSplitChange={handleSplitChange}
            onAutoSweepChange={handleAutoSweepChange}
            onSimFogChange={handleSimFogChange}
            onTelemetry={handleTelemetry}
            onRendererInfo={handleRendererInfo}
            onDropFile={handleUploadFile}
            onFallbackToDemo={() => handleSelectSource('demo_day')}
          />

          <ViewModeBar
            viewMode={dehazeParams.viewMode}
            strength={dehazeParams.strength}
            onViewModeChange={handleViewModeChange}
            onStrengthChange={handleStrengthChange}
          />
        </div>

        {/* Right Rail — AWS Strands Fog Copilot + Proof & Beacons (~32%, scrollable inside rail only) */}
        <aside
          aria-label="AWS Strands Copilot and Quantitative Proof Rail"
          className="custom-scrollbar flex min-h-0 flex-col gap-2.5 lg:w-[32%] lg:overflow-y-auto lg:pr-0.5"
        >
          <CopilotPanel
            capabilities={capabilities}
            backendOnline={backendOnline}
            onRetryCapabilities={() => void loadCapabilities()}
            corridor={corridor}
            onCorridorChange={setCorridor}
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
          />

          <ProofAndBeaconCard
            telemetry={telemetry}
            rekognitionProof={copilotResult?.rekognition_proof ?? null}
            beacons={beacons}
            isBroadcastingBeacon={isBroadcastingBeacon}
            beaconSuccessId={beaconSuccessId}
            beaconError={beaconError}
            onBroadcastBeacon={() => void handleBroadcastBeacon()}
          />
        </aside>
      </main>

      {/* 1-Click Edge-to-AWS Architecture Diagram Modal */}
      <ArchitectureModal
        isOpen={isArchModalOpen}
        onClose={() => setIsArchModalOpen(false)}
        capabilities={capabilities}
      />
    </div>
  );
}

export default App;
