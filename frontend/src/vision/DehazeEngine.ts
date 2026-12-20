/**
 * ClearPath AI — Real-Time 60 FPS 7-Pass WebGL2 Atmospheric Fog-Clearing Engine
 *
 * Implements DehazeEngineInterface from ../types/clearpath with:
 *   - Strict top-down image vertical convention (UNPACK_FLIP_Y_WEBGL on upload only)
 *   - Automatic RGBA16F FBO probe + seamless RGBA8 packed fallback + Canvas2D safety net
 *   - Pass 0 conditional Volumetric Webcam Fog Simulator
 *   - Passes 1-4 Quarter-Res Sky-Tolerant Dark Channel Prior + Exact Fast Guided Filter
 *   - Pass 5 Clean Offscreen fboDefogged BEFORE split-screen wiping (Architect Fix #1)
 *   - Pass 6 Interactive Split-Screen Wipe & 4 View Modes (Dehaze / Corridor / Heatmap / Night Amber)
 *   - Pass 7 Telemetry + 160x90 Hautiere Blind Contrast + 320x180 ClearPath Corridor Overlay
 *   - captureCleanSnapshots() pulling clean full-frame raw & defogged JPEGs for AWS Bedrock/Rekognition
 */

import type {
  DehazeEngineInterface,
  DehazeParams,
  FogTelemetry,
  FrameSnapshotPair,
  RendererBackend,
  ViewMode,
} from '../types/clearpath';
import { PathOverlay } from './PathOverlay';
import {
  FS_BOX_FILTER,
  FS_DOWNSAMPLE_FLIP,
  FS_METRICS_PACK,
  FS_PASS0_SIM_FOG,
  FS_PASS1A_DARK_H,
  FS_PASS1B_DARK_V,
  FS_PASS3_GUIDED_COEFF,
  FS_PASS5_RESTORE,
  FS_PASS6_DISPLAY,
  FS_PASS7_TELEMETRY,
  VS_FULLSCREEN,
} from './shaders';
import { TelemetryMetrics } from './TelemetryMetrics';

interface FramebufferTarget {
  fbo: WebGLFramebuffer;
  texture: WebGLTexture;
  width: number;
  height: number;
  isFloat: boolean;
}

