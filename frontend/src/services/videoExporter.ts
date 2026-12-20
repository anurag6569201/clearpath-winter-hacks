/**
 * ClearPath AI — Real-Time Defogged Dashcam Video Exporter
 *
 * Composites the primary WebGL2 / Canvas2D viewport + optional ADAS overlay canvas
 * onto an offscreen 2D canvas at 30 FPS and records via canvas.captureStream(30) +
 * MediaRecorder so drivers can download their defogged dashcam clip.
 */

export type RecorderState = 'idle' | 'recording' | 'stopping';

export interface VideoRecorderOptions {
  /** Target capture frame rate (default: 30 FPS). */
  fps?: number;
  /** Target video bitrate in bits per second (default: 5_000_000). */
  videoBitsPerSecond?: number;
  /** Prefix used when generating the download filename (default: 'clearpath-defogged'). */
  filenamePrefix?: string;
  /** Optional callback fired periodically with elapsed recording duration in ms. */
  onDurationChange?: (elapsedMs: number) => void;
  /** Optional callback fired if MediaRecorder encounters a runtime error. */
  onError?: (error: Error) => void;
}

export interface RecordedVideoResult {
  blob: Blob;
  filename: string;
  mimeType: string;
  durationMs: number;
  sizeBytes: number;
}

const PREFERRED_MIME_TYPES = [
  'video/mp4',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
] as const;

const DEFAULT_FPS = 30;
const DEFAULT_BITRATE = 5_000_000;
const DEFAULT_FILENAME_PREFIX = 'clearpath-defogged';

/**
 * Picks the best supported video MIME type for MediaRecorder in priority order:
 * video/mp4 -> video/webm;codecs=vp9 -> video/webm;codecs=vp8 -> video/webm.
 */
export function getSupportedVideoMimeType(): string | null {
  if (typeof MediaRecorder === 'undefined') {
    return null;
  }
  if (typeof MediaRecorder.isTypeSupported !== 'function') {
    return 'video/webm';
  }
  for (const mime of PREFERRED_MIME_TYPES) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return null;
}

/**
 * Returns true if the current browser supports canvas.captureStream() and MediaRecorder
 * with at least one supported video codec.
 */
export function isVideoRecordingSupported(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    typeof MediaRecorder === 'undefined' ||
    typeof HTMLCanvasElement === 'undefined'
  ) {
    return false;
  }
  const hasCaptureStream =
    typeof HTMLCanvasElement.prototype.captureStream === 'function';
  return hasCaptureStream && getSupportedVideoMimeType() !== null;
}

/**
 * Triggers a browser file download for a recorded Blob.
 */
