import {
  AlertOctagon,
  CheckCircle2,
  Clock,
  Cpu,
  Gauge,
  Loader2,
  MapPin,
  Play,
  Radio,
  Sparkles,
  Square,
  Terminal,
  Volume2,
  XCircle,
} from 'lucide-react';
import type {
  CapabilitiesResponse,
  CopilotDonePayload,
  CopilotLanguage,
  ToolTraceStep,
} from '../types/clearpath';
import {
  CORRIDOR_PRESETS,
  formatProviderBadge,
  SEVERITY_STYLES,
} from '../services/api';

interface CopilotPanelProps {
  capabilities: CapabilitiesResponse | null;
  backendOnline: boolean;
  onRetryCapabilities: () => void;
  corridor: string;
  onCorridorChange: (corridor: string) => void;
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
}

export function CopilotPanel({
  capabilities,
  backendOnline,
  onRetryCapabilities,
  corridor,
  onCorridorChange,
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
}: CopilotPanelProps) {
  const providerMeta = capabilities
    ? formatProviderBadge(
        capabilities.provider,
        capabilities.model_id,
        capabilities.bedrock_enabled,
      )
    : { label: 'AWS Strands OSS · Local Runtime', isAwsCloud: false };

  const serviceDots = [
    {
      label: 'Strands',
      active: Boolean(capabilities?.strands_sdk_version) || backendOnline,
      cloud: Boolean(capabilities?.bedrock_enabled),
    },
    {
      label: 'Powertools',
      active: Boolean(capabilities?.powertools_enabled),
      cloud: false,
    },
    {
      label: 'Rekognition',
      active: Boolean(capabilities?.rekognition_enabled),
      cloud: Boolean(capabilities?.rekognition_enabled),
    },
    {
      label: 'Polly',
      active: Boolean(capabilities?.polly_enabled),
      cloud: Boolean(capabilities?.polly_enabled),
    },
  ];

  const severityStyle = result
    ? SEVERITY_STYLES[result.severity]
    : SEVERITY_STYLES.MODERATE;

  return (
    <section
      aria-label="AWS Strands Fog Copilot"
      className="rounded-xl border border-slate-800/80 bg-[#111827]/85 p-3 backdrop-blur-md flex flex-col gap-2.5"
    >
      {/* Header + Live AWS Provider Badge */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[#FF9900]/40 bg-[#FF9900]/15 text-[#FFB340]">
              <Sparkles className="h-3.5 w-3.5" />
            </div>
            <h2 className="whitespace-nowrap text-xs font-bold uppercase tracking-wider text-slate-100">
              AWS Strands Fog Copilot
            </h2>
          </div>

          {capabilities?.strands_sdk_version && (
            <span className="shrink-0 whitespace-nowrap font-mono text-[10px] text-slate-400">
              SDK v{capabilities.strands_sdk_version}
            </span>
          )}
        </div>

        {/* Full Untruncated Live Provider Pill + API Status */}
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span
            title={
              capabilities
                ? `Provider: ${capabilities.provider} | Model: ${capabilities.model_id} | Strands SDK v${capabilities.strands_sdk_version}`
                : 'Connecting to AWS Strands FastAPI backend...'
            }
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${
              providerMeta.isAwsCloud
                ? 'border-[#FF9900]/55 bg-[#FF9900]/15 text-[#FFC266] shadow-[0_0_12px_rgba(255,153,0,0.18)]'
                : 'border-sky-400/35 bg-sky-500/10 text-sky-300'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                !backendOnline
                  ? 'bg-slate-500'
                  : providerMeta.isAwsCloud
                    ? 'bg-[#FF9900]'
                    : 'bg-emerald-400'
              }`}
            />
            <span>{providerMeta.label}</span>
          </span>

          {!backendOnline && (
            <button
              type="button"
              onClick={onRetryCapabilities}
              className="whitespace-nowrap font-mono text-[9.5px] text-amber-300 hover:text-amber-200 underline cursor-pointer"
            >
              API offline · Retry
            </button>
          )}
        </div>

        {/* Service Status Dots Row */}
        <div className="flex flex-wrap items-center gap-1">
          {serviceDots.map((svc) => (
            <span
              key={svc.label}
              className={`inline-flex items-center gap-1 whitespace-nowrap rounded border px-1.5 py-0.5 font-mono text-[9px] font-medium ${
                svc.cloud
                  ? 'border-[#FF9900]/35 bg-[#FF9900]/10 text-[#FFB340]'
                  : svc.active
                    ? 'border-slate-700/90 bg-slate-900/90 text-slate-300'
                    : 'border-slate-800/80 bg-slate-950/60 text-slate-500'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  svc.cloud
                    ? 'bg-[#FF9900]'
                    : svc.active
                      ? 'bg-emerald-400'
                      : 'bg-slate-600'
                }`}
              />
              {svc.label}
            </span>
          ))}
        </div>
      </div>

      {/* Corridor Selector + Analyze CTA + Auto-Watch (12s) */}
      <div className="flex flex-col gap-1.5">
        <div className="relative">
          <MapPin className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-sky-400" />
          <select
            aria-label="Highway Corridor"
            value={corridor}
            onChange={(e) => onCorridorChange(e.target.value)}
            className="w-full appearance-none rounded-lg border border-slate-700/80 bg-[#0A101D] py-1.5 pr-7 pl-8 text-xs font-medium text-slate-200 outline-none focus:border-sky-400/60 cursor-pointer"
          >
            {CORRIDOR_PRESETS.map((item) => (
              <option key={item} value={item} className="bg-[#0B1120]">
                {item}
              </option>
            ))}
          </select>
          <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-[10px] text-slate-400">
            ▾
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onAnalyzeNow}
            disabled={isAnalyzing}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#FF9900]/55 bg-gradient-to-r from-[#FF9900]/25 via-amber-500/20 to-sky-500/20 px-3 py-2 text-xs font-semibold text-amber-100 shadow-[0_0_16px_rgba(255,153,0,0.16)] hover:border-[#FF9900]/80 hover:from-[#FF9900]/35 hover:to-sky-500/30 disabled:opacity-65 transition-all cursor-pointer"
          >
            {isAnalyzing ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FFB340]" />
                <span>Running Strands Tools...</span>
              </>
            ) : (
              <>
                <Cpu className="h-3.5 w-3.5 text-[#FFB340]" />
                <span>Analyze Path (AWS Strands)</span>
                <kbd className="hidden sm:inline rounded bg-slate-950/60 px-1 py-0.5 font-mono text-[9px] text-amber-200/80">
                  ↵
                </kbd>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onToggleAutoWatch}
            title="Automatically run AWS Strands Fog Copilot every 12 seconds"
            className={`flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-2 font-mono text-[11px] font-semibold transition-all cursor-pointer ${
              autoWatch
                ? 'border-sky-400/60 bg-sky-500/20 text-sky-200 shadow-[0_0_12px_rgba(56,189,248,0.2)]'
                : 'border-slate-700/80 bg-[#0A101D] text-slate-400 hover:border-slate-600 hover:text-slate-200'
            }`}
          >
            <Radio
              className={`h-3.5 w-3.5 ${autoWatch ? 'animate-pulse text-sky-300' : ''}`}
            />
            <span className="tabular-nums">
              {autoWatch ? `${autoWatchCountdown}s` : '12s'}
            </span>
          </button>
        </div>
      </div>

      {/* Actionable Driver Advisory Card */}
      <div
        className={`rounded-lg border p-2.5 transition-colors ${
          error
            ? 'border-red-500/45 bg-red-950/30'
            : result
              ? severityStyle.banner
              : 'border-slate-800/90 bg-[#0B111F]'
        }`}
      >
        {error ? (
          <div className="flex items-start gap-2 text-xs text-red-200">
            <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
            <div>
              <p className="font-semibold">Copilot Analysis Error</p>
              <p className="mt-0.5 text-[11px] text-red-200/80">{error}</p>
            </div>
          </div>
        ) : isAnalyzing && streamingText ? (
          <div className="text-xs leading-relaxed text-slate-200">
            <div className="mb-1 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-[#FFB340]">
              <span>Synthesizing Driver Advisory...</span>
              <Loader2 className="h-3 w-3 animate-spin" />
            </div>
            <p className="whitespace-pre-wrap text-[11px] text-slate-300">
              {streamingText}
              <span className="ml-0.5 inline-block h-3 w-1.5 animate-pulse bg-sky-400 align-middle" />
            </p>
          </div>
        ) : result ? (
          <div
            className={`flex flex-col gap-2 animate-hud-in transition-opacity ${
              isAnalyzing ? 'opacity-75' : 'opacity-100'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wide ${severityStyle.pill}`}
              >
                {severityStyle.label}
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums ${severityStyle.speedBadge}`}
              >
                <Gauge className="h-3 w-3" />≤ {result.recommended_max_kmh} km/h
              </span>
            </div>

            <div>
              <h3 className="text-xs font-bold leading-snug text-slate-50">
                {result.headline}
              </h3>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                {result.driver_action}
              </p>
            </div>

            {/* Voice Replay Bar */}
            <div className="flex items-center justify-between gap-2 border-t border-slate-700/45 pt-2">
              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-slate-400">
                <Volume2 className="h-3 w-3 text-sky-400" />
                {result.audio_base64
                  ? `Amazon Polly · Kajal (${language})`
                  : `Web Speech (${language})`}
              </span>

              {isSpeaking ? (
                <button
                  type="button"
                  onClick={onStopVoice}
                  className="inline-flex items-center gap-1 rounded-md border border-sky-400/50 bg-sky-500/20 px-2 py-0.5 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/30 cursor-pointer"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  Stop Audio
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onReplayVoice}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900/90 px-2 py-0.5 text-[11px] font-medium text-slate-200 hover:border-sky-400/50 hover:text-sky-200 transition-colors cursor-pointer"
                >
                  <Play className="h-2.5 w-2.5 fill-current" />
                  Replay Voice Alert
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="flex items-start gap-2 text-xs text-slate-400">
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
            <p className="text-[11px] leading-relaxed">
              Click <span className="font-semibold text-amber-200">Analyze Path</span>{' '}
              or press <kbd className="rounded bg-slate-800 px-1 font-mono text-[10px] text-slate-200">Enter</kbd>{' '}
              to invoke live <span className="text-slate-200">AWS Strands @tool</span>{' '}
              safety reasoning &amp; spoken driver guidance.
            </p>
          </div>
        )}
      </div>

      {/* Live Streaming @tool Call Trace Timeline */}
      <div className="rounded-lg border border-slate-800/90 bg-[#080D18] p-2.5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <Terminal className="h-3 w-3 text-[#FF9900]" />
            Live Strands @tool Trace
          </span>
          {isAnalyzing && (
            <span className="inline-flex items-center gap-1 font-mono text-[10px] text-sky-300">
              <span className="h-1.5 w-1.5 rounded-full bg-sky-400 animate-ping" />
              SSE STREAMING
            </span>
          )}
        </div>

        {toolTrace.length === 0 ? (
          <div className="rounded-md border border-dashed border-slate-800 px-2.5 py-2 font-mono text-[10px] text-slate-500">
            Awaiting agent cycle · tools: classify_imd_and_safe_speed, benchmark_visibility_recovery, prepare_voice_safety_alert
          </div>
        ) : (
          <ol className="flex flex-col gap-1.5">
            {toolTrace.map((item) => (
              <li
                key={`${item.step}-${item.tool}`}
                className="flex flex-col gap-0.5 rounded-md border border-slate-800/90 bg-[#0D1424] px-2 py-1.5 animate-hud-in"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="inline-flex h-4 w-5 shrink-0 items-center justify-center rounded bg-slate-800 font-mono text-[9px] font-bold text-slate-300 tabular-nums">
                      {String(item.step).padStart(2, '0')}
                    </span>
                    {item.status === 'running' ? (
                      <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#FFB340]" />
                    ) : item.status === 'done' ? (
                      <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" />
                    ) : (
                      <XCircle className="h-3 w-3 shrink-0 text-red-400" />
                    )}
                    <span className="truncate font-mono text-[11px] font-semibold text-sky-200">
                      {item.tool}()
                    </span>
                  </div>

                  {item.latency_ms !== undefined && (
                    <span className="shrink-0 font-mono text-[10px] tabular-nums text-slate-400">
                      {Math.round(item.latency_ms)} ms
                    </span>
                  )}
                </div>

                {item.summary && (
                  <p className="pl-6 font-mono text-[10px] leading-snug text-slate-300/90">
                    → {item.summary}
                  </p>
                )}
              </li>
            ))}
          </ol>
        )}

        {/* Strands SDK Metrics Footer */}
        {result?.strands_metrics && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-1 border-t border-slate-800/80 pt-1.5 font-mono text-[10px] text-slate-400">
            <span className="inline-flex items-center gap-1 text-[#FFB340]">
              <Clock className="h-3 w-3" />
              Strands Metrics
            </span>
            <span className="tabular-nums text-slate-300">
              {result.strands_metrics.cycles} cycle
              {result.strands_metrics.cycles !== 1 ? 's' : ''} ·{' '}
              {result.strands_metrics.tool_calls} tool
              {result.strands_metrics.tool_calls !== 1 ? 's' : ''} ·{' '}
              {Math.round(result.strands_metrics.total_duration_ms)} ms
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
