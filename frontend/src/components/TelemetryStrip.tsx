import type { FogTelemetry, RendererBackend } from '../types/clearpath';
import type { HazardAnalysisResult } from '../vision/LiveHazardDetector';
import { formatRendererLabel, IMD_META } from '../services/api';

interface TelemetryStripProps {
  telemetry: FogTelemetry | null;
  rendererInfo: {
    backend: RendererBackend;
    renderer: string;
  };
  speedKmh: number | null;
  safeSpeedKmh: number;
  isOverspeeding: boolean;
  simulatedSpeedKmh: number | null;
  onCycleDemoSpeed: () => void;
  hazardAnalysis: HazardAnalysisResult | null;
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
  speedKmh,
  safeSpeedKmh,
  isOverspeeding,
  simulatedSpeedKmh,
  onCycleDemoSpeed,
  hazardAnalysis,
}: TelemetryStripProps) {
  const imdMeta = telemetry ? IMD_META[telemetry.imd_category] : null;
  const visMeters = telemetry ? Math.round(telemetry.visibility_m) : null;
  const fogDensity = telemetry
    ? Math.min(100, Math.max(0, telemetry.fog_density_pct))
    : null;
  const contrastGain = telemetry ? telemetry.contrast_gain_pct : null;
  const fps = telemetry ? telemetry.fps : null;
  const frameMs = telemetry ? telemetry.frame_ms : null;

  const displaySpeed =
    speedKmh !== null ? Math.max(0, Math.round(speedKmh)) : null;
  const rawHazards = hazardAnalysis?.rawHazardCount ?? null;
  const defogHazards = hazardAnalysis?.defoggedHazardCount ?? null;
  const recoveredHazards = hazardAnalysis?.recoveredHazardCount ?? 0;
  const minTtc = hazardAnalysis?.minTtcSeconds ?? null;
  const collisionRisk = hazardAnalysis?.collisionRisk ?? 'SAFE';

  return (
    <section
      aria-label="Live Visibility Telemetry"
      className="grid shrink-0 grid-cols-2 gap-y-2 divide-x-0 px-1 py-1 sm:grid-cols-3 xl:grid-cols-6 xl:gap-y-0 xl:divide-x xl:divide-white/[0.08]"
    >
      {/* 1. Visibility */}
      <div className="pr-3 xl:pr-3.5">
        <p className="text-[11px] font-normal text-[#848C9B]">Visibility</p>
        <div className="mt-0.5 flex items-baseline gap-1.5">
          <span className="text-[17px] font-semibold leading-tight tracking-[-0.02em] tabular-nums text-[#F3F4F6]">
            {visMeters !== null ? `${visMeters} m` : '-- m'}
          </span>
          {imdMeta ? (
            <span
              className="inline-flex items-center gap-1 whitespace-nowrap text-[11.5px] font-medium"
              style={{ color: imdMeta.hex }}
            >
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${imdMeta.dotClass}`}
              />
              {imdMeta.shortLabel}
            </span>
          ) : (
            <span className="text-[11.5px] text-[#848C9B]">Calibrating</span>
          )}
        </div>
      </div>

      {/* 2. Fog Density */}
      <div className="px-2 xl:px-3.5">
        <p className="text-[11px] font-normal text-[#848C9B]">Fog Density</p>
        <div className="mt-0.5 flex items-baseline gap-1.5">
          <span className="text-[17px] font-semibold leading-tight tracking-[-0.02em] tabular-nums text-[#F3F4F6]">
            {fogDensity !== null ? `${Math.round(fogDensity)}%` : '--%'}
          </span>
          <span className="text-[11.5px] text-[#848C9B]">
            {fogDensity !== null ? describeFogVeil(fogDensity) : 'Veil'}
          </span>
        </div>
      </div>

      {/* 3. Contrast */}
      <div className="px-2 xl:px-3.5">
        <p className="text-[11px] font-normal text-[#848C9B]">Contrast</p>
        <div className="mt-0.5 flex items-baseline gap-1.5">
          <span
            className={`text-[17px] font-semibold leading-tight tracking-[-0.02em] tabular-nums ${
              contrastGain !== null && contrastGain > 0
                ? 'text-[#4DB380]'
                : 'text-[#F3F4F6]'
            }`}
          >
            {contrastGain !== null
              ? `${contrastGain >= 0 ? '+' : ''}${Math.round(contrastGain)}%`
              : '--%'}
          </span>
          <span className="text-[11.5px] text-[#848C9B]">gain</span>
        </div>
      </div>

      {/* 4. GPS Speed vs Safe Speed + Demo Speed Simulator */}
      <div className="pr-3 xl:px-3.5">
        <div className="flex items-center justify-between gap-1">
          <p className="text-[11px] font-normal text-[#848C9B]">
            Speed / Safe
          </p>
          <button
            type="button"
            onClick={onCycleDemoSpeed}
            title="Click to cycle Demo Speed simulator (Off -> 0 -> 45 -> 75 km/h) to test overspeed alert"
            className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors cursor-pointer ${
              simulatedSpeedKmh !== null
                ? isOverspeeding
                  ? 'bg-[#E05A4F]/20 text-[#E05A4F]'
                  : 'bg-[#E59A3C]/15 text-[#E59A3C]'
                : 'bg-white/[0.05] text-[#848C9B] hover:bg-white/[0.09] hover:text-[#D1D5DB]'
            }`}
          >
            {simulatedSpeedKmh !== null ? `Demo ${simulatedSpeedKmh}` : 'Demo'}
          </button>
        </div>
        <div className="mt-0.5 flex items-baseline gap-1.5">
          <span
            className={`text-[17px] font-semibold leading-tight tracking-[-0.02em] tabular-nums ${
              isOverspeeding ? 'text-[#E05A4F] animate-pulse' : 'text-[#F3F4F6]'
            }`}
          >
            {displaySpeed !== null ? `${displaySpeed}` : '--'}
          </span>
          <span className="text-[11.5px] tabular-nums text-[#848C9B]">
            / {safeSpeedKmh} km/h
          </span>
        </div>
      </div>

      {/* 5. Live Hazard Recovery & TTC */}
      <div className="px-2 xl:px-3.5">
        <div className="flex items-center justify-between gap-1">
          <p className="text-[11px] font-normal text-[#848C9B]">Hazards</p>
          {minTtc !== null && (
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                collisionRisk === 'CRITICAL'
                  ? 'bg-[#E05A4F]/20 text-[#E05A4F]'
                  : 'bg-[#E59A3C]/15 text-[#E59A3C]'
              }`}
            >
              TTC {minTtc.toFixed(1)}s
            </span>
          )}
        </div>
        <div className="mt-0.5 flex items-baseline gap-1.5">
          <span className="text-[17px] font-semibold leading-tight tracking-[-0.02em] tabular-nums text-[#F3F4F6]">
            {rawHazards !== null && defogHazards !== null ? (
              <>
                <span className="text-[#848C9B]">{rawHazards}</span>
                <span className="mx-1 text-[13px] text-[#5E6675]">→</span>
                <span
                  className={
                    recoveredHazards > 0 ? 'text-[#4DB380]' : 'text-[#F3F4F6]'
                  }
                >
                  {defogHazards}
                </span>
              </>
            ) : (
              '--'
            )}
          </span>
          <span className="text-[11.5px] text-[#848C9B]">
            {recoveredHazards > 0 ? `+${recoveredHazards} clear` : 'tracked'}
          </span>
        </div>
      </div>

      {/* 6. Performance */}
      <div
        className="px-2 xl:pl-3.5 xl:pr-0"
        title={`${formatRendererLabel(rendererInfo.backend)} · ${rendererInfo.renderer}`}
      >
        <p className="text-[11px] font-normal text-[#848C9B]">Performance</p>
        <div className="mt-0.5 flex items-baseline gap-1.5">
          <span className="text-[17px] font-semibold leading-tight tracking-[-0.02em] tabular-nums text-[#F3F4F6]">
            {fps !== null ? `${Math.round(fps)} FPS` : '-- FPS'}
          </span>
          <span className="text-[11.5px] tabular-nums text-[#848C9B]">
            {frameMs !== null ? `${frameMs.toFixed(1)} ms` : '-- ms'}
          </span>
        </div>
      </div>
    </section>
  );
}
