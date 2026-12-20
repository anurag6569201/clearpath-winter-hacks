/**
 * ClearPath AI — Authoritative Shared Frontend/Backend/Vision Interface Contracts
 *
 * Locked during Bootstrap so Vision (WebGL2), AWS Strands Backend, and Cockpit UI
 * can develop in parallel with zero integration friction.
 */

export type ViewMode = 'dehaze' | 'corridor' | 'heatmap' | 'night_amber';

export type InputSource = 'demo_day' | 'demo_night' | 'upload' | 'webcam';

export type IMDCategory =
  | 'VERY_DENSE'
  | 'DENSE'
  | 'MODERATE'
  | 'SHALLOW'
  | 'CLEAR';

export type SeverityLevel =
  | 'CRITICAL'
  | 'HIGH'
  | 'MODERATE'
  | 'LOW'
  | 'CLEAR';

export type RendererBackend =
  | 'webgl2-float'
  | 'webgl2-rgba8'
  | 'canvas2d-fallback';

export type StrandsProvider =
  | 'amazon-bedrock'
  | 'strands-gemini'
  | 'strands-openai'
  | 'strands-ollama-local'
  | 'strands-local-runtime';

export type CopilotLanguage = 'en-IN' | 'hi-IN';

export type BeaconStorageMode =
  | 'aws-sam-dynamodb'
  | 'local-sam-compatible-store';

export interface FogTelemetry {
  visibility_m: number;
  imd_category: IMDCategory;
  fog_density_pct: number;
  contrast_gain_pct: number;
  raw_rms_contrast: number;
  defog_rms_contrast: number;
  raw_edge_density_pct: number;
  defog_edge_density_pct: number;
  saturation_clip_pct: number;
  brake_lights_detected: number;
  corridor_confidence: number;
  fps: number;
  frame_ms: number;
  airlight_rgb: [number, number, number];
}

export interface DehazeParams {
  strength: number;
  viewMode: ViewMode;
  splitX: number;
  simFogDensity: number;
  amberGain: number;
  autoSweep: boolean;
}

export interface FrameSnapshotPair {
  rawJpegB64: string;
  defoggedJpegB64: string;
  width: number;
  height: number;
}

export interface DehazeEngineInterface {
  setParams(partial: Partial<DehazeParams>): void;
  renderFrame(
    source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
    timeSec: number,
  ): FogTelemetry | null;
  captureCleanSnapshots(maxWidth?: number): FrameSnapshotPair | null;
  getRendererInfo(): {
    backend: 'webgl2-float' | 'webgl2-rgba8' | 'canvas2d-fallback';
    renderer: string;
  };
  resize(width: number, height: number): void;
  reset?: () => void;
  getCanvases?: () => {
    canvas: HTMLCanvasElement;
    overlayCanvas: HTMLCanvasElement | null;
  };
  dispose(): void;
}

export interface CapabilitiesResponse {
  strands_sdk_version: string;
  provider: StrandsProvider;
  model_id: string;
  bedrock_enabled: boolean;
  aws_iam_enabled: boolean;
  rekognition_enabled: boolean;
  polly_enabled: boolean;
  dynamodb_enabled: boolean;
  powertools_enabled: boolean;
  multimodal_vision: boolean;
}

export interface CopilotTelemetryPayload {
  visibility_m: number;
  imd_category: IMDCategory;
  fog_density_pct: number;
  contrast_gain_pct: number;
  raw_rms_contrast: number;
  defog_rms_contrast: number;
  raw_edge_density_pct: number;
  defog_edge_density_pct: number;
  saturation_clip_pct?: number;
  brake_lights_detected: number;
  corridor_confidence?: number;
  fps: number;
  frame_ms: number;
  airlight_rgb?: [number, number, number];
}

export interface CopilotAnalyzeRequest {
  telemetry: CopilotTelemetryPayload;
  corridor: string;
  language: CopilotLanguage;
  defogged_jpeg_b64?: string | null;
  raw_jpeg_b64?: string | null;
  lat?: number | null;
  lng?: number | null;
}

export interface ToolTraceStep {
  step: number;
  tool: string;
  status: 'running' | 'done' | 'error';
  input?: Record<string, unknown>;
  latency_ms?: number;
  summary?: string;
  data?: Record<string, unknown>;
}

export interface RekognitionLabel {
  name: string;
  confidence: number;
  instances?: number;
}

export interface RekognitionProof {
  source: 'amazon-rekognition' | 'local-cv-hautiere';
  raw_label_count: number;
  defogged_label_count: number;
  raw_labels: RekognitionLabel[];
  defogged_labels: RekognitionLabel[];
  newly_detected_hazards: string[];
  edge_gain_pct?: number;
  contrast_gain_pct?: number;
  grade?: string;
}

export interface StrandsMetrics {
  cycles: number;
  total_duration_ms: number;
  tool_calls: number;
  input_tokens?: number;
  output_tokens?: number;
}

export interface CopilotDonePayload {
  provider: StrandsProvider;
  model_id: string;
  severity: SeverityLevel;
  imd_category: IMDCategory;
  recommended_max_kmh: number;
  headline: string;
  driver_action: string;
  spoken_text: string;
  audio_base64: string | null;
  rekognition_proof: RekognitionProof | null;
  strands_metrics: StrandsMetrics;
}

export interface FogBeacon {
  beacon_id: string;
  corridor: string;
  visibility_m: number;
  imd_category: IMDCategory;
  fog_density_pct: number;
  summary: string;
  timestamp_ist: string;
  expires_at: number;
  storage_mode: BeaconStorageMode;
  lat?: number | null;
  lng?: number | null;
}

export interface CreateBeaconRequest {
  corridor: string;
  visibility_m: number;
  imd_category: IMDCategory;
  fog_density_pct: number;
  summary: string;
  lat?: number | null;
  lng?: number | null;
}