interface CompiledProgram {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

const DEFAULT_PARAMS: DehazeParams = {
  strength: 0.92,
  viewMode: 'dehaze',
  splitX: 0.5,
  simFogDensity: 0,
  amberGain: 1.0,
  autoSweep: false,
};

const VIEW_MODE_INT: Record<ViewMode, number> = {
  dehaze: 0,
  corridor: 1,
  heatmap: 2,
  night_amber: 3,
};

const TELEMETRY_W = 64;
const TELEMETRY_H = 36;
const METRICS_W = 160;
const METRICS_H = 90;
const OVERLAY_W = 320;
const OVERLAY_H = 180;
const MAX_PROC_WIDTH = 1280;

// Temporal EMA & adaptive glare-clamping constants for real-world dashcam stability
const DEFAULT_AIRLIGHT: [number, number, number] = [0.84, 0.86, 0.89];
const AIRLIGHT_EMA_TAU_SEC = 0.65;
const AIRLIGHT_MAX_SLEW_PER_SEC = 0.06;
const AIRLIGHT_CHROMA_MAX_DEV = 0.08;
const AIRLIGHT_DAY_MIN = 0.62;
const AIRLIGHT_DAY_MAX = 0.94;
const AIRLIGHT_NIGHT_MIN = 0.56;
const AIRLIGHT_NIGHT_MAX = 0.86;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export class DehazeEngine implements DehazeEngineInterface {
  private readonly canvas: HTMLCanvasElement;
  private readonly overlayCanvas: HTMLCanvasElement | null;
  private params: DehazeParams;

  private readonly telemetry = new TelemetryMetrics();
  private readonly pathOverlay = new PathOverlay();

  // Renderer backend state
  private gl: WebGL2RenderingContext | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;
  private backend: RendererBackend = 'canvas2d-fallback';
  private rendererName = 'Canvas2D Software Fallback';
  private useFloatFbo = false;
  private contextLost = false;
  private disposed = false;

  // WebGL2 core resources
  private vao: WebGLVertexArrayObject | null = null;
  private texInput: WebGLTexture | null = null;
  private lastEffectiveSourceTex: WebGLTexture | null = null;

  // Shader programs
  private progSimFog: CompiledProgram | null = null;
  private progDarkH: CompiledProgram | null = null;
  private progDarkV: CompiledProgram | null = null;
  private progBox: CompiledProgram | null = null;
  private progCoeff: CompiledProgram | null = null;
  private progRestore: CompiledProgram | null = null;
  private progDisplay: CompiledProgram | null = null;
  private progTelemetry: CompiledProgram | null = null;
  private progMetrics: CompiledProgram | null = null;
  private progFlip: CompiledProgram | null = null;

  // Resolution-dependent FBOs
  private procW = 0;
  private procH = 0;
  private qW = 0;
  private qH = 0;
  private fboSource: FramebufferTarget | null = null;
  private fboDefogged: FramebufferTarget | null = null;
  private fboDarkH: FramebufferTarget | null = null;
  private fboDark: FramebufferTarget | null = null;
  private fboQuarterTemp: FramebufferTarget | null = null;
  private fboMoments: FramebufferTarget | null = null;
  private fboCoeff: FramebufferTarget | null = null;
  private fboMeanAB: FramebufferTarget | null = null;

  // Fixed-size telemetry / metrics / overlay FBOs + scratch readback buffers
  private fboTelemetry: FramebufferTarget | null = null;
  private fboMetrics: FramebufferTarget | null = null;
  private fboOverlayRead: FramebufferTarget | null = null;
  private readonly telemetryBuf = new Uint8Array(TELEMETRY_W * TELEMETRY_H * 4);
  private readonly metricsBuf = new Uint8Array(METRICS_W * METRICS_H * 4);
  private readonly overlayBuf = new Uint8Array(OVERLAY_W * OVERLAY_H * 4);

  // Snapshot capture resources (reused across calls)
  private fboSnapshot: FramebufferTarget | null = null;
  private snapshotCanvas: HTMLCanvasElement | null = null;
  private snapshotCtx: CanvasRenderingContext2D | null = null;
  private snapshotImageData: ImageData | null = null;
  private snapshotBytes: Uint8Array | null = null;

  // Canvas2D fallback scratch buffers
  private fallbackRawCanvas: HTMLCanvasElement | null = null;
  private fallbackDefogCanvas: HTMLCanvasElement | null = null;

  // Frame counters & source change detection
  private frameCount = 0;
  private hasRenderedFrame = false;
  private lastSourceKey = '';

  // Temporal EMA smoothed atmospheric light A (wiper/bump/headlight-glare immune)
  private smoothedAirlight: [number, number, number] = [...DEFAULT_AIRLIGHT];
  private airlightSmoothingInitialized = false;
  private lastAirlightTimeSec: number | null = null;

  // Bound event listeners for clean disposal
  private readonly handleContextLost: (ev: Event) => void;
  private readonly handleContextRestored: () => void;

  constructor(
    canvas: HTMLCanvasElement,
    overlayCanvas?: HTMLCanvasElement | null,
    initialParams?: Partial<DehazeParams>,
  ) {
    this.canvas = canvas;
    this.overlayCanvas = overlayCanvas ?? null;
    this.params = { ...DEFAULT_PARAMS, ...initialParams };

    this.handleContextLost = (ev: Event) => {
      ev.preventDefault();
      this.contextLost = true;
    };
    this.handleContextRestored = () => {
      if (this.disposed) return;
      this.contextLost = false;
      this.procW = 0;
      this.procH = 0;
      this.reset();
      this.initWebGL2();
    };

    this.canvas.addEventListener('webglcontextlost', this.handleContextLost, false);
    this.canvas.addEventListener(
      'webglcontextrestored',
      this.handleContextRestored,
      false,
    );

    if (!this.initWebGL2()) {
      this.initCanvas2DFallback();
    }
  }

  public setParams(partial: Partial<DehazeParams>): void {
    this.params = {
      ...this.params,
      ...partial,
      strength: clamp(
        partial.strength ?? this.params.strength,
        0.5,
        0.98,
      ),
      splitX: clamp(partial.splitX ?? this.params.splitX, 0, 1),
      simFogDensity: clamp(
        partial.simFogDensity ?? this.params.simFogDensity,
        0,
        0.95,
      ),
      amberGain: clamp(partial.amberGain ?? this.params.amberGain, 0, 1.5),
    };
  }

  public getRendererInfo(): {
    backend: 'webgl2-float' | 'webgl2-rgba8' | 'canvas2d-fallback';
    renderer: string;
  } {
    return {
      backend: this.backend,
      renderer: this.rendererName,
    };
  }

  public resize(width: number, height: number): void {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    if (this.overlayCanvas) {
      if (this.overlayCanvas.width !== w) this.overlayCanvas.width = w;
      if (this.overlayCanvas.height !== h) this.overlayCanvas.height = h;
    }
  }

  /**
   * Resets temporal EMA smoothing, telemetry history, and overlay tracking.
   * Automatically invoked on source switches and WebGL context recovery.
   */
  public reset(): void {
    this.telemetry.reset();
    this.pathOverlay.reset();
    this.frameCount = 0;
    this.smoothedAirlight = [...DEFAULT_AIRLIGHT];
    this.airlightSmoothingInitialized = false;
    this.lastAirlightTimeSec = null;
  }

  /**
   * Exposes the primary rendered canvas (WebGL2 or Canvas2D fallback) and optional
   * ADAS overlay canvas so external recorders (e.g. CanvasVideoRecorder) can capture them.
   */
  public getCanvases(): {
    canvas: HTMLCanvasElement;
    overlayCanvas: HTMLCanvasElement | null;
  } {
    return {
      canvas: this.canvas,
      overlayCanvas: this.overlayCanvas,
    };
  }

  /**
   * Returns a copy of the temporally smoothed, glare-clamped atmospheric light A (RGB 0..1).
   */
  public getSmoothedAirlight(): [number, number, number] {
    return [
      this.smoothedAirlight[0],
      this.smoothedAirlight[1],
      this.smoothedAirlight[2],
    ];
  }

  /**
   * Cleanly composites the current rendered frame (WebGL2 or Canvas2D fallback)
   * plus the optional ADAS overlay canvas onto a target 2D canvas or context.
   * Returns true if a valid frame was composited.
   */
  public compositeToCanvas(
    target: HTMLCanvasElement | CanvasRenderingContext2D,
  ): boolean {
    if (this.disposed || this.contextLost || !this.hasRenderedFrame) {
      return false;
    }
    const ctx =
      target instanceof HTMLCanvasElement ? target.getContext('2d') : target;
    if (!ctx) return false;

    const targetW = ctx.canvas.width;
    const targetH = ctx.canvas.height;
    if (
      targetW === 0 ||
      targetH === 0 ||
      this.canvas.width === 0 ||
      this.canvas.height === 0
    ) {
      return false;
    }

    ctx.drawImage(this.canvas, 0, 0, targetW, targetH);
    if (
      this.overlayCanvas &&
      this.overlayCanvas.width > 0 &&
      this.overlayCanvas.height > 0
    ) {
      ctx.drawImage(this.overlayCanvas, 0, 0, targetW, targetH);
    }
    return true;
  }

  public renderFrame(
    source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
    timeSec: number,
  ): FogTelemetry | null {
    if (this.disposed || this.contextLost) return null;

    const dims = this.getSourceDimensions(source);
    if (!dims) return null;

    const { width: srcW, height: srcH, key: sourceKey } = dims;
    if (sourceKey !== this.lastSourceKey) {
      this.lastSourceKey = sourceKey;
      this.reset();
    }

    const startMs = performance.now();
    const airlight = this.updateSmoothedAirlight(timeSec);

    if (this.gl && this.backend !== 'canvas2d-fallback') {
      this.renderFrameWebGL(source, srcW, srcH, timeSec, airlight);
    } else if (this.ctx2d) {
      this.renderFrameCanvas2D(source, srcW, srcH, timeSec, airlight);
    } else {
      return null;
    }

    this.hasRenderedFrame = true;
    const endMs = performance.now();
    this.telemetry.recordFrameTiming(endMs, endMs - startMs);
    this.frameCount++;

    const rawSnapshot = this.telemetry.getSnapshot();
    const snapshot: FogTelemetry = {
      ...rawSnapshot,
      airlight_rgb: [
        round3(airlight[0]),
        round3(airlight[1]),
        round3(airlight[2]),
      ],
    };

    // Draw smooth 60 FPS ADAS corridor & brake-light target boxes on overlayCanvas
    if (this.overlayCanvas) {
      this.pathOverlay.renderToCanvas(
        this.overlayCanvas,
        this.params.viewMode,
        this.params.splitX,
        snapshot.visibility_m,
        timeSec,
      );
    }

    return snapshot;
  }

  /**
   * Computes frame-rate-independent EMA temporal smoothing + slew-rate limiting +
   * adaptive night/headlight glare clamping on atmospheric light A so real-world
   * dashcam footage with wiper sweeps, road bumps, or oncoming headlights stays flicker-free.
   */
  private updateSmoothedAirlight(timeSec: number): [number, number, number] {
    const raw = this.telemetry.getAirlight();
    const isNightMode = this.params.viewMode === 'night_amber';
    const minA = isNightMode ? AIRLIGHT_NIGHT_MIN : AIRLIGHT_DAY_MIN;
    const maxA = isNightMode ? AIRLIGHT_NIGHT_MAX : AIRLIGHT_DAY_MAX;

    // 1. Adaptive night/headlight glare clamping per channel
    let tr = clamp(raw[0], minA, maxA);
    let tg = clamp(raw[1], minA, maxA);
    let tb = clamp(raw[2], minA, maxA);

    // 2. Chromatic spike suppression (rejects colored LED/halogen headlight glare bias)
    const luma = 0.299 * tr + 0.587 * tg + 0.114 * tb;
    tr = clamp(
      tr,
      Math.max(minA, luma - AIRLIGHT_CHROMA_MAX_DEV),
      Math.min(maxA, luma + AIRLIGHT_CHROMA_MAX_DEV),
    );
    tg = clamp(
      tg,
      Math.max(minA, luma - AIRLIGHT_CHROMA_MAX_DEV),
      Math.min(maxA, luma + AIRLIGHT_CHROMA_MAX_DEV),
    );
    tb = clamp(
      tb,
      Math.max(minA, luma - AIRLIGHT_CHROMA_MAX_DEV),
      Math.min(maxA, luma + AIRLIGHT_CHROMA_MAX_DEV),
    );

    if (!this.airlightSmoothingInitialized) {
      this.smoothedAirlight = [tr, tg, tb];
      this.airlightSmoothingInitialized = true;
      this.lastAirlightTimeSec = Number.isFinite(timeSec) ? timeSec : null;
      return this.smoothedAirlight;
    }

    // 3. Frame-rate-independent EMA + slew-rate cap (damps wiper sweeps & headlight flashes)
    let dt = 1 / 60;
    if (
      this.lastAirlightTimeSec !== null &&
      Number.isFinite(timeSec) &&
      timeSec > this.lastAirlightTimeSec
    ) {
      dt = clamp(timeSec - this.lastAirlightTimeSec, 1 / 120, 0.1);
    }
    if (Number.isFinite(timeSec)) {
      this.lastAirlightTimeSec = timeSec;
    }

    const alpha = 1 - Math.exp(-dt / AIRLIGHT_EMA_TAU_SEC);
    const maxStep = AIRLIGHT_MAX_SLEW_PER_SEC * dt;

    const nextR = clamp(
      this.smoothedAirlight[0] +
        clamp((tr - this.smoothedAirlight[0]) * alpha, -maxStep, maxStep),
      minA,
      maxA,
    );
    const nextG = clamp(
      this.smoothedAirlight[1] +
        clamp((tg - this.smoothedAirlight[1]) * alpha, -maxStep, maxStep),
      minA,
      maxA,
    );
    const nextB = clamp(
      this.smoothedAirlight[2] +
        clamp((tb - this.smoothedAirlight[2]) * alpha, -maxStep, maxStep),
      minA,
      maxA,
    );

    this.smoothedAirlight = [nextR, nextG, nextB];
    return this.smoothedAirlight;
  }

  /**
   * Captures 100% CLEAN full-frame raw (fboSource or input) AND 100% CLEAN full-frame
   * defogged (fboDefogged) as base64 JPEG strings (without data-URI prefix, quality 0.82).
   * Never polluted by the interactive split-screen slider or HUD overlays!
   */
  public captureCleanSnapshots(maxWidth = 640): FrameSnapshotPair | null {
    if (this.disposed || !this.hasRenderedFrame) return null;

    const safeMaxW = clamp(Math.round(maxWidth), 160, 1280);

    if (this.gl && this.backend !== 'canvas2d-fallback') {
      return this.captureCleanSnapshotsWebGL(safeMaxW);
    }
    return this.captureCleanSnapshotsCanvas2D(safeMaxW);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.canvas.removeEventListener(
      'webglcontextlost',
      this.handleContextLost,
      false,
    );
    this.canvas.removeEventListener(
      'webglcontextrestored',
      this.handleContextRestored,
      false,
    );

    const gl = this.gl;
    if (gl) {
      this.deleteProcessingFBOs(gl);
      this.deleteFBO(gl, this.fboTelemetry);
      this.deleteFBO(gl, this.fboMetrics);
      this.deleteFBO(gl, this.fboOverlayRead);
      this.deleteFBO(gl, this.fboSnapshot);
      this.fboTelemetry = null;
      this.fboMetrics = null;
      this.fboOverlayRead = null;
      this.fboSnapshot = null;

      if (this.texInput) {
        gl.deleteTexture(this.texInput);
        this.texInput = null;
      }
      if (this.vao) {
        gl.deleteVertexArray(this.vao);
        this.vao = null;
      }

      const programs = [
        this.progSimFog,
        this.progDarkH,
        this.progDarkV,
        this.progBox,
        this.progCoeff,
        this.progRestore,
        this.progDisplay,
        this.progTelemetry,
        this.progMetrics,
        this.progFlip,
      ];
      for (const p of programs) {
        if (p) gl.deleteProgram(p.program);
      }

      this.progSimFog = null;
      this.progDarkH = null;
      this.progDarkV = null;
      this.progBox = null;
      this.progCoeff = null;
      this.progRestore = null;
      this.progDisplay = null;
      this.progTelemetry = null;
      this.progMetrics = null;
      this.progFlip = null;
      this.lastEffectiveSourceTex = null;
      this.gl = null;
    }

    if (this.overlayCanvas) {
      const octx = this.overlayCanvas.getContext('2d');
      octx?.clearRect(0, 0, this.overlayCanvas.width, this.overlayCanvas.height);
    }

    this.ctx2d = null;
    this.snapshotCanvas = null;
    this.snapshotCtx = null;
    this.snapshotImageData = null;
    this.snapshotBytes = null;
    this.fallbackRawCanvas = null;
    this.fallbackDefogCanvas = null;
  }

  // ---------------------------------------------------------------------------
  // WebGL2 Initialization & Resource Management
  // ---------------------------------------------------------------------------

  private initWebGL2(): boolean {
    const gl = this.canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      // Preserve drawing buffer so asynchronous 2D canvas compositing / MediaRecorder
      // video capture always reads the latest rendered frame without black flicker.
      preserveDrawingBuffer: true,
    });
    if (!gl) return false;

