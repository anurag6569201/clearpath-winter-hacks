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
  if (fdi >= 75) return 'Whiteout';
  if (fdi >= 55) return 'Dense';
  if (fdi >= 35) return 'Moderate';
  if (fdi >= 18) return 'Light';
  return 'Clear';
}

export function TelemetryStrip({
  telemetry,
  rendererInfo,
}: TelemetryStripProps) {
  const imdMeta = telemetry ? IMD_META[telemetry.imd_category] : null;
  const visMeters = telemetry ? Math.round(telemetry.visibility_m) : null;
  const fogDensity = telemetry
    ? Math.min(100, Math.max(0, telemetry.fog_density_pct))
    : null;
  const contrastGain = telemetry ? telemetry.contrast_gain_pct : null;
  const fps = telemetry ? telemetry.fps : null;
  const frameMs = telemetry ? telemetry.frame_ms : null;

  return (
    <section
      aria-label="Live Visibility Telemetry"
      className="grid shrink-0 grid-cols-2 divide-y divide-white/[0.08] px-1 py-1 sm:grid-cols-4 sm:divide-y-0 sm:divide-x"
    >
      {/* 1. Visibility */}
      <div className="pb-2 pr-3 sm:pb-0 sm:pr-4">
        <p className="text-[11.5px] font-normal text-[#848C9B]">Visibility</p>
        <div className="mt-0.5 flex items-baseline gap-2">
          <span className="text-[18px] font-semibold leading-tight tracking-[-0.02em] tabular-nums text-[#F3F4F6]">
            {visMeters !== null ? `${visMeters} m` : '-- m'}
          </span>
          {imdMeta ? (
            <span
              className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] font-medium"
              style={{ color: imdMeta.hex }}
            >
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${imdMeta.dotClass}`}
              />
              {imdMeta.label}
            </span>
          ) : (
            <span className="text-[12px] text-[#848C9B]">Calibrating</span>
          )}
        </div>
      </div>

      {/* 2. Fog Density */}
      <div className="pb-2 pl-3 sm:pb-0 sm:px-4">
        <p className="text-[11.5px] font-normal text-[#848C9B]">Fog Density</p>
        <div className="mt-0.5 flex items-baseline gap-2">
          <span className="text-[18px] font-semibold leading-tight tracking-[-0.02em] tabular-nums text-[#F3F4F6]">
            {fogDensity !== null ? `${Math.round(fogDensity)}%` : '--%'}
          </span>
          <span className="text-[12px] text-[#848C9B]">
            {fogDensity !== null ? describeFogVeil(fogDensity) : 'Optical veil'}
          </span>
        </div>
      </div>

      {/* 3. Contrast */}
      <div className="pt-2 pr-3 sm:pt-0 sm:px-4">
        <p className="text-[11.5px] font-normal text-[#848C9B]">Contrast</p>
        <div className="mt-0.5 flex items-baseline gap-2">
          <span
            className={`text-[18px] font-semibold leading-tight tracking-[-0.02em] tabular-nums ${
              contrastGain !== null && contrastGain > 0
                ? 'text-[#4DB380]'
                : 'text-[#F3F4F6]'
            }`}
          >
            {contrastGain !== null
              ? `${contrastGain >= 0 ? '+' : ''}${Math.round(contrastGain)}%`
              : '--%'}
          </span>
          <span className="text-[12px] text-[#848C9B]">recovered</span>
        </div>
      </div>

      {/* 4. Performance */}
      <div
        className="pt-2 pl-3 sm:pt-0 sm:pl-4"
        title={`${formatRendererLabel(rendererInfo.backend)} · ${rendererInfo.renderer}`}
      >
        <p className="text-[11.5px] font-normal text-[#848C9B]">Performance</p>
        <div className="mt-0.5 flex items-baseline gap-2">
          <span className="text-[18px] font-semibold leading-tight tracking-[-0.02em] tabular-nums text-[#F3F4F6]">
            {fps !== null ? `${Math.round(fps)} FPS` : '-- FPS'}
          </span>
          <span className="text-[12px] tabular-nums text-[#848C9B]">
            {frameMs !== null ? `${frameMs.toFixed(1)} ms` : '-- ms'}
          </span>
        </div>
      </div>
    </section>
  );
}