export function downloadBlob(blob: Blob, filename: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    throw new Error('File download is only supported in a browser environment.');
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  // Delay revocation slightly so Safari/Firefox finish initiating the download
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

function formatTimestampForFilename(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}

function extensionForMimeType(mimeType: string): string {
  return mimeType.toLowerCase().startsWith('video/mp4') ? 'mp4' : 'webm';
}

function makeEvenDimension(size: number): number {
  const rounded = Math.max(2, Math.round(size));
  return rounded % 2 === 0 ? rounded : rounded - 1;
}

/**
 * Composites a primary WebGL2/Canvas2D canvas + optional ADAS overlay canvas onto
 * an offscreen 2D canvas at 30 FPS and records via MediaRecorder.
 */
export class CanvasVideoRecorder {
  private readonly sourceCanvas: HTMLCanvasElement;
  private readonly overlayCanvas: HTMLCanvasElement | null;
  private readonly fps: number;
  private readonly videoBitsPerSecond: number;
  private readonly filenamePrefix: string;
  private readonly onDurationChange?: (elapsedMs: number) => void;
  private readonly onError?: (error: Error) => void;

  private offscreenCanvas: HTMLCanvasElement | null = null;
  private offscreenCtx: CanvasRenderingContext2D | null = null;
  private stream: MediaStream | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private compositeTimerId: number | null = null;

  private currentState: RecorderState = 'idle';
  private activeMimeType: string | null = null;
  private startTimeMs = 0;
  private lastDurationMs = 0;

  private pendingStopReject: ((reason?: unknown) => void) | null = null;

  constructor(
    sourceCanvas: HTMLCanvasElement,
    overlayCanvas?: HTMLCanvasElement | null,
    options?: VideoRecorderOptions,
  ) {
    this.sourceCanvas = sourceCanvas;
    this.overlayCanvas = overlayCanvas ?? null;
    this.fps = Math.max(1, Math.min(60, Math.round(options?.fps ?? DEFAULT_FPS)));
    this.videoBitsPerSecond = options?.videoBitsPerSecond ?? DEFAULT_BITRATE;
    this.filenamePrefix = options?.filenamePrefix ?? DEFAULT_FILENAME_PREFIX;
    this.onDurationChange = options?.onDurationChange;
    this.onError = options?.onError;
  }

  public get state(): RecorderState {
    return this.currentState;
  }

  public get isRecording(): boolean {
    return this.currentState === 'recording';
  }

  public get mimeType(): string | null {
    return this.activeMimeType;
  }

  public get elapsedMs(): number {
    if (this.currentState === 'recording' && this.startTimeMs > 0) {
      return Math.max(0, performance.now() - this.startTimeMs);
    }
    return this.lastDurationMs;
  }

  /**
   * Begins compositing and recording the viewport canvases.
   * Throws a clear, user-facing Error if the browser does not support video recording.
   */
  public start(): void {
    if (this.currentState !== 'idle') {
      throw new Error('Video recording is already in progress.');
    }

    if (
      typeof window === 'undefined' ||
      typeof document === 'undefined' ||
      typeof MediaRecorder === 'undefined'
    ) {
      throw new Error(
        'Video recording is not supported in this browser (MediaRecorder API unavailable). Please use Chrome, Edge, Firefox, or Safari 14.1+.',
      );
    }

    const mimeType = getSupportedVideoMimeType();
    if (!mimeType) {
      throw new Error(
        'Video recording is not supported in this browser (no supported MP4/WebM video codec found).',
      );
    }

    const srcW = this.sourceCanvas.width;
    const srcH = this.sourceCanvas.height;
    if (srcW <= 0 || srcH <= 0) {
      throw new Error(
        'Cannot start recording before a video frame has rendered to the viewport.',
      );
    }

    const offscreen = document.createElement('canvas');
    offscreen.width = makeEvenDimension(srcW);
    offscreen.height = makeEvenDimension(srcH);

    if (typeof offscreen.captureStream !== 'function') {
      throw new Error(
        'Video recording is not supported in this browser (HTMLCanvasElement.captureStream is unavailable).',
      );
    }

    const ctx = offscreen.getContext('2d');
    if (!ctx) {
      throw new Error(
        'Failed to initialize 2D compositing context for video recording.',
      );
    }

    this.offscreenCanvas = offscreen;
    this.offscreenCtx = ctx;
    this.chunks = [];
    this.activeMimeType = mimeType;
    this.lastDurationMs = 0;

    // Composite initial frame before opening the MediaStream so frame 0 is never blank
    this.compositeFrame();

    const stream = offscreen.captureStream(this.fps);
    this.stream = stream;

    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: this.videoBitsPerSecond,
      });
    } catch {
      try {
        recorder = new MediaRecorder(stream, { mimeType });
      } catch (fallbackErr) {
        this.cleanupResources();
        const detail =
          fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
        throw new Error(
          `Failed to initialize MediaRecorder for ${mimeType}: ${detail}`,
        );
      }
    }

    this.mediaRecorder = recorder;
    this.activeMimeType = recorder.mimeType || mimeType;

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        this.chunks.push(event.data);
      }
    };

    recorder.onerror = (event: Event) => {
      const errObj =
        'error' in event && (event as { error?: unknown }).error instanceof Error
          ? ((event as { error: Error }).error)
          : new Error('An unexpected MediaRecorder error occurred during recording.');
      const rejectStop = this.pendingStopReject;
      this.pendingStopReject = null;
      this.cleanupResources();
      this.currentState = 'idle';
      this.onError?.(errObj);
      rejectStop?.(errObj);
    };

    this.startTimeMs = performance.now();
    this.currentState = 'recording';

    const intervalMs = Math.max(16, Math.round(1000 / this.fps));
    this.compositeTimerId = window.setInterval(() => {
      if (this.currentState !== 'recording') return;
      this.compositeFrame();
      const elapsed = Math.max(0, performance.now() - this.startTimeMs);
      this.lastDurationMs = elapsed;
      this.onDurationChange?.(elapsed);
    }, intervalMs);

    recorder.start(250);
  }

  /**
   * Stops recording, flushes remaining frames, and resolves with the recorded
   * video Blob and suggested filename.
   */
  public stop(): Promise<RecordedVideoResult> {
    if (this.currentState !== 'recording' || !this.mediaRecorder) {
      return Promise.reject(new Error('No active video recording to stop.'));
    }

    this.currentState = 'stopping';
    this.stopCompositeTimer();

    // Capture one final composited frame before closing the stream
    this.compositeFrame();

    const durationMs = Math.max(0, Math.round(performance.now() - this.startTimeMs));
    this.lastDurationMs = durationMs;
    this.onDurationChange?.(durationMs);

    const recorder = this.mediaRecorder;
    const resolvedMime = this.activeMimeType || 'video/webm';

    return new Promise<RecordedVideoResult>((resolve, reject) => {
      this.pendingStopReject = reject;

      recorder.onstop = () => {
        this.pendingStopReject = null;
        const blob = new Blob(this.chunks, { type: resolvedMime });
        const ext = extensionForMimeType(resolvedMime);
        const filename = `${this.filenamePrefix}-${formatTimestampForFilename(new Date())}.${ext}`;
        const result: RecordedVideoResult = {
          blob,
          filename,
          mimeType: resolvedMime,
          durationMs,
          sizeBytes: blob.size,
        };

        this.cleanupResources();
        this.currentState = 'idle';
        resolve(result);
      };

      try {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        } else {
          // Already inactive; trigger finalize directly
          recorder.onstop?.(new Event('stop'));
        }
      } catch (err) {
        this.pendingStopReject = null;
        this.cleanupResources();
        this.currentState = 'idle';
        reject(
          err instanceof Error
            ? err
            : new Error(`Failed to stop video recording: ${String(err)}`),
        );
      }
    });
  }

  /**
   * Immediately aborts any in-progress recording and releases all offscreen canvases,
   * timers, and MediaStream tracks.
   */
  public dispose(): void {
    this.stopCompositeTimer();
    const rejectStop = this.pendingStopReject;
    this.pendingStopReject = null;

    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.ondataavailable = null;
        this.mediaRecorder.onstop = null;
        this.mediaRecorder.onerror = null;
        this.mediaRecorder.stop();
      } catch {
        // Ignore teardown errors during disposal
      }
    }

    this.cleanupResources();
    this.currentState = 'idle';
    rejectStop?.(new Error('Video recorder was disposed before stopping.'));
  }

  private compositeFrame(): void {
    const ctx = this.offscreenCtx;
    const offscreen = this.offscreenCanvas;
    if (!ctx || !offscreen) return;

    const w = offscreen.width;
    const h = offscreen.height;

    if (this.sourceCanvas.width > 0 && this.sourceCanvas.height > 0) {
      ctx.drawImage(this.sourceCanvas, 0, 0, w, h);
    }

    if (
      this.overlayCanvas &&
      this.overlayCanvas.width > 0 &&
      this.overlayCanvas.height > 0
    ) {
      ctx.drawImage(this.overlayCanvas, 0, 0, w, h);
    }
  }

  private stopCompositeTimer(): void {
    if (this.compositeTimerId !== null) {
      window.clearInterval(this.compositeTimerId);
      this.compositeTimerId = null;
    }
  }

  private cleanupResources(): void {
    this.stopCompositeTimer();
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track teardown errors
        }
      }
      this.stream = null;
    }
    this.mediaRecorder = null;
    this.offscreenCtx = null;
    this.offscreenCanvas = null;
    this.chunks = [];
  }
}
