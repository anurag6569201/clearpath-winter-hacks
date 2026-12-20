import {
  ArrowRight,
  Cloud,
  Cpu,
  Database,
  Layers,
  Mic,
  ScanEye,
  Server,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import type { CapabilitiesResponse } from '../types/clearpath';

interface ArchitectureModalProps {
  isOpen: boolean;
  onClose: () => void;
  capabilities: CapabilitiesResponse | null;
}

export function ArchitectureModal({
  isOpen,
  onClose,
  capabilities,
}: ArchitectureModalProps) {
  if (!isOpen) return null;

  const isBedrock = Boolean(capabilities?.bedrock_enabled);
  const isRekognition = Boolean(capabilities?.rekognition_enabled);
  const isPolly = Boolean(capabilities?.polly_enabled);
  const isDynamo = Boolean(capabilities?.dynamodb_enabled);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="arch-modal-title"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-md animate-hud-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl overflow-hidden rounded-2xl border border-slate-700/80 bg-[#0B1120] shadow-[0_24px_80px_rgba(0,0,0,0.75)]"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800/90 bg-[#0F172A]/90 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#FF9900]/45 bg-[#FF9900]/15 text-[#FFB340]">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="arch-modal-title"
                className="text-sm font-bold tracking-tight text-slate-50"
              >
                ClearPath AI — Edge-to-AWS Hybrid Architecture
              </h2>
              <p className="font-mono text-[11px] text-slate-400">
                Sub-16ms Life-Safety Local WebGL2 Vision · AWS Strands Agents + Powertools + SAM · 1-Env-Var AWS Cloud Upgrade
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close architecture modal"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900 text-slate-400 hover:border-slate-600 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 3-Layer Visual Flow */}
        <div className="p-5">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {/* Layer 1: Browser Edge */}
            <div className="relative flex flex-col gap-3 rounded-xl border border-sky-500/35 bg-gradient-to-b from-sky-950/35 to-[#0C1322] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-mono text-[10px] font-bold uppercase tracking-wider text-sky-300">
                  <Cpu className="h-3.5 w-3.5 shrink-0" />
                  Layer 1 · Edge Cockpit
                </span>
                <span className="shrink-0 whitespace-nowrap rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[9px] font-bold text-emerald-300">
                  60 FPS LOCAL
                </span>
              </div>

              <div className="space-y-2 text-xs">
                <div className="rounded-lg border border-slate-800 bg-[#090E1B] p-2.5">
                  <p className="font-semibold text-slate-100">
                    3 Live Camera/Video Inputs
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Dawn/Night Demos · Drag-and-Drop MP4/JPG · Live Webcam + Pass-0 Koschmieder Fog Injector
                  </p>
                </div>

                <div className="rounded-lg border border-sky-500/30 bg-[#091326] p-2.5">
                  <p className="font-semibold text-sky-200">
                    7-Pass WebGL2 Vision Engine
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-300">
                    Sky-Tolerant Dark Channel Prior + Quarter-Res Fast Guided Filter → Clean Offscreen{' '}
                    <code className="text-sky-300">fboDefogged</code> → 4 Driver Modes
                  </p>
                </div>

                <div className="rounded-lg border border-slate-800 bg-[#090E1B] p-2.5">
                  <p className="font-semibold text-slate-100">
                    Physics Telemetry &amp; Path Overlay
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Koschmieder Visibility (m) · Official IMD Tier · Hautière Blind Contrast Proof · Lane &amp; Brake-Light Saliency
                  </p>
                </div>
              </div>

              <div className="mt-auto flex items-center justify-end gap-1 font-mono text-[10px] text-sky-300/90">
                <span>Clean 640×360 JPEGs + Telemetry JSON</span>
                <ArrowRight className="h-3.5 w-3.5 hidden lg:inline" />
              </div>
            </div>

            {/* Layer 2: AWS Open-Source Core */}
            <div className="relative flex flex-col gap-3 rounded-xl border border-[#FF9900]/45 bg-gradient-to-b from-[#FF9900]/12 to-[#0C1322] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-mono text-[10px] font-bold uppercase tracking-wider text-[#FFB340]">
                  <Server className="h-3.5 w-3.5 shrink-0" />
                  Layer 2 · AWS Open-Source
                </span>
                <span className="shrink-0 whitespace-nowrap rounded-full border border-[#FF9900]/45 bg-[#FF9900]/15 px-2 py-0.5 font-mono text-[9px] font-bold text-[#FFC266]">
                  ALWAYS ACTIVE
                </span>
              </div>

              <div className="space-y-2 text-xs">
                <div className="rounded-lg border border-[#FF9900]/35 bg-[#121622] p-2.5">
                  <div className="flex items-center justify-between">
                    <p className="font-semibold text-amber-200 flex items-center gap-1">
                      <Sparkles className="h-3.5 w-3.5 text-[#FF9900]" />
                      AWS Strands Agents SDK
                    </p>
                    <span className="font-mono text-[9px] text-slate-400">
                      v{capabilities?.strands_sdk_version ?? '1.70+'}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-300">
                    <code className="text-amber-300">Agent.stream_async()</code> SSE orchestrating 4 domain{' '}
                    <code className="text-sky-300">@tool</code> calls + native{' '}
                    <code className="text-slate-200">result.metrics</code>:
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1 font-mono text-[9.5px] text-sky-200">
                    <span className="rounded bg-slate-900 px-1.5 py-0.5 border border-slate-700">
                      classify_imd_and_safe_speed
                    </span>
                    <span className="rounded bg-slate-900 px-1.5 py-0.5 border border-slate-700">
                      benchmark_visibility_recovery
                    </span>
                    <span className="rounded bg-slate-900 px-1.5 py-0.5 border border-slate-700">
                      publish_fog_hazard_beacon
                    </span>
                    <span className="rounded bg-slate-900 px-1.5 py-0.5 border border-slate-700">
                      prepare_voice_safety_alert
                    </span>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-800 bg-[#090E1B] p-2.5">
                  <p className="font-semibold text-slate-100">
                    Powertools for AWS Lambda
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Structured JSON logging + CloudWatch Embedded Metric Format (EMF) telemetry per request
                  </p>
                </div>

                <div className="rounded-lg border border-slate-800 bg-[#090E1B] p-2.5">
                  <p className="font-semibold text-slate-100">
                    AWS SAM Infrastructure-as-Code
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    <code className="text-amber-300">infrastructure/template.yaml</code> → HttpApi + Python 3.12 Lambda + DynamoDB TTL + Private S3
                  </p>
                </div>
              </div>

              <div className="mt-auto flex items-center justify-end gap-1 font-mono text-[10px] text-[#FFB340]/90">
                <span>Auto-Upgrades via Env Vars</span>
                <ArrowRight className="h-3.5 w-3.5 hidden lg:inline" />
              </div>
            </div>

            {/* Layer 3: AWS Cloud Services */}
            <div className="relative flex flex-col gap-3 rounded-xl border border-slate-700/80 bg-gradient-to-b from-slate-800/40 to-[#0C1322] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-mono text-[10px] font-bold uppercase tracking-wider text-slate-200">
                  <Cloud className="h-3.5 w-3.5 shrink-0 text-[#FF9900]" />
                  Layer 3 · AWS Cloud
                </span>
                <span className="shrink-0 whitespace-nowrap rounded-full border border-slate-600/80 bg-slate-800/80 px-2 py-0.5 font-mono text-[9px] font-bold text-slate-300">
                  ZERO-CODE SWAP
                </span>
              </div>

              <div className="space-y-2 text-xs">
                <div className="rounded-lg border border-slate-800 bg-[#090E1B] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 min-w-0 truncate font-semibold text-slate-100">
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#FF9900]" />
                      <span className="truncate">Bedrock Nova Lite</span>
                    </span>
                    <span
                      className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                        isBedrock
                          ? 'bg-[#FF9900]/20 text-[#FFC266]'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {isBedrock ? 'LIVE' : 'LOCAL FALLBACK'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Multimodal Converse vision analysis on defogged highway frames
                  </p>
                </div>

                <div className="rounded-lg border border-slate-800 bg-[#090E1B] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 min-w-0 truncate font-semibold text-slate-100">
                      <ScanEye className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                      <span className="truncate">Amazon Rekognition</span>
                    </span>
                    <span
                      className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                        isRekognition
                          ? 'bg-[#FF9900]/20 text-[#FFC266]'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {isRekognition ? 'LIVE' : 'HAUTIÈRE PROOF'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Before vs. After <code className="text-slate-300">detect_labels</code> vehicle &amp; hazard proof
                  </p>
                </div>

                <div className="rounded-lg border border-slate-800 bg-[#090E1B] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 min-w-0 truncate font-semibold text-slate-100">
                      <Mic className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <span className="truncate">Polly Kajal Neural</span>
                    </span>
                    <span
                      className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                        isPolly
                          ? 'bg-[#FF9900]/20 text-[#FFC266]'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {isPolly ? 'LIVE' : 'WEB SPEECH'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Hands-free <code className="text-slate-300">en-IN</code> / <code className="text-slate-300">hi-IN</code> spoken alerts for commuters &amp; riders
                  </p>
                </div>

                <div className="rounded-lg border border-slate-800 bg-[#090E1B] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 min-w-0 truncate font-semibold text-slate-100">
                      <Database className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span className="truncate">DynamoDB + S3</span>
                    </span>
                    <span
                      className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                        isDynamo
                          ? 'bg-[#FF9900]/20 text-[#FFC266]'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {isDynamo ? 'LIVE' : 'SAM LOCAL'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    2-hour TTL crowdsourced Fog Patch Beacons warning drivers 2 km behind
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Systems Engineering Rationale Footer */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#080D18] px-4 py-2.5">
            <div className="flex items-start gap-2.5 text-xs text-slate-300">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
              <p className="leading-relaxed">
                <span className="font-semibold text-slate-100">
                  Why Edge + AWS Hybrid?
                </span>{' '}
                Life-safety atmospheric dehazing runs locally in WebGL2 at{' '}
                <span className="font-mono text-sky-300">&lt;16 ms/frame</span> so
                drivers never stall on cellular round-trips, while{' '}
                <span className="font-semibold text-[#FFB340]">
                  AWS Strands Agents &amp; Cloud Services
                </span>{' '}
                run asynchronously for multi-step IMD hazard synthesis, spoken alerts,
                and highway-wide Fog Beacons.
              </p>
            </div>
            <span className="font-mono text-[10px] text-slate-500">
              Press Esc to close
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