    this.gl = gl;

    // Query GPU renderer info
    const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
    if (debugExt) {
      const unmasked = gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL);
      this.rendererName =
        typeof unmasked === 'string' && unmasked.length > 0
          ? unmasked
          : String(gl.getParameter(gl.RENDERER) ?? 'WebGL2 GPU');
    } else {
      this.rendererName = String(gl.getParameter(gl.RENDERER) ?? 'WebGL2 GPU');
    }

    // Probe EXT_color_buffer_float + actual RGBA16F framebuffer completeness
    this.useFloatFbo = this.probeFloatFBOSupport(gl);
    this.backend = this.useFloatFbo ? 'webgl2-float' : 'webgl2-rgba8';

    // Compile all pipeline shader programs
    try {
      this.progSimFog = this.compileProgram(gl, VS_FULLSCREEN, FS_PASS0_SIM_FOG, [
        'u_rawTex',
        'u_simFogDensity',
        'u_time',
        'u_isNight',
      ]);
      this.progDarkH = this.compileProgram(gl, VS_FULLSCREEN, FS_PASS1A_DARK_H, [
        'u_sourceTex',
        'u_airlight',
        'u_texelSizeQ',
      ]);
      this.progDarkV = this.compileProgram(gl, VS_FULLSCREEN, FS_PASS1B_DARK_V, [
        'u_darkHTex',
        'u_omega',
        'u_texelSizeQ',
      ]);
      this.progBox = this.compileProgram(gl, VS_FULLSCREEN, FS_BOX_FILTER, [
        'u_inputTex',
        'u_direction',
        'u_preserveZW',
      ]);
      this.progCoeff = this.compileProgram(
        gl,
        VS_FULLSCREEN,
        FS_PASS3_GUIDED_COEFF,
        ['u_momentsTex', 'u_darkTex', 'u_packRGBA8'],
      );
      this.progRestore = this.compileProgram(
        gl,
        VS_FULLSCREEN,
        FS_PASS5_RESTORE,
        ['u_sourceTex', 'u_meanABTex', 'u_airlight', 'u_packRGBA8', 'u_strength'],
      );
      this.progDisplay = this.compileProgram(
        gl,
        VS_FULLSCREEN,
        FS_PASS6_DISPLAY,
        [
          'u_sourceTex',
          'u_defoggedTex',
          'u_meanABTex',
          'u_airlight',
          'u_splitX',
          'u_viewMode',
          'u_amberGain',
          'u_texelSize',
        ],
      );
      this.progTelemetry = this.compileProgram(
        gl,
        VS_FULLSCREEN,
        FS_PASS7_TELEMETRY,
        ['u_sourceTex', 'u_defoggedTex'],
      );
      this.progMetrics = this.compileProgram(gl, VS_FULLSCREEN, FS_METRICS_PACK, [
        'u_sourceTex',
        'u_defoggedTex',
      ]);
      this.progFlip = this.compileProgram(gl, VS_FULLSCREEN, FS_DOWNSAMPLE_FLIP, [
        'u_inputTex',
      ]);
    } catch (err) {
      console.warn('[ClearPath] WebGL2 shader init failed, falling back to Canvas2D:', err);
      this.gl = null;
      return false;
    }

    this.vao = gl.createVertexArray();
    this.texInput = this.createTexture(gl, 2, 2, false);

    // Allocate fixed-size analysis FBOs
    this.fboTelemetry = this.createFBO(gl, TELEMETRY_W, TELEMETRY_H, false);
    this.fboMetrics = this.createFBO(gl, METRICS_W, METRICS_H, false);
    this.fboOverlayRead = this.createFBO(gl, OVERLAY_W, OVERLAY_H, false);

    if (!this.fboTelemetry || !this.fboMetrics || !this.fboOverlayRead) {
      this.gl = null;
      return false;
    }

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);

    return true;
  }

  private probeFloatFBOSupport(gl: WebGL2RenderingContext): boolean {
    const extFloat = gl.getExtension('EXT_color_buffer_float');
    const extHalf = gl.getExtension('EXT_color_buffer_half_float');
    if (!extFloat && !extHalf) return false;

    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    if (!tex || !fbo) {
      if (tex) gl.deleteTexture(tex);
      if (fbo) gl.deleteFramebuffer(fbo);
      return false;
    }

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA16F,
      4,
      4,
      0,
      gl.RGBA,
      gl.HALF_FLOAT,
      null,
    );

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      tex,
      0,
    );

    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    const err = gl.getError();

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(tex);

    return status === gl.FRAMEBUFFER_COMPLETE && err === gl.NO_ERROR;
  }

  private compileProgram(
    gl: WebGL2RenderingContext,
    vsSrc: string,
    fsSrc: string,
    uniformNames: string[],
  ): CompiledProgram {
    const vs = this.compileShader(gl, gl.VERTEX_SHADER, vsSrc);
    const fs = this.compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);

    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      throw new Error('Failed to create WebGLProgram');
    }

    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);

    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program);
      gl.deleteProgram(program);
      throw new Error(`Program link failed: ${log ?? 'unknown error'}`);
    }

    const uniforms: Record<string, WebGLUniformLocation | null> = {};
    for (const name of uniformNames) {
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    return { program, uniforms };
  }

  private compileShader(
    gl: WebGL2RenderingContext,
    type: number,
    src: string,
  ): WebGLShader {
    const shader = gl.createShader(type);
    if (!shader) throw new Error('Failed to create WebGLShader');
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(`Shader compile failed: ${log ?? 'unknown error'}`);
    }
    return shader;
  }

  private createTexture(
    gl: WebGL2RenderingContext,
    width: number,
    height: number,
    isFloat: boolean,
  ): WebGLTexture {
    const tex = gl.createTexture();
    if (!tex) throw new Error('Failed to allocate WebGLTexture');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    if (isFloat) {
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA16F,
        width,
        height,
        0,
        gl.RGBA,
        gl.HALF_FLOAT,
        null,
      );
    } else {
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        width,
        height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null,
      );
    }
    return tex;
  }

  private createFBO(
    gl: WebGL2RenderingContext,
    width: number,
    height: number,
    isFloat: boolean,
  ): FramebufferTarget | null {
    const texture = this.createTexture(gl, width, height, isFloat);
    const fbo = gl.createFramebuffer();
    if (!fbo) {
      gl.deleteTexture(texture);
      return null;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      texture,
      0,
    );

    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(texture);
      return null;
    }

    return { fbo, texture, width, height, isFloat };
  }

  private deleteFBO(
    gl: WebGL2RenderingContext,
    target: FramebufferTarget | null,
  ): void {
    if (!target) return;
    gl.deleteFramebuffer(target.fbo);
    gl.deleteTexture(target.texture);
  }

  private deleteProcessingFBOs(gl: WebGL2RenderingContext): void {
    this.deleteFBO(gl, this.fboSource);
    this.deleteFBO(gl, this.fboDefogged);
    this.deleteFBO(gl, this.fboDarkH);
    this.deleteFBO(gl, this.fboDark);
    this.deleteFBO(gl, this.fboQuarterTemp);
    this.deleteFBO(gl, this.fboMoments);
    this.deleteFBO(gl, this.fboCoeff);
    this.deleteFBO(gl, this.fboMeanAB);

    this.fboSource = null;
    this.fboDefogged = null;
    this.fboDarkH = null;
    this.fboDark = null;
    this.fboQuarterTemp = null;
    this.fboMoments = null;
    this.fboCoeff = null;
    this.fboMeanAB = null;
  }

  private ensureProcessingFBOs(
    gl: WebGL2RenderingContext,
    srcW: number,
    srcH: number,
  ): void {
    // Cap internal processing at 1280px wide so even 4K uploads sustain 60 FPS
    const scale = srcW > MAX_PROC_WIDTH ? MAX_PROC_WIDTH / srcW : 1.0;
    const targetW = Math.max(64, Math.round((srcW * scale) / 4) * 4);
    const targetH = Math.max(36, Math.round((srcH * scale) / 4) * 4);

    if (targetW === this.procW && targetH === this.procH && this.fboDefogged) {
      return;
    }

    this.deleteProcessingFBOs(gl);
    this.procW = targetW;
    this.procH = targetH;
    this.qW = Math.max(16, Math.round(targetW / 4));
    this.qH = Math.max(16, Math.round(targetH / 4));

    const flt = this.useFloatFbo;
    // Use RGBA16F for fboSource when available so Pass-0 simulated fog has zero 8-bit banding on restore!
    this.fboSource = this.createFBO(gl, this.procW, this.procH, flt);
    this.fboDefogged = this.createFBO(gl, this.procW, this.procH, false);
    this.fboDarkH = this.createFBO(gl, this.qW, this.qH, false);
    this.fboDark = this.createFBO(gl, this.qW, this.qH, flt);
    this.fboQuarterTemp = this.createFBO(gl, this.qW, this.qH, flt);
    this.fboMoments = this.createFBO(gl, this.qW, this.qH, flt);
    this.fboCoeff = this.createFBO(gl, this.qW, this.qH, flt);
    this.fboMeanAB = this.createFBO(gl, this.qW, this.qH, flt);

    // If any float FBO unexpectedly failed at this size, seamlessly drop to RGBA8
    if (
      !this.fboSource ||
      !this.fboDefogged ||
      !this.fboDarkH ||
      !this.fboDark ||
      !this.fboQuarterTemp ||
      !this.fboMoments ||
      !this.fboCoeff ||
      !this.fboMeanAB
    ) {
      if (this.useFloatFbo) {
        this.useFloatFbo = false;
        this.backend = 'webgl2-rgba8';
        this.deleteProcessingFBOs(gl);
        this.fboSource = this.createFBO(gl, this.procW, this.procH, false);
        this.fboDefogged = this.createFBO(gl, this.procW, this.procH, false);
        this.fboDarkH = this.createFBO(gl, this.qW, this.qH, false);
        this.fboDark = this.createFBO(gl, this.qW, this.qH, false);
        this.fboQuarterTemp = this.createFBO(gl, this.qW, this.qH, false);
        this.fboMoments = this.createFBO(gl, this.qW, this.qH, false);
        this.fboCoeff = this.createFBO(gl, this.qW, this.qH, false);
        this.fboMeanAB = this.createFBO(gl, this.qW, this.qH, false);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 7-Pass WebGL2 Frame Execution
  // ---------------------------------------------------------------------------

  private renderFrameWebGL(
    source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
    srcW: number,
    srcH: number,
    timeSec: number,
    airlight: [number, number, number],
  ): void {
    const gl = this.gl;
    if (
      !gl ||
      !this.vao ||
      !this.texInput ||
      !this.progSimFog ||
      !this.progDarkH ||
      !this.progDarkV ||
      !this.progBox ||
      !this.progCoeff ||
      !this.progRestore ||
      !this.progDisplay ||
      !this.progTelemetry ||
      !this.progMetrics ||
      !this.progFlip
    ) {
      return;
    }

    this.ensureProcessingFBOs(gl, srcW, srcH);
    if (
      !this.fboSource ||
      !this.fboDefogged ||
      !this.fboDarkH ||
      !this.fboDark ||
      !this.fboQuarterTemp ||
      !this.fboMoments ||
      !this.fboCoeff ||
      !this.fboMeanAB ||
      !this.fboTelemetry ||
      !this.fboMetrics ||
      !this.fboOverlayRead
    ) {
      return;
    }

    // Ensure canvas drawing buffer has sane size if caller hasn't called resize() yet
    if (this.canvas.width === 0 || this.canvas.height === 0) {
      this.resize(this.procW, this.procH);
    }

    gl.bindVertexArray(this.vao);

    // Upload raw video/image frame with UNPACK_FLIP_Y_WEBGL = true (Architect Fix #2)
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texInput);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

    // -------------------------------------------------------------------------
    // PASS 0 (Conditional): Live Webcam Volumetric Fog Simulator
    // -------------------------------------------------------------------------
    let effectiveSourceTex: WebGLTexture = this.texInput;
    if (this.params.simFogDensity > 0.001) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboSource.fbo);
      gl.viewport(0, 0, this.procW, this.procH);
      gl.useProgram(this.progSimFog.program);
      this.bindTex(gl, 0, this.texInput, this.progSimFog.uniforms.u_rawTex);
      gl.uniform1f(
        this.progSimFog.uniforms.u_simFogDensity,
        this.params.simFogDensity,
      );
      gl.uniform1f(this.progSimFog.uniforms.u_time, timeSec);
      gl.uniform1f(
        this.progSimFog.uniforms.u_isNight,
        this.params.viewMode === 'night_amber' ? 1.0 : 0.0,
      );
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      effectiveSourceTex = this.fboSource.texture;
    }
    this.lastEffectiveSourceTex = effectiveSourceTex;

    const packFlag = this.useFloatFbo ? 0.0 : 1.0;
    const invQW = 1.0 / this.qW;
    const invQH = 1.0 / this.qH;

    // -------------------------------------------------------------------------
    // PASS 1a & 1b: Quarter-Res Separable Min-Filter Dark Channel
    // -------------------------------------------------------------------------
    gl.viewport(0, 0, this.qW, this.qH);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboDarkH.fbo);
    gl.useProgram(this.progDarkH.program);
    this.bindTex(gl, 0, effectiveSourceTex, this.progDarkH.uniforms.u_sourceTex);
    gl.uniform3f(
      this.progDarkH.uniforms.u_airlight,
      airlight[0],
      airlight[1],
      airlight[2],
    );
    gl.uniform2f(this.progDarkH.uniforms.u_texelSizeQ, invQW, invQH);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboDark.fbo);
    gl.useProgram(this.progDarkV.program);
    this.bindTex(gl, 0, this.fboDarkH.texture, this.progDarkV.uniforms.u_darkHTex);
    gl.uniform1f(this.progDarkV.uniforms.u_omega, this.params.strength);
    gl.uniform2f(this.progDarkV.uniforms.u_texelSizeQ, invQW, invQH);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // -------------------------------------------------------------------------
    // PASS 2a & 2b: Quarter-Res Separable Box Filter #1 -> (mu_g, mu_p, mu_gp, mu_gg)
    // -------------------------------------------------------------------------
    gl.useProgram(this.progBox.program);
    gl.uniform1f(this.progBox.uniforms.u_preserveZW, 0.0);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboQuarterTemp.fbo);
    this.bindTex(gl, 0, this.fboDark.texture, this.progBox.uniforms.u_inputTex);
    gl.uniform2f(this.progBox.uniforms.u_direction, invQW, 0.0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboMoments.fbo);
    this.bindTex(
      gl,
      0,
      this.fboQuarterTemp.texture,
      this.progBox.uniforms.u_inputTex,
    );
    gl.uniform2f(this.progBox.uniforms.u_direction, 0.0, invQH);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // -------------------------------------------------------------------------
    // PASS 3: Quarter-Res Guided Filter Linear Regression -> (a', b', mu_g, p')
    // -------------------------------------------------------------------------
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboCoeff.fbo);
    gl.useProgram(this.progCoeff.program);
    this.bindTex(
      gl,
      0,
      this.fboMoments.texture,
      this.progCoeff.uniforms.u_momentsTex,
    );
    this.bindTex(gl, 1, this.fboDark.texture, this.progCoeff.uniforms.u_darkTex);
    gl.uniform1f(this.progCoeff.uniforms.u_packRGBA8, packFlag);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // -------------------------------------------------------------------------
    // PASS 4a & 4b: Quarter-Res Separable Box Filter #2 -> (mean_a, mean_b, mu_g, p')
    // -------------------------------------------------------------------------
    gl.useProgram(this.progBox.program);
    gl.uniform1f(this.progBox.uniforms.u_preserveZW, 1.0);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboQuarterTemp.fbo);
    this.bindTex(gl, 0, this.fboCoeff.texture, this.progBox.uniforms.u_inputTex);
    gl.uniform2f(this.progBox.uniforms.u_direction, invQW, 0.0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboMeanAB.fbo);
    this.bindTex(
      gl,
      0,
      this.fboQuarterTemp.texture,
      this.progBox.uniforms.u_inputTex,
    );
    gl.uniform2f(this.progBox.uniforms.u_direction, 0.0, invQH);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // -------------------------------------------------------------------------
    // PASS 5 (Architect Fix #1): Clean Full-Frame Defogged -> fboDefogged
    // -------------------------------------------------------------------------
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboDefogged.fbo);
    gl.viewport(0, 0, this.procW, this.procH);
    gl.useProgram(this.progRestore.program);
    this.bindTex(gl, 0, effectiveSourceTex, this.progRestore.uniforms.u_sourceTex);
    this.bindTex(
      gl,
      1,
      this.fboMeanAB.texture,
      this.progRestore.uniforms.u_meanABTex,
    );
    gl.uniform3f(
      this.progRestore.uniforms.u_airlight,
      airlight[0],
      airlight[1],
      airlight[2],
    );
    gl.uniform1f(this.progRestore.uniforms.u_packRGBA8, packFlag);
    gl.uniform1f(this.progRestore.uniforms.u_strength, this.params.strength);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // -------------------------------------------------------------------------
    // PASS 6 (Display): Interactive Split-Screen Wipe + 4 View Modes -> Screen
    // -------------------------------------------------------------------------
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.progDisplay.program);
    this.bindTex(gl, 0, effectiveSourceTex, this.progDisplay.uniforms.u_sourceTex);
    this.bindTex(
      gl,
      1,
      this.fboDefogged.texture,
      this.progDisplay.uniforms.u_defoggedTex,
    );
    this.bindTex(
      gl,
      2,
      this.fboMeanAB.texture,
      this.progDisplay.uniforms.u_meanABTex,
    );
    gl.uniform3f(
      this.progDisplay.uniforms.u_airlight,
      airlight[0],
      airlight[1],
      airlight[2],
    );
    gl.uniform1f(this.progDisplay.uniforms.u_splitX, this.params.splitX);
    gl.uniform1i(
      this.progDisplay.uniforms.u_viewMode,
      VIEW_MODE_INT[this.params.viewMode],
    );
    gl.uniform1f(this.progDisplay.uniforms.u_amberGain, this.params.amberGain);
    gl.uniform2f(
      this.progDisplay.uniforms.u_texelSize,
      1.0 / this.procW,
      1.0 / this.procH,
    );
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // -------------------------------------------------------------------------
    // PASS 7 & Staggered Offscreen Analysis Readbacks (Zero Split-Slider Pollution)
    // -------------------------------------------------------------------------
    const runAllInitial = this.frameCount === 0;

    // 7a: 64x36 Telemetry FBO every 3rd frame (20 Hz -> EMA Airlight & Koschmieder V)
    if (runAllInitial || this.frameCount % 3 === 0) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboTelemetry.fbo);
      gl.viewport(0, 0, TELEMETRY_W, TELEMETRY_H);
      gl.useProgram(this.progTelemetry.program);
      this.bindTex(
        gl,
        0,
        effectiveSourceTex,
        this.progTelemetry.uniforms.u_sourceTex,
      );
      this.bindTex(
        gl,
        1,
        this.fboDefogged.texture,
        this.progTelemetry.uniforms.u_defoggedTex,
      );
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.readPixels(
        0,
        0,
        TELEMETRY_W,
        TELEMETRY_H,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        this.telemetryBuf,
      );
      this.telemetry.updateFromTelemetryFBO(
        this.telemetryBuf,
        TELEMETRY_W,
        TELEMETRY_H,
      );
    }

    // 7b: 160x90 Hautiere Blind Contrast Proof every 5th frame (12 Hz)
    if (runAllInitial || this.frameCount % 5 === 1) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboMetrics.fbo);
      gl.viewport(0, 0, METRICS_W, METRICS_H);
      gl.useProgram(this.progMetrics.program);
      this.bindTex(
        gl,
        0,
        effectiveSourceTex,
        this.progMetrics.uniforms.u_sourceTex,
      );
      this.bindTex(
        gl,
        1,
        this.fboDefogged.texture,
        this.progMetrics.uniforms.u_defoggedTex,
      );
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.readPixels(
        0,
        0,
        METRICS_W,
        METRICS_H,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        this.metricsBuf,
      );
      this.telemetry.updateFromHautiereFBO(
        this.metricsBuf,
        METRICS_W,
        METRICS_H,
      );
    }

    // 7c: 320x180 Clean Defogged Corridor + Brake-Light Saliency every 4th frame (15 Hz)
    if (runAllInitial || this.frameCount % 4 === 2) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboOverlayRead.fbo);
      gl.viewport(0, 0, OVERLAY_W, OVERLAY_H);
      gl.useProgram(this.progFlip.program);
      this.bindTex(
        gl,
        0,
        this.fboDefogged.texture,
        this.progFlip.uniforms.u_inputTex,
      );
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.readPixels(
        0,
        0,
        OVERLAY_W,
        OVERLAY_H,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        this.overlayBuf,
      );
      const overlayStats = this.pathOverlay.analyzeDefoggedFrame(
        this.overlayBuf,
        OVERLAY_W,
        OVERLAY_H,
      );
      this.telemetry.setOverlayStats(
        overlayStats.brakeLightsDetected,
        overlayStats.corridorConfidence,
      );
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);
  }

  private bindTex(
    gl: WebGL2RenderingContext,
    unit: number,
    texture: WebGLTexture,
    uniformLoc: WebGLUniformLocation | null,
  ): void {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (uniformLoc !== null) {
      gl.uniform1i(uniformLoc, unit);
    }
  }

  private captureCleanSnapshotsWebGL(maxWidth: number): FrameSnapshotPair | null {
    const gl = this.gl;
    if (
      !gl ||
      !this.vao ||
      !this.progFlip ||
      !this.lastEffectiveSourceTex ||
      !this.fboDefogged ||
      this.procW === 0 ||
      this.procH === 0
    ) {
      return null;
    }

    const snapW = Math.min(maxWidth, this.procW);
    const snapH = Math.max(90, Math.round(snapW * (this.procH / this.procW)));

    if (
      !this.fboSnapshot ||
      this.fboSnapshot.width !== snapW ||
      this.fboSnapshot.height !== snapH
    ) {
      this.deleteFBO(gl, this.fboSnapshot);
      this.fboSnapshot = this.createFBO(gl, snapW, snapH, false);
      if (!this.fboSnapshot) return null;

      this.snapshotCanvas = document.createElement('canvas');
      this.snapshotCanvas.width = snapW;
      this.snapshotCanvas.height = snapH;
      this.snapshotCtx = this.snapshotCanvas.getContext('2d');
      if (!this.snapshotCtx) return null;
      this.snapshotImageData = this.snapshotCtx.createImageData(snapW, snapH);
      this.snapshotBytes = new Uint8Array(
        this.snapshotImageData.data.buffer,
        this.snapshotImageData.data.byteOffset,
        this.snapshotImageData.data.byteLength,
      );
    }

    if (
      !this.fboSnapshot ||
      !this.snapshotCanvas ||
      !this.snapshotCtx ||
      !this.snapshotImageData ||
      !this.snapshotBytes
    ) {
      return null;
    }

    gl.bindVertexArray(this.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboSnapshot.fbo);
    gl.viewport(0, 0, snapW, snapH);
    gl.useProgram(this.progFlip.program);

    // 1. Clean full-frame RAW (effective source including Pass-0 sim fog if enabled)
    this.bindTex(
      gl,
      0,
      this.lastEffectiveSourceTex,
      this.progFlip.uniforms.u_inputTex,
    );
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, snapW, snapH, gl.RGBA, gl.UNSIGNED_BYTE, this.snapshotBytes);
    this.snapshotCtx.putImageData(this.snapshotImageData, 0, 0);
    const rawJpegB64 = this.snapshotCanvas
      .toDataURL('image/jpeg', 0.82)
      .replace(/^data:image\/jpeg;base64,/, '');

    // 2. Clean full-frame DEFOGGED (fboDefogged — never polluted by splitX!)
    this.bindTex(
      gl,
      0,
      this.fboDefogged.texture,
      this.progFlip.uniforms.u_inputTex,
    );
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, snapW, snapH, gl.RGBA, gl.UNSIGNED_BYTE, this.snapshotBytes);
    this.snapshotCtx.putImageData(this.snapshotImageData, 0, 0);
    const defoggedJpegB64 = this.snapshotCanvas
      .toDataURL('image/jpeg', 0.82)
      .replace(/^data:image\/jpeg;base64,/, '');

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);

    return {
      rawJpegB64,
      defoggedJpegB64,
      width: snapW,
      height: snapH,
    };
  }

  // ---------------------------------------------------------------------------
  // Graceful Canvas2D Fallback (if WebGL2 unavailable in headless/old browser)
  // ---------------------------------------------------------------------------

  private initCanvas2DFallback(): void {
    this.backend = 'canvas2d-fallback';
    this.rendererName = 'Canvas2D Software Fallback';
    this.ctx2d = this.canvas.getContext('2d');
    this.fallbackRawCanvas = document.createElement('canvas');
    this.fallbackDefogCanvas = document.createElement('canvas');
  }

  private renderFrameCanvas2D(
    source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
    srcW: number,
    srcH: number,
    _timeSec: number,
    airlight: [number, number, number],
  ): void {
    const ctx = this.ctx2d;
    if (!ctx || !this.fallbackRawCanvas || !this.fallbackDefogCanvas) return;

    const procW = Math.min(640, srcW);
    const procH = Math.max(90, Math.round(procW * (srcH / srcW)));
    this.procW = procW;
    this.procH = procH;

    if (
      this.fallbackRawCanvas.width !== procW ||
      this.fallbackRawCanvas.height !== procH
    ) {
      this.fallbackRawCanvas.width = procW;
      this.fallbackRawCanvas.height = procH;
      this.fallbackDefogCanvas.width = procW;
      this.fallbackDefogCanvas.height = procH;
    }

    const rawCtx = this.fallbackRawCanvas.getContext('2d');
    const defogCtx = this.fallbackDefogCanvas.getContext('2d');
    if (!rawCtx || !defogCtx) return;

    rawCtx.drawImage(source, 0, 0, procW, procH);
    const rawImg = rawCtx.getImageData(0, 0, procW, procH);
    const rawData = rawImg.data;

    // Optional Pass-0 fog sim in Canvas2D fallback
    if (this.params.simFogDensity > 0.001) {
      const f = this.params.simFogDensity * 0.82;
      const keep = 1 - f;
      for (let i = 0; i < rawData.length; i += 4) {
        rawData[i] = Math.round(rawData[i] * keep + 220 * f);
        rawData[i + 1] = Math.round(rawData[i + 1] * keep + 226 * f);
        rawData[i + 2] = Math.round(rawData[i + 2] * keep + 234 * f);
      }
      rawCtx.putImageData(rawImg, 0, 0);
    }

    // Lightweight per-pixel atmospheric contrast recovery using smoothed airlight A
    const defogImg = defogCtx.createImageData(procW, procH);
    const dst = defogImg.data;
    const strength = this.params.strength;
    const airR = Math.max(120, Math.round(airlight[0] * 255));
    const airG = Math.max(120, Math.round(airlight[1] * 255));
    const airB = Math.max(120, Math.round(airlight[2] * 255));
    for (let i = 0; i < rawData.length; i += 4) {
      const r = rawData[i];
      const g = rawData[i + 1];
      const b = rawData[i + 2];
      const minC = Math.min(r / airR, g / airG, b / airB);
      const t = clamp(1 - strength * 0.88 * minC, 0.2, 1.0);
      dst[i] = clamp(Math.round((r - airR) / t + airR), 0, 255);
      dst[i + 1] = clamp(Math.round((g - airG) / t + airG), 0, 255);
      dst[i + 2] = clamp(Math.round((b - airB) / t + airB), 0, 255);
      dst[i + 3] = 255;
    }
    defogCtx.putImageData(defogImg, 0, 0);

    // Composite split screen on main canvas
    const cw = this.canvas.width || procW;
    const ch = this.canvas.height || procH;
    const splitPx = Math.round(this.params.splitX * cw);

    ctx.clearRect(0, 0, cw, ch);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, splitPx, ch);
    ctx.clip();
    ctx.drawImage(this.fallbackRawCanvas, 0, 0, cw, ch);
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.rect(splitPx, 0, cw - splitPx, ch);
    ctx.clip();
    ctx.drawImage(this.fallbackDefogCanvas, 0, 0, cw, ch);
    ctx.restore();

    if (this.frameCount % 5 === 0) {
      this.telemetry.updateFromCanvas2DFallback(rawData, dst, procW, procH);
      const overlayStats = this.pathOverlay.analyzeDefoggedFrame(
        dst,
        procW,
        procH,
      );
      this.telemetry.setOverlayStats(
        overlayStats.brakeLightsDetected,
        overlayStats.corridorConfidence,
      );
    }
  }

  private captureCleanSnapshotsCanvas2D(
    maxWidth: number,
  ): FrameSnapshotPair | null {
    if (!this.fallbackRawCanvas || !this.fallbackDefogCanvas) return null;
    const snapW = Math.min(maxWidth, this.fallbackRawCanvas.width);
    const snapH = Math.max(
      90,
      Math.round(
        snapW * (this.fallbackRawCanvas.height / this.fallbackRawCanvas.width),
      ),
    );

    const tmp = document.createElement('canvas');
    tmp.width = snapW;
    tmp.height = snapH;
    const tctx = tmp.getContext('2d');
    if (!tctx) return null;

    tctx.drawImage(this.fallbackRawCanvas, 0, 0, snapW, snapH);
    const rawJpegB64 = tmp
      .toDataURL('image/jpeg', 0.82)
      .replace(/^data:image\/jpeg;base64,/, '');

    tctx.drawImage(this.fallbackDefogCanvas, 0, 0, snapW, snapH);
    const defoggedJpegB64 = tmp
      .toDataURL('image/jpeg', 0.82)
      .replace(/^data:image\/jpeg;base64,/, '');

    return { rawJpegB64, defoggedJpegB64, width: snapW, height: snapH };
  }

  private getSourceDimensions(
    source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  ): { width: number; height: number; key: string } | null {
    if (source instanceof HTMLVideoElement) {
      if (
        source.readyState < 2 ||
        source.videoWidth === 0 ||
        source.videoHeight === 0
      ) {
        return null;
      }
      return {
        width: source.videoWidth,
        height: source.videoHeight,
        key: `v:${source.currentSrc || 'stream'}:${source.videoWidth}x${source.videoHeight}`,
      };
    }

    if (source instanceof HTMLImageElement) {
      if (
        !source.complete ||
        source.naturalWidth === 0 ||
        source.naturalHeight === 0
      ) {
        return null;
      }
      return {
        width: source.naturalWidth,
        height: source.naturalHeight,
        key: `i:${source.currentSrc || source.src}:${source.naturalWidth}x${source.naturalHeight}`,
      };
    }

    if (source.width === 0 || source.height === 0) return null;
    return {
      width: source.width,
      height: source.height,
      key: `c:${source.width}x${source.height}`,
    };
  }
}
