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
  MoveHorizontal,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { DehazeEngine } from '../vision';
import {
  LiveHazardDetector,
  type HazardAnalysisResult,
} from '../vision/LiveHazardDetector';
import {
  CanvasVideoRecorder,
  type RecordedVideoResult,
} from '../services/videoExporter';
import type {
  DehazeEngineInterface,
  DehazeParams,
  FogTelemetry,
  FrameSnapshotPair,
  InputSource,
  RendererBackend,
  ViewMode,
} from '../types/clearpath';
import { DEMO_VIDEO_URLS, VIEW_MODE_MAP } from '../services/api';
import { ViewModeBar } from './ViewModeBar';

export interface SplitViewportHandle {
  captureCleanSnapshots: (maxWidth?: number) => FrameSnapshotPair | null;
  togglePlayPause: () => void;
  startRecording: () => void;
  stopRecording: () => Promise<RecordedVideoResult | null>;
  getCanvases: () => {
    canvas: HTMLCanvasElement | null;
    overlayCanvas: HTMLCanvasElement | null;
  };
}

interface SplitViewportProps {
  inputSource: InputSource;
  cameraFacing?: 'environment' | 'user';
  egoSpeedKmh?: number | null;
  uploadedFile: {
    url: string;
    name: string;
    kind: 'video' | 'image';
  } | null;
  params: DehazeParams;
  telemetry: FogTelemetry | null;
  onViewModeChange: (mode: ViewMode) => void;
  onStrengthChange: (strength: number) => void;
  onSplitChange: (splitX: number) => void;
  onAutoSweepChange: (enabled: boolean) => void;
  onSimFogChange: (density: number) => void;
  onTelemetry: (telemetry: FogTelemetry) => void;
  onHazardAnalysis?: (result: HazardAnalysisResult) => void;
  onRecordingStateChange?: (isRecording: boolean, elapsedMs: number) => void;
  onRecordingError?: (message: string) => void;
  onRendererInfo: (info: {
    backend: RendererBackend;
    renderer: string;
  }) => void;
  onDropFile: (file: File) => void;
  onFallbackToDemo: () => void;
}

