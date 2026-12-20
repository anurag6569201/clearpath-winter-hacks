import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  CloudSun,
  Loader2,
  LocateFixed,
  MapPin,
  Sparkles,
  Square,
  Volume2,
  XCircle,
} from 'lucide-react';
import type {
  CapabilitiesResponse,
  CopilotDonePayload,
  CopilotLanguage,
  FogBeacon,
  FogTelemetry,
  ToolTraceStep,
} from '../types/clearpath';
import type { OpenWorldContext } from '../services/openWorld';
import {
  CORRIDOR_PRESETS,
  formatProviderBadge,
  SEVERITY_STYLES,
} from '../services/api';
import { AlertsTabContent, ProofTabContent } from './ProofAndBeaconCard';

type SidebarTab = 'steps' | 'proof' | 'alerts';

interface CopilotPanelProps {
  capabilities: CapabilitiesResponse | null;
  backendOnline: boolean;
  onRetryCapabilities: () => void;
  corridor: string;
  onCorridorChange: (corridor: string) => void;
  onDetectLocation?: () => void;
  isLocatingPath?: boolean;
  openWorldContext?: OpenWorldContext | null;
  isLoadingOpenWorld?: boolean;
  language: CopilotLanguage;
  isAnalyzing: boolean;
  autoWatch: boolean;
  autoWatchCountdown: number;
  onToggleAutoWatch: () => void;
  onAnalyzeNow: () => void;
  toolTrace: ToolTraceStep[];
  streamingText: string;
  result: CopilotDonePayload | null;
  error: string | null;
  isSpeaking: boolean;
  onReplayVoice: () => void;
  onStopVoice: () => void;
  telemetry: FogTelemetry | null;
  beacons: FogBeacon[];
  isBroadcastingBeacon: boolean;
  beaconSuccessId: string | null;
  beaconError: string | null;
  onBroadcastBeacon: () => void;
}

