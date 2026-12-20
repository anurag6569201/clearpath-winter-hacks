import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  Camera,
  CloudFog,
  Image as ImageIcon,
  MoveHorizontal,
  Pause,
  Play,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { DehazeEngine } from '../vision';
import type {
  DehazeEngineInterface,
  DehazeParams,
  FogTelemetry,
  FrameSnapshotPair,
  InputSource,
  RendererBackend,
} from '../types/clearpath';
import { DEMO_VIDEO_URLS, VIEW_MODE_MAP } from '../services/api';

export interface SplitViewportHandle {
  captureCleanSnapshots: (maxWidth?: number) => FrameSnapshotPair | null;
  togglePlayPause: () => void;
}

interface SplitViewportProps {
  inputSource: InputSource;
  uploadedFile: {
    url: string;
    name: string;
    kind: 'video' | 'image';
  } | null;
  params: DehazeParams;
  telemetry: FogTelemetry | null;
  onSplitChange: (splitX: number) => void;
  onAutoSweepChange: (enabled: boolean) => void;
  onSimFogChange: (density: number) => void;
  onTelemetry: (telemetry: FogTelemetry) => void;
  onRendererInfo: (info: {
    backend: RendererBackend;
    renderer: string;
  }) => void;
  onDropFile: (file: File) => void;
  onFallbackToDemo: () => void;
}

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export const SplitViewport = forwardRef<SplitViewportHandle, SplitViewportProps>(
  function SplitViewport(
    {
      inputSource,
      uploadedFile,
      params,
      telemetry,
      onSplitChange,
      onAutoSweepChange,
      onSimFogChange,
      onTelemetry,
      onRendererInfo,
      onDropFile,
      onFallbackToDemo,
    },
    ref,
  ) {
    const stageContainerRef = useRef<HTMLDivElement | null>(null);
    const frameBoxRef = useRef<HTMLDivElement | null>(null);
    const webglCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const imageRef = useRef<HTMLImageElement | null>(null);
    const dividerRef = useRef<HTMLDivElement | null>(null);

    const engineRef = useRef<DehazeEngineInterface | null>(null);
    const paramsRef = useRef<DehazeParams>(params);
    const inputSourceRef = useRef<InputSource>(inputSource);
    const uploadedKindRef = useRef<'video' | 'image' | null>(
      uploadedFile?.kind ?? null,
    );
    const onTelemetryRef = useRef(onTelemetry);
    const isDraggingRef = useRef(false);
    const sweepPhaseRef = useRef(0);
    const lastSweepTsRef = useRef<number | null>(null);
    const lastTelemetryEmitRef = useRef(0);
    const activeSplitRef = useRef(params.splitX);
    const webcamStreamRef = useRef<MediaStream | null>(null);

    const [aspectRatio, setAspectRatio] = useState(16 / 9);
    const [boxSize, setBoxSize] = useState<{ width: number; height: number }>({
      width: 0,
      height: 0,
    });
    const [isPlaying, setIsPlaying] = useState(true);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [isLoadingMedia, setIsLoadingMedia] = useState(true);
    const [mediaError, setMediaError] = useState<string | null>(null);
    const [isDragOver, setIsDragOver] = useState(false);
    const [showFogBarManual, setShowFogBarManual] = useState(false);
    const [webcamRetryTick, setWebcamRetryTick] = useState(0);

    // Keep latest refs synced without tearing down rAF loop
    paramsRef.current = params;
    inputSourceRef.current = inputSource;
    uploadedKindRef.current = uploadedFile?.kind ?? null;
    onTelemetryRef.current = onTelemetry;

    const showFogStressBar =
      inputSource === 'webcam' || showFogBarManual || params.simFogDensity > 0;
    const isVideoMode =
      inputSource === 'demo_day' ||
      inputSource === 'demo_night' ||
      (inputSource === 'upload' && uploadedFile?.kind === 'video');
    const isImageMode =
      inputSource === 'upload' && uploadedFile?.kind === 'image';

    // Sync non-sweep params to WebGL2 DehazeEngine
    useEffect(() => {
      if (!params.autoSweep) {
        activeSplitRef.current = params.splitX;
        if (dividerRef.current) {
          dividerRef.current.style.left = `${params.splitX * 100}%`;
        }
      }
      engineRef.current?.setParams({
        ...params,
        autoSweep: false, // SplitViewport drives 60fps synced divider + u_splitX
      });
    }, [params]);

    // ResizeObserver for exact aspect-fitted canvas box (100% slider alignment)
    useEffect(() => {
      const container = stageContainerRef.current;
      if (!container) return;

      const computeFit = () => {
        const rect = container.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const safeAspect = Math.max(0.5, Math.min(3.0, aspectRatio));
        let width = rect.width;
        let height = width / safeAspect;
        if (height > rect.height) {
          height = rect.height;
          width = height * safeAspect;
        }
        setBoxSize({
          width: Math.floor(width),
          height: Math.floor(height),
        });
      };

      computeFit();
      const observer = new ResizeObserver(computeFit);
      observer.observe(container);
      return () => observer.disconnect();
    }, [aspectRatio]);

    // Initialize WebGL2 DehazeEngine + 60 FPS rAF loop (StrictMode safe)
    useEffect(() => {
      const webglCanvas = webglCanvasRef.current;
      const overlayCanvas = overlayCanvasRef.current;
      if (!webglCanvas) return;

      let engine: DehazeEngineInterface | null = null;
      try {
        const created: DehazeEngineInterface = new DehazeEngine(
          webglCanvas,
          overlayCanvas,
          {
            ...paramsRef.current,
            autoSweep: false,
          },
        );
        engine = created;
        engineRef.current = created;
        onRendererInfo(created.getRendererInfo());
      } catch (err) {
        console.error('Failed to initialize ClearPath DehazeEngine:', err);
        setMediaError('WebGL2 engine failed to initialize on this browser.');
        return;
      }

      let rafId = 0;
      const tick = (nowMs: number) => {
        rafId = requestAnimationFrame(tick);
        const currentEngine = engineRef.current;
        if (!currentEngine) return;

        // Smooth 60 FPS Auto-Sweep synced to both WebGL u_splitX and DOM curtain
        if (paramsRef.current.autoSweep && !isDraggingRef.current) {
          const prevTs = lastSweepTsRef.current ?? nowMs;
          const dtSec = Math.min(0.1, (nowMs - prevTs) / 1000);
          lastSweepTsRef.current = nowMs;
          sweepPhaseRef.current += dtSec * 1.15;
          const swept = 0.5 + 0.42 * Math.sin(sweepPhaseRef.current);
          activeSplitRef.current = swept;
          currentEngine.setParams({ splitX: swept, autoSweep: false });
          if (dividerRef.current) {
            dividerRef.current.style.left = `${swept * 100}%`;
          }
        } else {
          lastSweepTsRef.current = null;
        }

        const srcMode = inputSourceRef.current;
        const isStaticImg =
          srcMode === 'upload' && uploadedKindRef.current === 'image';

        let sourceEl: HTMLVideoElement | HTMLImageElement | null = null;
        if (isStaticImg) {
          const img = imageRef.current;
          if (img && img.complete && img.naturalWidth > 0) {
            sourceEl = img;
          }
        } else {
          const vid = videoRef.current;
          if (vid && vid.readyState >= 2 && vid.videoWidth > 0) {
            sourceEl = vid;
          }
        }

        if (!sourceEl) return;

        try {
          const frameTelemetry = currentEngine.renderFrame(
            sourceEl,
            nowMs / 1000,
          );
          if (
            frameTelemetry &&
            nowMs - lastTelemetryEmitRef.current >= 165
          ) {
            lastTelemetryEmitRef.current = nowMs;
            onTelemetryRef.current(frameTelemetry);
          }
        } catch (renderErr) {
          console.error('DehazeEngine renderFrame error:', renderErr);
        }
      };

      rafId = requestAnimationFrame(tick);

      return () => {
        cancelAnimationFrame(rafId);
        engineRef.current = null;
        try {
          engine?.dispose();
        } catch {
          // ignore disposal errors
        }
      };
    }, [onRendererInfo]);

    const resizeEngineForMedia = useCallback((w: number, h: number) => {
      if (w <= 0 || h <= 0) return;
      setAspectRatio(w / h);
      const maxWidth = 1280;
      const scale = w > maxWidth ? maxWidth / w : 1;
      const procW = Math.max(320, Math.round((w * scale) / 2) * 2);
      const procH = Math.max(180, Math.round((h * scale) / 2) * 2);
      engineRef.current?.resize(procW, procH);
    }, []);

    // Stop active webcam tracks cleanly
    const stopWebcamStream = useCallback(() => {
      if (webcamStreamRef.current) {
        webcamStreamRef.current.getTracks().forEach((track) => track.stop());
        webcamStreamRef.current = null;
      }
    }, []);

    // Load active source (Demo MP4, Uploaded Video/Image, or Live Webcam)
    useEffect(() => {
      const video = videoRef.current;
      let cancelled = false;

      setMediaError(null);
      setIsLoadingMedia(true);
      setCurrentTime(0);
      setDuration(0);
      stopWebcamStream();

      if (inputSource === 'upload' && uploadedFile?.kind === 'image') {
        if (video) {
          video.pause();
          video.srcObject = null;
          video.removeAttribute('src');
          video.load();
        }
        setIsPlaying(false);
        return () => {
          cancelled = true;
        };
      }

      if (!video) return;

      if (inputSource === 'webcam') {
        video.pause();
        video.removeAttribute('src');

        if (!navigator.mediaDevices?.getUserMedia) {
          setIsLoadingMedia(false);
          setMediaError(
            'Live Webcam is unavailable in this browser context. Use HTTPS/localhost or test with Dawn Fog Demo.',
          );
          return;
        }

        navigator.mediaDevices
          .getUserMedia({
            video: {
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          })
          .then((stream) => {
            if (cancelled) {
              stream.getTracks().forEach((t) => t.stop());
              return;
            }
            webcamStreamRef.current = stream;
            video.srcObject = stream;
            video.loop = false;
            video.muted = true;
            return video.play();
          })
          .then(() => {
            if (!cancelled) {
              setIsPlaying(true);
              setIsLoadingMedia(false);
            }
          })
          .catch((err: unknown) => {
            if (cancelled) return;
            setIsLoadingMedia(false);
            const msg =
              err instanceof DOMException && err.name === 'NotAllowedError'
                ? 'Camera permission was denied. Allow webcam access in your browser bar and click Retry.'
                : err instanceof DOMException && err.name === 'NotFoundError'
                  ? 'No camera device found on this machine.'
                  : 'Unable to start live webcam feed.';
            setMediaError(msg);
          });

        return () => {
          cancelled = true;
          stopWebcamStream();
        };
      }

      // Demo MP4 or Uploaded Video
      const targetUrl =
        inputSource === 'demo_day'
          ? DEMO_VIDEO_URLS.demo_day
          : inputSource === 'demo_night'
            ? DEMO_VIDEO_URLS.demo_night
            : uploadedFile?.url ?? DEMO_VIDEO_URLS.demo_day;

      video.srcObject = null;
      video.src = targetUrl;
      video.loop = true;
      video.muted = true;
      video.playsInline = true;
      video.load();

      video
        .play()
        .then(() => {
          if (!cancelled) {
            setIsPlaying(true);
          }
        })
        .catch(() => {
          // Autoplay may be paused until user gesture; still show first frame
          if (!cancelled) {
            setIsPlaying(false);
          }
        });

      return () => {
        cancelled = true;
      };
    }, [inputSource, uploadedFile, webcamRetryTick, stopWebcamStream]);

    // Cleanup webcam on full unmount
    useEffect(() => stopWebcamStream, [stopWebcamStream]);

    const togglePlayPause = useCallback(() => {
      const video = videoRef.current;
      if (!video || !isVideoMode) return;
      if (video.paused) {
        video
          .play()
          .then(() => setIsPlaying(true))
          .catch(() => setIsPlaying(false));
      } else {
        video.pause();
        setIsPlaying(false);
      }
    }, [isVideoMode]);

    useImperativeHandle(
      ref,
      () => ({
        captureCleanSnapshots: (maxWidth = 640) => {
          try {
            return engineRef.current?.captureCleanSnapshots(maxWidth) ?? null;
          } catch {
            return null;
          }
        },
        togglePlayPause,
      }),
      [togglePlayPause],
    );

    // Split Curtain Pointer Dragging (Mouse & Touch)
    const updateSplitFromClientX = useCallback(
      (clientX: number) => {
        const box = frameBoxRef.current;
        if (!box) return;
        const rect = box.getBoundingClientRect();
        if (rect.width <= 0) return;
        const clamped = Math.max(
          0,
          Math.min(1, (clientX - rect.left) / rect.width),
        );
        activeSplitRef.current = clamped;
        if (dividerRef.current) {
          dividerRef.current.style.left = `${clamped * 100}%`;
        }
        engineRef.current?.setParams({ splitX: clamped, autoSweep: false });
        onSplitChange(clamped);
      },
      [onSplitChange],
    );

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      isDraggingRef.current = true;
      if (params.autoSweep) {
        onAutoSweepChange(false);
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      updateSplitFromClientX(e.clientX);
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isDraggingRef.current) return;
      updateSplitFromClientX(e.clientX);
    };

    const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isDraggingRef.current) return;
      isDraggingRef.current = false;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore if already released
      }
    };

    // Drag-and-Drop Local File Support
    const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      if (!isDragOver) setIsDragOver(true);
    };

    const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      setIsDragOver(false);
    };

    const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDragOver(false);
      const file = e.dataTransfer.files?.[0];
      if (
        file &&
        (file.type.startsWith('video/') || file.type.startsWith('image/'))
      ) {
        onDropFile(file);
      }
    };

    const activeModeMeta = VIEW_MODE_MAP[params.viewMode];
    const simFogPct = Math.round(params.simFogDensity * 100);

    return (
      <section
        aria-label="Interactive Split-Screen Dehazing Viewport"
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className="relative flex flex-1 min-h-[260px] lg:min-h-0 flex-col overflow-hidden rounded-xl border border-slate-800/80 bg-[#0B1120] shadow-[0_12px_36px_rgba(0,0,0,0.45)]"
      >
        {/* Main Canvas Stage */}
        <div
          ref={stageContainerRef}
          className="relative flex flex-1 min-h-0 items-center justify-center overflow-hidden bg-[#050811] select-none"
        >
          {/* Hidden decoded source elements (off-screen rather than display:none for browser video decode) */}
          <video
            ref={videoRef}
            muted
            loop
            playsInline
            crossOrigin="anonymous"
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              setDuration(Number.isFinite(v.duration) ? v.duration : 0);
              resizeEngineForMedia(v.videoWidth, v.videoHeight);
            }}
            onLoadedData={() => {
              setIsLoadingMedia(false);
              setMediaError(null);
            }}
            onCanPlay={() => {
              setIsLoadingMedia(false);
            }}
            onPlaying={() => {
              setIsPlaying(true);
              setIsLoadingMedia(false);
              setMediaError(null);
            }}
            onTimeUpdate={(e) => {
              setCurrentTime(e.currentTarget.currentTime);
            }}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onError={() => {
              if (inputSource === 'webcam' || isImageMode) return;
              setIsLoadingMedia(false);
              setMediaError(
                'Demo video asset could not be loaded yet. Drop any foggy .mp4/.jpg here or switch to Live Webcam.',
              );
            }}
            className="pointer-events-none absolute h-px w-px opacity-0"
          />

          {isImageMode && uploadedFile && (
            <img
              ref={imageRef}
              src={uploadedFile.url}
              alt={uploadedFile.name}
              crossOrigin="anonymous"
              onLoad={(e) => {
                const img = e.currentTarget;
                resizeEngineForMedia(img.naturalWidth, img.naturalHeight);
                setIsLoadingMedia(false);
                setMediaError(null);
              }}
              onError={() => {
                setIsLoadingMedia(false);
                setMediaError('Uploaded image could not be decoded.');
              }}
              className="pointer-events-none absolute h-px w-px opacity-0"
            />
          )}

          {/* Aspect-Fitted Interactive Canvas Frame */}
          <div
            ref={frameBoxRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            style={
              boxSize.width > 0
                ? { width: `${boxSize.width}px`, height: `${boxSize.height}px` }
                : { width: '100%', height: '100%' }
            }
            className="relative cursor-ew-resize overflow-hidden touch-none bg-[#070B14]"
          >
            {/* WebGL2 Main Dehazed / Split Output */}
            <canvas
              ref={webglCanvasRef}
              width={1280}
              height={720}
              className="block h-full w-full"
            />

            {/* Transparent 2D Overlay Canvas (Lane Corridor & Brake-Light Saliency) */}
            <canvas
              ref={overlayCanvasRef}
              width={1280}
              height={720}
              className="pointer-events-none absolute inset-0 h-full w-full"
            />

            {/* Top-Left RAW FOG Pill */}
            <div
              className={`pointer-events-none absolute top-2.5 left-2.5 flex items-center gap-1.5 rounded-md border border-slate-600/60 bg-slate-950/75 px-2 py-1 backdrop-blur-md transition-opacity duration-150 ${
                !params.autoSweep && params.splitX < 0.08
                  ? 'opacity-0'
                  : 'opacity-100'
              }`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-200">
                RAW FOG
                {params.simFogDensity > 0
                  ? ` + SIM ${simFogPct}%`
                  : ''}
              </span>
            </div>

            {/* Top-Right CLEARPATH Active Mode Pill */}
            <div
              className={`pointer-events-none absolute top-2.5 right-2.5 flex items-center gap-1.5 rounded-md border border-sky-400/50 bg-[#091324]/80 px-2.5 py-1 backdrop-blur-md shadow-[0_0_16px_rgba(56,189,248,0.2)] transition-opacity duration-150 ${
                !params.autoSweep && params.splitX > 0.92
                  ? 'opacity-0'
                  : 'opacity-100'
              }`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-sky-400 shadow-[0_0_8px_#38BDF8]" />
              <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-sky-200">
                {activeModeMeta.viewportBadge}
              </span>
            </div>

            {/* Brake-Light Detection Chip (when active) */}
            {telemetry && telemetry.brake_lights_detected > 0 && (
              <div className="pointer-events-none absolute top-2.5 left-1/2 -translate-x-1/2 flex items-center gap-1.5 rounded-full border border-red-500/55 bg-red-950/80 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-red-200 backdrop-blur-md shadow-[0_0_14px_rgba(239,68,68,0.3)]">
                <span className="h-1.5 w-1.5 rounded-full bg-red-400 animate-pulse" />
                <span className="tabular-nums">
                  {telemetry.brake_lights_detected} Brake Light
                  {telemetry.brake_lights_detected > 1 ? 's' : ''} Ahead
                </span>
              </div>
            )}

            {/* Bottom Contrast Proof Micro-Chips */}
            {telemetry && (
              <>
                <div className="pointer-events-none absolute bottom-2.5 left-2.5 rounded border border-slate-700/70 bg-slate-950/70 px-2 py-0.5 font-mono text-[10px] tabular-nums text-slate-300 backdrop-blur-sm">
                  RAW RMS {telemetry.raw_rms_contrast.toFixed(2)}
                </div>
                <div className="pointer-events-none absolute bottom-2.5 right-2.5 rounded border border-sky-400/40 bg-slate-950/75 px-2 py-0.5 font-mono text-[10px] tabular-nums text-sky-300 backdrop-blur-sm">
                  DEFOG RMS {telemetry.defog_rms_contrast.toFixed(2)}
                </div>
              </>
            )}

            {/* Interactive Split-Screen Curtain Line + Handle */}
            <div
              ref={dividerRef}
              style={{ left: `${params.splitX * 100}%` }}
              className="pointer-events-none absolute inset-y-0 z-10 -translate-x-1/2"
            >
              {/* Glowing Cyan Divider Line */}
              <div className="h-full w-[2px] bg-sky-400 shadow-[0_0_14px_rgba(56,189,248,0.9)]" />

              {/* Center Automotive Drag Handle */}
              <div className="absolute top-1/2 left-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-sky-300 bg-[#090D16]/90 text-sky-300 shadow-[0_0_20px_rgba(56,189,248,0.55)] backdrop-blur-md">
                <MoveHorizontal className="h-4 w-4" />
              </div>
            </div>

            {/* Loading Overlay */}
            {isLoadingMedia && !mediaError && (
              <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-[#070B14]/80 backdrop-blur-xs">
                <RefreshCw className="h-6 w-6 animate-spin text-sky-400" />
                <span className="font-mono text-xs text-slate-300">
                  {inputSource === 'webcam'
                    ? 'Requesting live camera stream...'
                    : 'Loading winter fog feed...'}
                </span>
              </div>
            )}

            {/* Clean Error Overlay (Webcam Permission or Missing Clip) */}
            {mediaError && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute inset-0 z-30 flex items-center justify-center bg-[#070B14]/90 p-6 backdrop-blur-sm cursor-default"
              >
                <div className="max-w-md rounded-xl border border-slate-700/80 bg-[#111827] p-5 text-center shadow-2xl">
                  <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-amber-500/40 bg-amber-500/15 text-amber-300">
                    <AlertTriangle className="h-5 w-5" />
                  </div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    {inputSource === 'webcam'
                      ? 'Live Webcam Access Needed'
                      : 'Media Source Unavailable'}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                    {mediaError}
                  </p>
                  <div className="mt-4 flex items-center justify-center gap-2">
                    {inputSource === 'webcam' && (
                      <button
                        type="button"
                        onClick={() => setWebcamRetryTick((t) => t + 1)}
                        className="flex items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/30 cursor-pointer"
                      >
                        <Camera className="h-3.5 w-3.5" />
                        Retry Camera
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onFallbackToDemo}
                      className="flex items-center gap-1.5 rounded-lg border border-sky-500/45 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 cursor-pointer"
                    >
                      <CloudFog className="h-3.5 w-3.5" />
                      Load Dawn Fog Demo
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Drag-and-Drop Overlay */}
          {isDragOver && (
            <div className="pointer-events-none absolute inset-0 z-40 flex flex-col items-center justify-center gap-2 border-2 border-dashed border-sky-400 bg-[#071427]/85 backdrop-blur-sm">
              <Upload className="h-8 w-8 text-sky-300 animate-bounce" />
              <p className="text-sm font-semibold text-sky-200">
                Drop foggy dashcam video or photo
              </p>
              <p className="font-mono text-xs text-slate-400">
                .mp4 · .webm · .mov · .jpg · .png — processed 100% locally at 60 FPS
              </p>
            </div>
          )}
        </div>

        {/* Compact Transport + Split Controls Strip */}
        <div className="shrink-0 border-t border-slate-800/80 bg-[#0D1424]/95 px-3 py-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Left: Video Playback Controls or Live Webcam/Image Indicator */}
            <div className="flex flex-1 min-w-[200px] items-center gap-2">
              {isVideoMode ? (
                <>
                  <button
                    type="button"
                    onClick={togglePlayPause}
                    title="Play / Pause (Space)"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-slate-700/80 bg-slate-900 text-slate-200 hover:border-sky-400/50 hover:text-sky-300 transition-colors cursor-pointer"
                  >
                    {isPlaying ? (
                      <Pause className="h-3.5 w-3.5" />
                    ) : (
                      <Play className="h-3.5 w-3.5 translate-x-px" />
                    )}
                  </button>

                  <span className="font-mono text-[11px] tabular-nums text-slate-400 shrink-0">
                    {formatClock(currentTime)} / {formatClock(duration)}
                  </span>

                  <input
                    type="range"
                    min={0}
                    max={duration > 0 ? duration : 100}
                    step={0.05}
                    value={Math.min(currentTime, duration || 100)}
                    onChange={(e) => {
                      const nextTime = Number(e.target.value);
                      if (videoRef.current) {
                        videoRef.current.currentTime = nextTime;
                      }
                      setCurrentTime(nextTime);
                    }}
                    aria-label="Video timeline scrub bar"
                    className="hud-slider flex-1 min-w-[80px]"
                  />
                </>
              ) : inputSource === 'webcam' ? (
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    LIVE WEBCAM FEED
                  </span>
                  <span className="hidden sm:inline font-mono text-[10px] text-slate-400">
                    Drag curtain or inject Koschmieder fog below
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/35 bg-sky-500/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-sky-300">
                    <ImageIcon className="h-3 w-3" />
                    STATIC FRAME
                  </span>
                  <span className="truncate font-mono text-[10px] text-slate-400 max-w-[180px]">
                    {uploadedFile?.name}
                  </span>
                </div>
              )}
            </div>

            {/* Right: Quick Split Buttons + Auto-Sweep + Fog Sim Toggle */}
            <div className="flex items-center gap-1.5">
              <div className="hidden sm:flex items-center rounded-md border border-slate-800 bg-[#080D18] p-0.5 font-mono text-[10px]">
                <button
                  type="button"
                  onClick={() => {
                    onAutoSweepChange(false);
                    onSplitChange(0);
                  }}
                  className={`rounded px-1.5 py-0.5 cursor-pointer transition-colors ${
                    !params.autoSweep && params.splitX <= 0.02
                      ? 'bg-sky-500/25 text-sky-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onAutoSweepChange(false);
                    onSplitChange(0.5);
                  }}
                  className={`rounded px-1.5 py-0.5 cursor-pointer transition-colors ${
                    !params.autoSweep && Math.abs(params.splitX - 0.5) < 0.05
                      ? 'bg-sky-500/25 text-sky-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  50/50
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onAutoSweepChange(false);
                    onSplitChange(1);
                  }}
                  className={`rounded px-1.5 py-0.5 cursor-pointer transition-colors ${
                    !params.autoSweep && params.splitX >= 0.98
                      ? 'bg-slate-700 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Raw
                </button>
              </div>

              {/* Auto-Sweep (A) */}
              <button
                type="button"
                onClick={() => onAutoSweepChange(!params.autoSweep)}
                title="Smoothly glide split curtain back and forth (Hotkey: A)"
                className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-all cursor-pointer ${
                  params.autoSweep
                    ? 'border-sky-400/60 bg-sky-500/20 text-sky-200 shadow-[0_0_12px_rgba(56,189,248,0.25)]'
                    : 'border-slate-700/80 bg-slate-900/90 text-slate-300 hover:border-slate-600 hover:text-white'
                }`}
              >
                <MoveHorizontal className="h-3.5 w-3.5" />
                <span>Auto-Sweep</span>
                <kbd className="rounded bg-slate-950/70 px-1 font-mono text-[9px] text-slate-400">
                  A
                </kbd>
              </button>

              {/* Fog Stress-Test Toggle (always toggleable; auto-open in Webcam) */}
              <button
                type="button"
                onClick={() => setShowFogBarManual((v) => !v)}
                title="Toggle live Koschmieder volumetric fog stress-test injector"
                className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-all cursor-pointer ${
                  showFogStressBar
                    ? 'border-orange-400/50 bg-orange-500/15 text-orange-200'
                    : 'border-slate-700/80 bg-slate-900/90 text-slate-400 hover:text-slate-200'
                }`}
              >
                <CloudFog className="h-3.5 w-3.5" />
                <span>Fog Sim</span>
                {simFogPct > 0 && (
                  <span className="font-mono text-[10px] tabular-nums text-orange-300">
                    {simFogPct}%
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Webcam / Stress-Test Volumetric Koschmieder Fog Bar */}
          {showFogStressBar && (
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-orange-500/30 bg-orange-950/20 px-2.5 py-1.5 animate-hud-in">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-orange-300">
                  Volumetric Fog Injector
                </span>
                <span className="font-mono text-xs font-bold tabular-nums text-orange-200 w-9">
                  {simFogPct}%
                </span>
              </div>

              <input
                type="range"
                min={0}
                max={95}
                step={1}
                value={simFogPct}
                onChange={(e) => onSimFogChange(Number(e.target.value) / 100)}
                aria-label="Simulated Volumetric Fog Density"
                className="hud-slider hud-slider-amber flex-1 min-w-[110px]"
              />

              <div className="flex items-center gap-1">
                {[
                  { label: '0% Off', value: 0 },
                  { label: '55% Dense', value: 0.55 },
                  { label: '82% Yamuna Whiteout', value: 0.82 },
                ].map((preset) => {
                  const active = Math.abs(params.simFogDensity - preset.value) < 0.02;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => onSimFogChange(preset.value)}
                      className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold transition-all cursor-pointer ${
                        active
                          ? preset.value >= 0.8
                            ? 'border-red-400/60 bg-red-500/25 text-red-200'
                            : 'border-orange-400/60 bg-orange-500/25 text-orange-200'
                          : 'border-slate-700/80 bg-slate-900/80 text-slate-300 hover:border-orange-400/40 hover:text-orange-200'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </section>
    );
  },
);