export const SplitViewport = forwardRef<SplitViewportHandle, SplitViewportProps>(
  function SplitViewport(
    {
      inputSource,
      cameraFacing = 'environment',
      egoSpeedKmh = null,
      uploadedFile,
      params,
      telemetry,
      onViewModeChange,
      onStrengthChange,
      onSplitChange,
      onAutoSweepChange,
      onSimFogChange,
      onTelemetry,
      onHazardAnalysis,
      onRecordingStateChange,
      onRecordingError,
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
    const onHazardAnalysisRef = useRef(onHazardAnalysis);
    const onRecordingStateChangeRef = useRef(onRecordingStateChange);
    const onRecordingErrorRef = useRef(onRecordingError);
    const egoSpeedKmhRef = useRef<number | null>(egoSpeedKmh);
    const hazardDetectorRef = useRef<LiveHazardDetector | null>(null);
    const lastHazardEmitRef = useRef(0);
    const rawHazardCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const defogHazardCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const recorderRef = useRef<CanvasVideoRecorder | null>(null);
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
    const [showFogDrawer, setShowFogDrawer] = useState(false);
    const [webcamRetryTick, setWebcamRetryTick] = useState(0);

    // Keep latest refs synced without tearing down rAF loop
    paramsRef.current = params;
    inputSourceRef.current = inputSource;
    uploadedKindRef.current = uploadedFile?.kind ?? null;
    onTelemetryRef.current = onTelemetry;
    onHazardAnalysisRef.current = onHazardAnalysis;
    onRecordingStateChangeRef.current = onRecordingStateChange;
    onRecordingErrorRef.current = onRecordingError;
    egoSpeedKmhRef.current = egoSpeedKmh;

    // Auto-open Fog Test drawer on Webcam; collapse cleanly on demo clips
    useEffect(() => {
      if (inputSource === 'webcam') {
        setShowFogDrawer(true);
      } else if (inputSource === 'demo_day' || inputSource === 'demo_night') {
        setShowFogDrawer(false);
      }
    }, [inputSource]);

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

        // Smooth 60 FPS Auto-Slide synced to both WebGL u_splitX and DOM curtain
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

          // Throttled ~4 Hz (250ms) live hazard & TTC detection on 160x90 downsampled frames
          if (
            onHazardAnalysisRef.current &&
            nowMs - lastHazardEmitRef.current >= 250
          ) {
            lastHazardEmitRef.current = nowMs;
            try {
              const HAZARD_W = 160;
              const HAZARD_H = 90;
              if (!hazardDetectorRef.current) {
                hazardDetectorRef.current = new LiveHazardDetector();
              }
              if (!rawHazardCanvasRef.current) {
                const c = document.createElement('canvas');
                c.width = HAZARD_W;
                c.height = HAZARD_H;
                rawHazardCanvasRef.current = c;
              }
              if (!defogHazardCanvasRef.current) {
                const c = document.createElement('canvas');
                c.width = HAZARD_W;
                c.height = HAZARD_H;
                defogHazardCanvasRef.current = c;
              }
              const rawCtx = rawHazardCanvasRef.current.getContext('2d', {
                willReadFrequently: true,
              });
              const defogCtx = defogHazardCanvasRef.current.getContext('2d', {
                willReadFrequently: true,
              });
              if (rawCtx && defogCtx) {
                rawCtx.drawImage(sourceEl, 0, 0, HAZARD_W, HAZARD_H);
                defogCtx.drawImage(webglCanvas, 0, 0, HAZARD_W, HAZARD_H);
                const rawRgba = rawCtx.getImageData(
                  0,
                  0,
                  HAZARD_W,
                  HAZARD_H,
                ).data;
                const defogRgba = defogCtx.getImageData(
                  0,
                  0,
                  HAZARD_W,
                  HAZARD_H,
                ).data;
                const hazardResult = hazardDetectorRef.current.analyzePair(
                  rawRgba,
                  defogRgba,
                  HAZARD_W,
                  HAZARD_H,
                  nowMs,
                  egoSpeedKmhRef.current ?? undefined,
                );
                onHazardAnalysisRef.current(hazardResult);
              }
            } catch {
              // Ignore transient cross-origin or canvas readback errors
            }
          }
        } catch (renderErr) {
          console.error('DehazeEngine renderFrame error:', renderErr);
        }
      };

      rafId = requestAnimationFrame(tick);

      return () => {
        cancelAnimationFrame(rafId);
        recorderRef.current?.dispose();
        recorderRef.current = null;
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
      engineRef.current?.reset?.();
      hazardDetectorRef.current?.reset();
      lastHazardEmitRef.current = 0;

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
            'Webcam is unavailable in this browser context. Use HTTPS or localhost, or switch to Mountain Fog.',
          );
          return;
        }

        const requestWebcamStream = async (): Promise<MediaStream> => {
          try {
            return await navigator.mediaDevices.getUserMedia({
              video: {
                facingMode: { ideal: cameraFacing },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
              audio: false,
            });
          } catch (primaryErr) {
            // Graceful fallback to default video device if facingMode is unsupported on desktop
            if (
              primaryErr instanceof DOMException &&
              primaryErr.name === 'NotAllowedError'
            ) {
              throw primaryErr;
            }
            return navigator.mediaDevices.getUserMedia({
              video: {
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
              audio: false,
            });
          }
        };

        requestWebcamStream()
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
                ? 'Camera permission was denied. Allow webcam access in your browser bar and try again.'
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
          if (!cancelled) {
            setIsPlaying(false);
          }
        });

      return () => {
        cancelled = true;
      };
    }, [inputSource, cameraFacing, uploadedFile, webcamRetryTick, stopWebcamStream]);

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

    const startRecording = useCallback(() => {
      const canvases = engineRef.current?.getCanvases?.();
      const sourceCanvas = canvases?.canvas ?? webglCanvasRef.current;
      const overlayCanvas = canvases?.overlayCanvas ?? overlayCanvasRef.current;
      if (!sourceCanvas) {
        onRecordingErrorRef.current?.('Video canvas is not ready yet.');
        return;
      }

      if (recorderRef.current?.isRecording) {
        return;
      }

      try {
        recorderRef.current?.dispose();
        const recorder = new CanvasVideoRecorder(sourceCanvas, overlayCanvas, {
          fps: 30,
          filenamePrefix: 'clearpath-defogged',
          onDurationChange: (elapsedMs) => {
            onRecordingStateChangeRef.current?.(true, elapsedMs);
          },
          onError: (err) => {
            onRecordingStateChangeRef.current?.(false, 0);
            onRecordingErrorRef.current?.(err.message);
          },
        });
        recorderRef.current = recorder;
        recorder.start();
        onRecordingStateChangeRef.current?.(true, 0);
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to start video recording.';
        onRecordingStateChangeRef.current?.(false, 0);
        onRecordingErrorRef.current?.(message);
      }
    }, []);

    const stopRecording = useCallback(async (): Promise<RecordedVideoResult | null> => {
      const recorder = recorderRef.current;
      if (!recorder || !recorder.isRecording) {
        onRecordingStateChangeRef.current?.(false, 0);
        return null;
      }

      try {
        const result = await recorder.stop();
        onRecordingStateChangeRef.current?.(false, 0);
        return result;
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Failed to finalize recorded video.';
        onRecordingStateChangeRef.current?.(false, 0);
        onRecordingErrorRef.current?.(message);
        return null;
      }
    }, []);

    const getCanvases = useCallback(() => {
      const canvases = engineRef.current?.getCanvases?.();
      return {
        canvas: canvases?.canvas ?? webglCanvasRef.current,
        overlayCanvas: canvases?.overlayCanvas ?? overlayCanvasRef.current,
      };
    }, []);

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
        startRecording,
        stopRecording,
        getCanvases,
      }),
      [togglePlayPause, startRecording, stopRecording, getCanvases],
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

    const handleResetSplit = () => {
      activeSplitRef.current = 0.5;
      if (dividerRef.current) {
        dividerRef.current.style.left = '50%';
      }
      engineRef.current?.setParams({ splitX: 0.5, autoSweep: false });
      onAutoSweepChange(false);
      onSplitChange(0.5);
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
    const progressPct =
      duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

    return (
      <div className="flex flex-1 min-h-0 flex-col gap-3">
        {/* Hero Split-Screen Video Stage (transparent wrapper; darkroom frame hugs actual aspect-fitted video) */}
        <section
          aria-label="Interactive Split-Screen Dehazing Viewport"
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className="relative flex flex-1 min-h-[260px] lg:min-h-0 flex-col bg-transparent"
        >
          {/* Main Canvas Stage */}
          <div
            ref={stageContainerRef}
            className="relative flex flex-1 min-h-0 items-center justify-center bg-transparent select-none"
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
                  'Demo video could not be loaded. Drop any foggy video or photo here, or switch to Webcam.',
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

            {/* Aspect-Fitted Interactive Darkroom Frame */}
            <div
              ref={frameBoxRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onDoubleClick={handleResetSplit}
              title="Drag to compare before and after · Double-click to reset 50/50"
              style={
                boxSize.width > 0
                  ? { width: `${boxSize.width}px`, height: `${boxSize.height}px` }
                  : { width: '100%', height: '100%' }
              }
              className="group relative cursor-ew-resize overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0B0D11] shadow-[0_12px_32px_rgba(0,0,0,0.35)] touch-none"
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

              {/* Top-Left Minimal Before Label */}
              <div
                className={`pointer-events-none absolute top-3 left-3 rounded-full border border-white/10 bg-black/45 px-2.5 py-1 text-[11.5px] font-medium text-white/85 backdrop-blur-md transition-opacity duration-150 ${
                  !params.autoSweep && params.splitX < 0.08
                    ? 'opacity-0'
                    : 'opacity-100'
                }`}
              >
                Before
                {params.simFogDensity > 0 ? ` · Fog +${simFogPct}%` : ''}
              </div>

              {/* Top-Right Minimal After / Active View Label */}
              <div
                className={`pointer-events-none absolute top-3 right-3 rounded-full border border-white/10 bg-black/45 px-2.5 py-1 text-[11.5px] font-medium text-white/95 backdrop-blur-md transition-opacity duration-150 ${
                  !params.autoSweep && params.splitX > 0.92
                    ? 'opacity-0'
                    : 'opacity-100'
                }`}
              >
                {activeModeMeta.viewportBadge}
              </div>

              {/* Top-Center Conditional Brake-Light Indicator */}
              {telemetry && telemetry.brake_lights_detected > 0 && (
                <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 rounded-full border border-[#E05A5A]/30 bg-[#1C1416]/80 px-2.5 py-1 text-[11.5px] font-medium text-[#F3B6B6] backdrop-blur-md">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#E05A5A]" />
                  <span className="tabular-nums whitespace-nowrap">
                    {telemetry.brake_lights_detected} brake light
                    {telemetry.brake_lights_detected > 1 ? 's' : ''} ahead
                  </span>
                </div>
              )}

              {/* Classic Apple Photos / Lightroom Hairline Divider & Frosted Handle */}
              <div
                ref={dividerRef}
                style={{ left: `${params.splitX * 100}%` }}
                className="pointer-events-none absolute inset-y-0 z-10 -translate-x-1/2"
              >
                <div className="h-full w-px bg-white/85 shadow-[0_0_6px_rgba(0,0,0,0.6)]" />

                <div className="absolute top-1/2 left-1/2 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/25 bg-[#12151B]/80 text-white/90 shadow-[0_2px_10px_rgba(0,0,0,0.45)] backdrop-blur-md transition-transform duration-150 group-hover:scale-105">
                  <MoveHorizontal className="h-3.5 w-3.5" />
                </div>
              </div>

              {/* Loading Overlay */}
              {isLoadingMedia && !mediaError && (
                <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-[#0B0D11]/80 backdrop-blur-xs">
                  <RefreshCw className="h-5 w-5 animate-spin text-[#B4BAC6]" />
                  <span className="text-[12px] text-[#848C9B]">
                    {inputSource === 'webcam'
                      ? 'Starting camera feed…'
                      : 'Loading video feed…'}
                  </span>
                </div>
              )}

              {/* Clean Error Overlay (Webcam Permission or Missing Clip) */}
              {mediaError && (
                <div
                  onPointerDown={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  className="absolute inset-0 z-30 flex items-center justify-center bg-[#0B0D11]/90 p-6 backdrop-blur-sm cursor-default"
                >
                  <div className="max-w-sm rounded-2xl border border-white/[0.08] bg-[#16191F] p-5 text-center shadow-[0_16px_48px_rgba(0,0,0,0.5)]">
                    <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-white/[0.08] bg-[#1C2028] text-[#E59A3C]">
                      <AlertTriangle className="h-5 w-5" />
                    </div>
                    <h3 className="text-[14px] font-semibold text-[#F3F4F6]">
                      {inputSource === 'webcam'
                        ? 'Camera Access Needed'
                        : 'Media Unavailable'}
                    </h3>
                    <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#848C9B]">
                      {mediaError}
                    </p>
                    <div className="mt-4 flex items-center justify-center gap-2">
                      {inputSource === 'webcam' && (
                        <button
                          type="button"
                          onClick={() => setWebcamRetryTick((t) => t + 1)}
                          className="flex items-center gap-1.5 rounded-lg bg-[#F3F4F6] px-3.5 py-1.5 text-[12px] font-semibold text-[#111318] hover:bg-white transition-colors cursor-pointer"
                        >
                          <Camera className="h-3.5 w-3.5" />
                          Retry Camera
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={onFallbackToDemo}
                        className="flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#1C2028] px-3.5 py-1.5 text-[12px] font-medium text-[#F3F4F6] hover:bg-[#252A34] transition-colors cursor-pointer"
                      >
                        <CloudFog className="h-3.5 w-3.5" />
                        Mountain Fog Demo
                      </button>
                    </div>
                  </div>
                </div>
              )}
              {/* Whisper-Thin Integrated Video Scrubber (Flush Bottom Edge of Actual Video Frame) */}
              {isVideoMode && (
                <div
                  onPointerDown={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  className="group/scrub absolute inset-x-0 bottom-0 z-20 flex h-3.5 items-end"
                >
                  <div className="relative h-[3px] w-full bg-white/20 transition-all duration-150 group-hover/scrub:h-[5px]">
                    <div
                      className="h-full bg-white/85"
                      style={{ width: `${progressPct}%` }}
                    />
                    <span
                      style={{ left: `${progressPct}%` }}
                      className="pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#F3F4F6] opacity-0 shadow-[0_1px_3px_rgba(0,0,0,0.6)] transition-opacity duration-150 group-hover/scrub:opacity-100"
                    />
                  </div>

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
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  />
                </div>
              )}
            </div>

            {/* Drag-and-Drop Overlay */}
            {isDragOver && (
              <div className="pointer-events-none absolute inset-0 z-40 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-white/30 bg-[#0F1115]/85 backdrop-blur-sm">
                <Upload className="h-7 w-7 text-[#F3F4F6]" />
                <p className="text-[14px] font-semibold text-[#F3F4F6]">
                  Drop foggy dashcam video or photo
                </p>
                <p className="text-[12px] text-[#848C9B]">
                  MP4, WebM, MOV, JPG, or PNG — processed locally at 60 FPS
                </p>
              </div>
            )}
          </div>
        </section>

        {/* Single Unified Serene Control Bar */}
        <ViewModeBar
          isVideoMode={isVideoMode}
          inputSource={inputSource}
          uploadedFileName={uploadedFile?.name ?? null}
          isPlaying={isPlaying}
          currentTime={currentTime}
          duration={duration}
          onTogglePlayPause={togglePlayPause}
          viewMode={params.viewMode}
          strength={params.strength}
          onViewModeChange={onViewModeChange}
          onStrengthChange={onStrengthChange}
          autoSweep={params.autoSweep}
          onAutoSweepChange={onAutoSweepChange}
          showFogDrawer={showFogDrawer}
          onToggleFogDrawer={() => setShowFogDrawer((prev) => !prev)}
          simFogDensity={params.simFogDensity}
          onSimFogChange={onSimFogChange}
        />
      </div>
    );
  },
);