export function CopilotPanel({
  capabilities,
  backendOnline,
  onRetryCapabilities,
  corridor,
  onCorridorChange,
  onDetectLocation,
  isLocatingPath = false,
  openWorldContext = null,
  isLoadingOpenWorld = false,
  language,
  isAnalyzing,
  autoWatch,
  autoWatchCountdown,
  onToggleAutoWatch,
  onAnalyzeNow,
  toolTrace,
  streamingText,
  result,
  error,
  isSpeaking,
  onReplayVoice,
  onStopVoice,
  telemetry,
  beacons,
  isBroadcastingBeacon,
  beaconSuccessId,
  beaconError,
  onBroadcastBeacon,
}: CopilotPanelProps) {
  const [activeTab, setActiveTab] = useState<SidebarTab>('proof');
  const prevAnalyzingRef = useRef(isAnalyzing);

  // Auto-switch to live AWS Strands Steps trace when Analyze Path starts
  useEffect(() => {
    if (!prevAnalyzingRef.current && isAnalyzing) {
      setActiveTab('steps');
    }
    prevAnalyzingRef.current = isAnalyzing;
  }, [isAnalyzing]);

  const providerMeta = capabilities
    ? formatProviderBadge(
        capabilities.provider,
        capabilities.model_id,
        capabilities.bedrock_enabled,
      )
    : { label: 'AWS Strands', isAwsCloud: false };

  const activeIntegrations = capabilities
    ? [
        capabilities.powertools_enabled ? 'Powertools' : null,
        capabilities.rekognition_enabled ? 'Rekognition' : null,
        capabilities.polly_enabled ? 'Polly' : null,
        capabilities.dynamodb_enabled ? 'DynamoDB' : null,
      ].filter(Boolean)
    : [];

  const providerTooltip = capabilities
    ? `${capabilities.provider} · ${capabilities.model_id} · Strands SDK v${capabilities.strands_sdk_version}${
        activeIntegrations.length > 0
          ? ` · Active: ${activeIntegrations.join(', ')}`
          : ''
      }`
    : 'Connecting to AWS Strands backend';

  const severityStyle = result
    ? SEVERITY_STYLES[result.severity]
    : SEVERITY_STYLES.MODERATE;

  const advisoryBorderAccent = error
    ? 'border-l-[#E05A5A]'
    : result
      ? severityStyle.banner
      : 'border-l-white/20';

  return (
    <section
      aria-label="AWS Fog Assistant"
      className="flex flex-1 min-h-0 flex-col overflow-hidden rounded-2xl border border-white/[0.07] bg-[#16191F]"
    >
      {/* Part A: Clean Header & Controls */}
      <div className="shrink-0 px-4 pt-3.5 pb-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-[#F3F4F6]">
            AWS Fog Assistant
          </h2>

          {!backendOnline ? (
            <button
              type="button"
              onClick={onRetryCapabilities}
              className="whitespace-nowrap text-[11.5px] font-medium text-[#E09643] hover:underline cursor-pointer"
            >
              Offline · Retry
            </button>
          ) : (
            <span
              title={providerTooltip}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/[0.08] bg-[#101217] px-2.5 py-0.5 text-[11.5px] font-medium text-[#B4BAC6]"
            >
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  providerMeta.isAwsCloud ? 'bg-[#E59A3C]' : 'bg-[#4DB380]'
                }`}
              />
              <span>{providerMeta.label}</span>
            </span>
          )}
        </div>

        {/* Free-Text Any-Path / Location Input + Live GPS Pin */}
        <div className="relative mt-2.5 flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <MapPin className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#848C9B]" />
            <input
              type="text"
              list="clearpath-path-suggestions"
              aria-label="Road or Path Location"
              value={corridor}
              onChange={(e) => onCorridorChange(e.target.value)}
              placeholder="Any road, street, city, or highway…"
              className="w-full rounded-lg border border-white/[0.08] bg-[#101217] py-1.5 pl-8 pr-2.5 text-[12.5px] text-[#E5E7EB] placeholder-[#5E6675] outline-none focus:border-white/25"
            />
            <datalist id="clearpath-path-suggestions">
              {CORRIDOR_PRESETS.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          </div>
          {onDetectLocation && (
            <button
              type="button"
              onClick={onDetectLocation}
              disabled={isLocatingPath}
              title="Fill current road from live GPS location"
              aria-label="Fill current road from live GPS location"
              className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-[#101217] text-[#848C9B] hover:border-[#4DB380]/40 hover:text-[#4DB380] disabled:opacity-60 transition-colors cursor-pointer"
            >
              {isLocatingPath ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#4DB380]" />
              ) : (
                <LocateFixed className="h-3.5 w-3.5" />
              )}
            </button>
          )}
        </div>

        {/* Compact Open-World Live Weather Strip (OSM + Open-Meteo) */}
        {(openWorldContext?.weather || isLoadingOpenWorld) && (
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 rounded-lg border border-white/[0.06] bg-[#101217]/80 px-2.5 py-1 text-[11px] text-[#848C9B]">
            {isLoadingOpenWorld && !openWorldContext?.weather ? (
              <span className="inline-flex items-center gap-1.5 text-[#848C9B]">
                <Loader2 className="h-3 w-3 animate-spin text-[#E59A3C]" />
                <span>Fetching live Open-Meteo + OSM weather…</span>
              </span>
            ) : openWorldContext?.weather ? (
              <>
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <CloudSun className="h-3 w-3 shrink-0 text-[#E59A3C]" />
                  {openWorldContext.weather.temperature_c !== null && (
                    <span className="tabular-nums font-medium text-[#E5E7EB]">
                      {openWorldContext.weather.temperature_c}°C
                    </span>
                  )}
                  {openWorldContext.weather.relative_humidity_pct !== null && (
                    <span className="tabular-nums">
                      · {Math.round(openWorldContext.weather.relative_humidity_pct)}% RH
                    </span>
                  )}
                  {openWorldContext.weather.dew_point_spread_c !== null && (
                    <span className="tabular-nums">
                      · Dew Δ{openWorldContext.weather.dew_point_spread_c}°C
                    </span>
                  )}
                  <span
                    className={`rounded px-1 py-0.2 text-[10px] font-semibold ${
                      openWorldContext.fog_risk === 'SEVERE'
                        ? 'bg-[#E05A4F]/20 text-[#E05A4F]'
                        : openWorldContext.fog_risk === 'HIGH'
                          ? 'bg-[#E59A3C]/20 text-[#E59A3C]'
                          : openWorldContext.fog_risk === 'MODERATE'
                            ? 'bg-[#D4B44A]/15 text-[#D4B44A]'
                            : 'bg-[#4DB380]/15 text-[#4DB380]'
                    }`}
                  >
                    {openWorldContext.fog_risk} Fog Risk
                  </span>
                </div>
                <span
                  title={openWorldContext.location?.display_name ?? openWorldContext.summary}
                  className="truncate text-[10.5px] text-[#5E6675]"
                >
                  {openWorldContext.location?.label
                    ? `${openWorldContext.location.label} · OSM + Open-Meteo`
                    : 'OSM + Open-Meteo'}
                </span>
              </>
            ) : null}
          </div>
        )}

        {/* Primary Action Row */}
        <div className="mt-2 flex items-center gap-2">
          <button
            type="button"
            onClick={onAnalyzeNow}
            disabled={isAnalyzing}
            title="Analyze road visibility and safety guidance (Enter)"
            className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-[#F3F4F6] px-4 py-2 text-[13px] font-semibold text-[#111318] hover:bg-white disabled:opacity-60 transition-colors cursor-pointer"
          >
            {isAnalyzing ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Analyzing…</span>
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                <span>Analyze Path</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onToggleAutoWatch}
            title="Automatically re-analyze road conditions every 12 seconds"
            className={`flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-2 text-[12px] font-medium transition-colors cursor-pointer ${
              autoWatch
                ? 'border-white/20 bg-[#252A34] text-[#F3F4F6]'
                : 'border-white/[0.09] bg-[#101217] text-[#848C9B] hover:border-white/[0.15] hover:text-[#E5E7EB]'
            }`}
          >
            {autoWatch ? (
              <>
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#4DB380]" />
                <span className="tabular-nums">{autoWatchCountdown}s</span>
              </>
            ) : (
              <span>Auto</span>
            )}
          </button>
        </div>
      </div>

      {/* Part B: Clean Advisory Card */}
      <div className="shrink-0 px-4 pb-3">
        <div
          className={`rounded-xl border border-white/[0.06] border-l-[3px] bg-[#1C2028] p-3.5 transition-colors ${advisoryBorderAccent}`}
        >
          {error ? (
            <div>
              <p className="text-[12px] font-medium text-[#E05A5A]">
                Analysis unavailable
              </p>
              <p className="mt-1 text-[12px] leading-[1.5] text-[#B4BAC6]">
                {error}
              </p>
            </div>
          ) : isAnalyzing && streamingText ? (
            <div>
              <p className="text-[12px] font-medium text-[#E59A3C]">
                Analyzing road conditions…
              </p>
              <p className="mt-1.5 max-h-[160px] overflow-y-auto whitespace-pre-wrap text-[12px] leading-[1.5] text-[#B4BAC6] custom-scrollbar">
                {streamingText}
              </p>
            </div>
          ) : result ? (
            <div
              className={`animate-hud-in transition-opacity ${
                isAnalyzing ? 'opacity-70' : 'opacity-100'
              }`}
            >
              {/* Severity Label + Prominent Glanceable Speed Cap */}
              <div className="flex items-baseline justify-between gap-2">
                <span
                  className={`text-[12px] font-medium ${severityStyle.pill}`}
                >
                  {severityStyle.label}
                </span>
                <span className="shrink-0 whitespace-nowrap">
                  <span
                    className={`text-[21px] font-semibold leading-none tracking-[-0.025em] tabular-nums ${severityStyle.speedBadge}`}
                  >
                    ≤ {result.recommended_max_kmh}
                  </span>
                  <span className="ml-1 text-[12px] font-normal text-[#848C9B]">
                    km/h
                  </span>
                </span>
              </div>

              {/* Advisory Headline & Driver Guidance */}
              <div className="mt-2">
                <h3 className="text-[13px] font-semibold leading-snug text-[#F3F4F6]">
                  {result.headline}
                </h3>
                <p className="mt-1 max-h-[210px] overflow-y-auto text-[12px] leading-[1.5] text-[#B4BAC6] custom-scrollbar">
                  {result.driver_action}
                </p>
              </div>

              {/* Quiet Voice Footer */}
              <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2">
                <span className="text-[11px] text-[#848C9B]">
                  {result.audio_base64
                    ? 'Amazon Polly · Kajal'
                    : `Voice · ${language === 'en-IN' ? 'English (IN)' : 'Hindi (IN)'}`}
                </span>

                {isSpeaking ? (
                  <button
                    type="button"
                    onClick={onStopVoice}
                    className="inline-flex items-center gap-1.5 rounded-md bg-white/[0.09] px-2.5 py-1 text-[12px] font-medium text-[#F3F4F6] hover:bg-white/[0.14] transition-colors cursor-pointer"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    <span>Stop</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onReplayVoice}
                    className="inline-flex items-center gap-1.5 rounded-md bg-white/[0.07] px-2.5 py-1 text-[12px] font-medium text-[#F3F4F6] hover:bg-white/[0.12] transition-colors cursor-pointer"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    <span>Listen</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <p className="text-[12.5px] leading-[1.55] text-[#848C9B]">
              Click{' '}
              <span className="font-medium text-[#F3F4F6]">Analyze Path</span>{' '}
              for speed guidance, spoken alerts, and live AWS Strands hazard
              analysis.
            </p>
          )}
        </div>
      </div>

      {/* Part C: Tidy Segmented Tabs (Steps | Proof | Alerts) */}
      <div className="flex flex-1 min-h-0 flex-col border-t border-white/[0.07]">
        <div className="shrink-0 px-4 pt-2.5 pb-1.5">
          <div
            role="tablist"
            aria-label="Assistant Details"
            className="grid grid-cols-3 rounded-lg border border-white/[0.06] bg-[#101217] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'steps'}
              onClick={() => setActiveTab('steps')}
              className={`flex items-center justify-center gap-1.5 rounded-md py-1 text-[12px] font-medium transition-colors cursor-pointer ${
                activeTab === 'steps'
                  ? 'bg-[#252A34] text-[#F3F4F6]'
                  : 'text-[#848C9B] hover:text-[#D1D5DB]'
              }`}
            >
              {isAnalyzing && (
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#E59A3C] animate-pulse" />
              )}
              <span>Steps</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'proof'}
              onClick={() => setActiveTab('proof')}
              className={`flex items-center justify-center gap-1.5 rounded-md py-1 text-[12px] font-medium transition-colors cursor-pointer ${
                activeTab === 'proof'
                  ? 'bg-[#252A34] text-[#F3F4F6]'
                  : 'text-[#848C9B] hover:text-[#D1D5DB]'
              }`}
            >
              <span>Proof</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'alerts'}
              onClick={() => setActiveTab('alerts')}
              className={`flex items-center justify-center gap-1.5 rounded-md py-1 text-[12px] font-medium transition-colors cursor-pointer ${
                activeTab === 'alerts'
                  ? 'bg-[#252A34] text-[#F3F4F6]'
                  : 'text-[#848C9B] hover:text-[#D1D5DB]'
              }`}
            >
              <span>Alerts</span>
              {beacons.length > 0 && (
                <span className="text-[11px] tabular-nums text-[#848C9B]">
                  {beacons.length}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Clean Scrollable Active Tab Body */}
        <div className="custom-scrollbar flex-1 min-h-0 overflow-y-auto px-4 pb-3.5 pt-1">
          {activeTab === 'steps' && (
            <div className="animate-hud-in">
              {toolTrace.length === 0 ? (
                <p className="py-6 text-center text-[12px] leading-relaxed text-[#848C9B]">
                  Run{' '}
                  <span className="font-medium text-[#D1D5DB]">
                    Analyze Path
                  </span>{' '}
                  to watch AWS Strands tools execute live.
                </p>
              ) : (
                <ol className="divide-y divide-white/[0.06]">
                  {toolTrace.map((item) => (
                    <li
                      key={`${item.step}-${item.tool}`}
                      className="py-2 animate-hud-in"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {item.status === 'running' ? (
                            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#E59A3C]" />
                          ) : item.status === 'done' ? (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#4DB380]" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5 shrink-0 text-[#E05A5A]" />
                          )}
                          <span className="truncate font-mono text-[11.5px] text-[#E5E7EB]">
                            {item.tool}()
                          </span>
                        </div>

                        {item.latency_ms !== undefined && (
                          <span className="shrink-0 text-[11px] tabular-nums text-[#848C9B]">
                            {Math.round(item.latency_ms)} ms
                          </span>
                        )}
                      </div>

                      {item.summary && (
                        <p className="mt-0.5 pl-[22px] text-[11.5px] leading-snug text-[#848C9B]">
                          {item.summary}
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              )}

              {result?.strands_metrics && (
                <div className="mt-2 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5 text-[11px] text-[#848C9B]">
                  <span>AWS Strands</span>
                  <span className="tabular-nums">
                    {result.strands_metrics.cycles} cycle
                    {result.strands_metrics.cycles !== 1 ? 's' : ''} ·{' '}
                    {result.strands_metrics.tool_calls} tool
                    {result.strands_metrics.tool_calls !== 1 ? 's' : ''} ·{' '}
                    {Math.round(result.strands_metrics.total_duration_ms)} ms
                  </span>
                </div>
              )}
            </div>
          )}

          {activeTab === 'proof' && (
            <ProofTabContent
              telemetry={telemetry}
              rekognitionProof={result?.rekognition_proof ?? null}
            />
          )}

          {activeTab === 'alerts' && (
            <AlertsTabContent
              beacons={beacons}
              isBroadcastingBeacon={isBroadcastingBeacon}
              beaconSuccessId={beaconSuccessId}
              beaconError={beaconError}
              onBroadcastBeacon={onBroadcastBeacon}
            />
          )}
        </div>
      </div>
    </section>
  );
}
