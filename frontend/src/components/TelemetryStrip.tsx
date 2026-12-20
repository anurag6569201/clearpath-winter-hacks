import { Activity, CloudFog, Cpu, Eye } from 'lucide-react';
import type { FogTelemetry, RendererBackend } from '../types/clearpath';
import { formatRendererLabel, IMD_META } from '../services/api';

interface TelemetryStripProps {
  telemetry: FogTelemetry | null;
  rendererInfo: {
    backend: RendererBackend;
    renderer: string;
  };
}

function describeFogVeil(fdi: number): string {
  if (fdi >= 75) return 'Whiteout Veil';
  if (fdi >= 55) return 'Dense Veil';
  if (fdi >= 35) return 'Moderate Haze';
  if (fdi >= 18) return 'Light Mist';
  return 'Clear Air';
}

export function TelemetryStrip({
  telemetry,
  rendererInfo,
}: TelemetryStripProps) {
  const imdMeta = telemetry ? IMD_META[telemetry.imd_category] : IMD_META.DENSE;
  const visMeters = telemetry ? Math.round(telemetry.visibility_m) : null;
  const fogDensity = telemetry ? Math.min(100, Math.max(0, telemetry.fog_density_pct)) : null;
  const contrastGain = telemetry ? telemetry.contrast_gain_pct : null;
  const fps = telemetry ? telemetry.fps : null;
  const frameMs = telemetry ? telemetry.frame_ms : null;

  return (
    <section
      aria-label="Live Telemetry HUD"
      className="grid shrink-0 grid-cols-2 gap-2 xl:grid-cols-4"
    >
      {/* Card 1: Koschmieder Visibility */}
      <div
        className={`relative rounded-xl border border-slate-800/80 border-l-2 ${
          telemetry ? imdMeta.borderAccent : 'border-l-slate-700'
        } bg-[#111827]/85 px-3 py-2 backdrop-blur-md`}
      >
        <div className="flex items-center justify-between gap-1">
          <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <Eye className="h-3 w-3 text-sky-400" />
            Visibility
          </span>
          <span
            className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wide ${
              telemetry
                ? imdMeta.badgeClass
                : 'border-slate-700 bg-slate-800/80 text-slate-400'
            }`}
          >
            {telemetry ? imdMeta.shortLabel : 'INIT'}
          </span>
        </div>

        <div className="mt-1 flex items-baseline justify-between gap-2">
          <div className="font-mono text-xl font-bold leading-none tabular-nums text-slate-50">
            {visMeters !== null ? (
              <>
                {visMeters}
                <span className="ml-1 text-xs font-medium text-slate-400">m</span>
              </>
            ) : (
              <span className="text-slate-500">-- m</span>
            )}
          </div>
          <span className="font-mono text-[10px] tabular-nums text-slate-400">
            {telemetry ? `≤${imdMeta.safeSpeedKmh} km/h` : 'Koschmieder'}
          </span>
        </div>
      </div>

      {/* Card 2: Fog Density Index */}
      <div className="rounded-xl border border-slate-800/80 bg-[#111827]/85 px-3 py-2 backdrop-blur-md">
        <div className="flex items-center justify-between gap-1">
          <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <CloudFog className="h-3 w-3 text-sky-400" />
            Fog Density
          </span>
          <span className="font-mono text-[10px] text-slate-400 truncate">
            {fogDensity !== null ? describeFogVeil(fogDensity) : 'Veil 1−t(x)'}
          </span>
        </div>

        <div className="mt-1 flex items-center gap-2.5">
          <div className="font-mono text-xl font-bold leading-none tabular-nums text-slate-50">
            {fogDensity !== null ? `${fogDensity.toFixed(1)}%` : '--.-%'}
          </div>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800/90">
            <div
              className={`h-full rounded-full transition-all duration-200 ${
                telemetry ? imdMeta.barClass : 'bg-sky-500/50'
              }`}
              style={{ width: `${fogDensity ?? 0}%` }}
            />
          </div>
        </div>
      </div>

      {/* Card 3: Contrast Recovery (Hautière) */}
      <div className="rounded-xl border border-slate-800/80 bg-[#111827]/85 px-3 py-2 backdrop-blur-md">
        <div className="flex items-center justify-between gap-1">
          <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <Activity className="h-3 w-3 text-emerald-400" />
            Contrast Recovery
          </span>
          <span className="font-mono text-[10px] text-slate-400">Hautière</span>
        </div>

        <div className="mt-1 flex items-baseline justify-between gap-2">
          <div
            className={`font-mono text-xl font-bold leading-none tabular-nums ${
              contrastGain !== null && contrastGain >= 0
                ? 'text-sky-300'
                : 'text-slate-200'
            }`}
          >
            {contrastGain !== null
              ? `${contrastGain >= 0 ? '+' : ''}${Math.round(contrastGain)}%`
              : '+---%'}
          </div>
          <span className="font-mono text-[10px] tabular-nums text-emerald-300/90 truncate">
            {telemetry
              ? `Edges ${Math.round(telemetry.raw_edge_density_pct)}%→${Math.round(telemetry.defog_edge_density_pct)}%`
              : 'RMS Lift'}
          </span>
        </div>
      </div>

      {/* Card 4: Edge Engine Performance */}
      <div className="rounded-xl border border-slate-800/80 bg-[#111827]/85 px-3 py-2 backdrop-blur-md">
        <div className="flex items-center justify-between gap-1">
          <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <Cpu className="h-3 w-3 text-[#FF9900]" />
            Edge Engine
          </span>
          <span
            className="inline-flex items-center gap-1 rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-sky-300"
            title={rendererInfo.renderer}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            {formatRendererLabel(rendererInfo.backend)}
          </span>
        </div>

        <div className="mt-1 flex items-baseline justify-between gap-2">
          <div className="font-mono text-xl font-bold leading-none tabular-nums text-slate-50">
            {fps !== null ? `${Math.round(fps)}` : '--'}
            <span className="ml-1 text-xs font-medium text-slate-400">FPS</span>
          </div>
          <span className="font-mono text-[11px] font-medium tabular-nums text-slate-300">
            {frameMs !== null ? `${frameMs.toFixed(1)} ms` : '--.- ms'}
          </span>
        </div>
      </div>
    </section>
  );
}
