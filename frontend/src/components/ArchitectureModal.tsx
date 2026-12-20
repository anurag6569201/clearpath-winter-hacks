import { ArrowRight, X } from 'lucide-react';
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

  const cloudServices = [
    {
      name: 'Amazon Bedrock',
      description: 'Nova Lite multimodal vision analysis',
      live: isBedrock,
      fallbackLabel: 'Local',
    },
    {
      name: 'Amazon Rekognition',
      description: 'Before/after object detection proof',
      live: isRekognition,
      fallbackLabel: 'Hautière',
    },
    {
      name: 'Amazon Polly',
      description: 'Kajal neural voice (en-IN / hi-IN)',
      live: isPolly,
      fallbackLabel: 'Browser',
    },
    {
      name: 'DynamoDB + S3',
      description: '2-hour TTL shared fog beacons',
      live: isDynamo,
      fallbackLabel: 'SAM Local',
    },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="arch-modal-title"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm animate-hud-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="custom-scrollbar max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-white/[0.09] bg-[#15181E] shadow-[0_24px_64px_rgba(0,0,0,0.6)]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-white/[0.07] px-6 py-5">
          <div>
            <h2
              id="arch-modal-title"
              className="text-[16px] font-semibold tracking-[-0.015em] text-[#F3F4F6]"
            >
              How ClearPath Works with AWS
            </h2>
            <p className="mt-0.5 text-[13px] text-[#848C9B]">
              Real-time local dehazing paired with AWS Strands Agents and
              optional AWS Cloud services.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-[#848C9B] hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 3-Column Divided Editorial Diagram */}
        <div className="p-6">
          <div className="grid grid-cols-1 divide-y divide-white/[0.07] rounded-xl border border-white/[0.07] bg-[#101217] lg:grid-cols-3 lg:divide-y-0 lg:divide-x">
            {/* Column 1: Local 60 FPS Vision */}
            <div className="flex flex-col p-5">
              <span className="text-[11px] font-medium text-[#68A3D9]">
                01 · Edge
              </span>
              <h3 className="mt-1 text-[14px] font-semibold text-[#F3F4F6]">
                Local 60 FPS Vision
              </h3>

              <div className="mt-4 space-y-3.5 text-[12.5px] leading-relaxed">
                <div>
                  <p className="font-medium text-[#F3F4F6]">Live Inputs</p>
                  <p className="mt-0.5 text-[#848C9B]">
                    Dawn/Night demos, drag-and-drop MP4/JPG, or webcam with fog
                    stress testing.
                  </p>
                </div>

                <div>
                  <p className="font-medium text-[#F3F4F6]">WebGL2 Dehazing</p>
                  <p className="mt-0.5 text-[#848C9B]">
                    Sky-tolerant Dark Channel Prior + guided filter producing
                    clean{' '}
                    <code className="font-mono text-[11px] text-[#B4BAC6]">
                      fboDefogged
                    </code>{' '}
                    frames across 4 driver views.
                  </p>
                </div>

                <div>
                  <p className="font-medium text-[#F3F4F6]">
                    Physics Telemetry
                  </p>
                  <p className="mt-0.5 text-[#848C9B]">
                    Koschmieder visibility, IMD fog tier, Hautière contrast
                    proof, and brake-light saliency.
                  </p>
                </div>
              </div>

              <div className="mt-auto flex items-center gap-1.5 pt-5 text-[11.5px] text-[#848C9B]">
                <span>Sends 640×360 frames + metrics</span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 hidden lg:inline" />
              </div>
            </div>

            {/* Column 2: AWS Strands & Powertools */}
            <div className="flex flex-col p-5">
              <span className="text-[11px] font-medium text-[#E59A3C]">
                02 · Always Active
              </span>
              <h3 className="mt-1 text-[14px] font-semibold text-[#F3F4F6]">
                AWS Strands &amp; Powertools
              </h3>

              <div className="mt-4 space-y-3.5 text-[12.5px] leading-relaxed">
                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="font-medium text-[#F3F4F6]">
                      AWS Strands Agents SDK
                    </p>
                    <span className="text-[11px] tabular-nums text-[#848C9B]">
                      v{capabilities?.strands_sdk_version ?? '1.70+'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[#848C9B]">
                    Streams 4 safety{' '}
                    <code className="font-mono text-[11px] text-[#B4BAC6]">
                      @tool
                    </code>{' '}
                    calls via{' '}
                    <code className="font-mono text-[11px] text-[#B4BAC6]">
                      Agent.stream_async()
                    </code>
                    :
                  </p>
                  <ul className="mt-1.5 space-y-0.5 font-mono text-[11px] text-[#B4BAC6]">
                    <li>classify_imd_and_safe_speed</li>
                    <li>benchmark_visibility_recovery</li>
                    <li>publish_fog_hazard_beacon</li>
                    <li>prepare_voice_safety_alert</li>
                  </ul>
                </div>

                <div>
                  <p className="font-medium text-[#F3F4F6]">
                    Powertools for AWS Lambda
                  </p>
                  <p className="mt-0.5 text-[#848C9B]">
                    Structured JSON logging and CloudWatch EMF metrics per
                    request.
                  </p>
                </div>

                <div>
                  <p className="font-medium text-[#F3F4F6]">AWS SAM Template</p>
                  <p className="mt-0.5 text-[#848C9B]">
                    <code className="font-mono text-[11px] text-[#B4BAC6]">
                      infrastructure/template.yaml
                    </code>{' '}
                    provisioning HttpApi, Python 3.12 Lambda, DynamoDB TTL, and
                    S3.
                  </p>
                </div>
              </div>

              <div className="mt-auto flex items-center gap-1.5 pt-5 text-[11.5px] text-[#848C9B]">
                <span>Upgrades via env vars</span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 hidden lg:inline" />
              </div>
            </div>

            {/* Column 3: Optional AWS Cloud Services */}
            <div className="flex flex-col p-5">
              <span className="text-[11px] font-medium text-[#848C9B]">
                03 · Zero-Code Upgrade
              </span>
              <h3 className="mt-1 text-[14px] font-semibold text-[#F3F4F6]">
                AWS Cloud Services
              </h3>

              <div className="mt-4 divide-y divide-white/[0.06]">
                {cloudServices.map((svc) => (
                  <div
                    key={svc.name}
                    className="py-2.5 first:pt-0 last:pb-0 text-[12.5px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[#F3F4F6]">
                        {svc.name}
                      </span>
                      <span
                        className={`inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium ${
                          svc.live ? 'text-[#E59A3C]' : 'text-[#848C9B]'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            svc.live ? 'bg-[#E59A3C]' : 'bg-white/20'
                          }`}
                        />
                        {svc.live ? 'Live' : svc.fallbackLabel}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[12px] text-[#848C9B]">
                      {svc.description}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Quiet Editorial Rationale Footer */}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-4 text-[12px] leading-relaxed text-[#848C9B]">
            <p className="max-w-3xl">
              <span className="font-medium text-[#D1D5DB]">Why hybrid?</span>{' '}
              Fog clearing runs locally at &lt;16 ms/frame so drivers never
              stall on mobile networks, while AWS Strands and AWS Cloud run
              asynchronously for hazard synthesis, voice alerts, and corridor
              beacons.
            </p>
            <span className="shrink-0 text-[11.5px] text-[#5E6675]">
              Esc to close
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
