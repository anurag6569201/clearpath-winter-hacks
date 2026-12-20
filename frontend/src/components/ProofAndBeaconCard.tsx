import {
  BarChart3,
  Check,
  Database,
  Loader2,
  RadioTower,
  ShieldCheck,
} from 'lucide-react';
import type {
  FogBeacon,
  FogTelemetry,
  RekognitionProof,
} from '../types/clearpath';
import { IMD_META } from '../services/api';

interface ProofAndBeaconCardProps {
  telemetry: FogTelemetry | null;
  rekognitionProof: RekognitionProof | null;
  beacons: FogBeacon[];
  isBroadcastingBeacon: boolean;
  beaconSuccessId: string | null;
  beaconError: string | null;
  onBroadcastBeacon: () => void;
}

function formatBeaconTime(timestampIst: string): string {
  const match = timestampIst.match(/T(\d{2}:\d{2})/);
  if (match) return `${match[1]} IST`;
  try {
    const dt = new Date(timestampIst);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
    }
  } catch {
    // ignore parse error
  }
  return 'Just now';
}

export function ProofAndBeaconCard({
  telemetry,
  rekognitionProof,
  beacons,
  isBroadcastingBeacon,
  beaconSuccessId,
  beaconError,
  onBroadcastBeacon,
}: ProofAndBeaconCardProps) {
  const rawEdges = telemetry?.raw_edge_density_pct ?? null;
  const defogEdges = telemetry?.defog_edge_density_pct ?? null;
  const edgeDeltaPct =
    rawEdges !== null && defogEdges !== null
      ? Math.round(((defogEdges - rawEdges) / Math.max(rawEdges, 1)) * 100)
      : null;

  const rawRms = telemetry?.raw_rms_contrast ?? null;
  const defogRms = telemetry?.defog_rms_contrast ?? null;
  const rmsDeltaPct =
    rawRms !== null && defogRms !== null
      ? Math.round(((defogRms - rawRms) / Math.max(rawRms, 0.01)) * 100)
      : null;

  const hasRekognitionCloud =
    rekognitionProof?.source === 'amazon-rekognition';

  return (
    <section
      aria-label="Quantitative Proof and Fog Patch Beacons"
      className="rounded-xl border border-slate-800/80 bg-[#111827]/85 p-3 backdrop-blur-md flex flex-col gap-3"
    >
      {/* Part 1: Before vs After Quantitative Proof */}
      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-100">
            <BarChart3 className="h-3.5 w-3.5 text-sky-400" />
            Before vs. After Proof
          </h2>

          <span
            className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[9px] font-semibold ${
              hasRekognitionCloud
                ? 'border-[#FF9900]/45 bg-[#FF9900]/15 text-[#FFB340]'
                : 'border-sky-500/35 bg-sky-500/10 text-sky-300'
            }`}
          >
            <ShieldCheck className="h-2.5 w-2.5" />
            {hasRekognitionCloud
              ? 'Amazon Rekognition'
              : rekognitionProof?.grade
                ? `Hautière · ${rekognitionProof.grade}`
                : 'Hautière Blind CV'}
          </span>
        </div>

        <div className="overflow-hidden rounded-lg border border-slate-800/90 bg-[#080D18]">
          <table className="w-full text-left font-mono text-[11px]">
            <thead>
              <tr className="border-b border-slate-800/80 bg-slate-900/70 text-[9px] uppercase tracking-wider text-slate-400">
                <th className="px-2 py-1.5 font-semibold">Metric</th>
                <th className="px-2 py-1.5 text-right font-semibold">Raw Fog</th>
                <th className="px-2 py-1.5 text-right font-semibold text-sky-300">
                  ClearPath
                </th>
                <th className="px-2 py-1.5 text-right font-semibold">Delta</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 tabular-nums">
              <tr>
                <td className="px-2 py-1.5 text-slate-300">Visible Edges</td>
                <td className="px-2 py-1.5 text-right text-slate-400">
                  {rawEdges !== null ? `${rawEdges.toFixed(1)}%` : '--'}
                </td>
                <td className="px-2 py-1.5 text-right font-semibold text-slate-100">
                  {defogEdges !== null ? `${defogEdges.toFixed(1)}%` : '--'}
                </td>
                <td className="px-2 py-1.5 text-right font-semibold text-emerald-400">
                  {edgeDeltaPct !== null
                    ? `${edgeDeltaPct >= 0 ? '+' : ''}${edgeDeltaPct}%`
                    : '--'}
                </td>
              </tr>
              <tr>
                <td className="px-2 py-1.5 text-slate-300">RMS Contrast</td>
                <td className="px-2 py-1.5 text-right text-slate-400">
                  {rawRms !== null ? rawRms.toFixed(2) : '--'}
                </td>
                <td className="px-2 py-1.5 text-right font-semibold text-slate-100">
                  {defogRms !== null ? defogRms.toFixed(2) : '--'}
                </td>
                <td className="px-2 py-1.5 text-right font-semibold text-sky-300">
                  {rmsDeltaPct !== null
                    ? `${rmsDeltaPct >= 0 ? '+' : ''}${rmsDeltaPct}%`
                    : '--'}
                </td>
              </tr>
              {hasRekognitionCloud && rekognitionProof && (
                <tr className="bg-[#FF9900]/5">
                  <td className="px-2 py-1.5 font-semibold text-[#FFB340]">
                    Rekognition Obj
                  </td>
                  <td className="px-2 py-1.5 text-right text-slate-400">
                    {rekognitionProof.raw_label_count}
                  </td>
                  <td className="px-2 py-1.5 text-right font-bold text-[#FFC266]">
                    {rekognitionProof.defogged_label_count}
                  </td>
                  <td className="px-2 py-1.5 text-right font-bold text-emerald-400">
                    +
                    {Math.max(
                      0,
                      rekognitionProof.defogged_label_count -
                        rekognitionProof.raw_label_count,
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          {/* Hautière Clipping Guard Footer */}
          {telemetry && (
            <div className="flex items-center justify-between border-t border-slate-800/70 bg-slate-950/40 px-2 py-1 font-mono text-[9.5px] tabular-nums text-slate-400">
              <span>Saturation Clip Guard (σ_sat)</span>
              <span
                className={
                  telemetry.saturation_clip_pct <= 2.5
                    ? 'text-emerald-400 font-semibold'
                    : 'text-amber-300 font-semibold'
                }
              >
                {telemetry.saturation_clip_pct.toFixed(1)}%{' '}
                {telemetry.saturation_clip_pct <= 2.5 ? '· Artifact-Free' : '· High Highlight'}
              </span>
            </div>
          )}

          {/* Newly Detected Amazon Rekognition Hazards */}
          {hasRekognitionCloud &&
            rekognitionProof &&
            rekognitionProof.newly_detected_hazards.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 border-t border-slate-800/80 px-2 py-1.5">
                <span className="font-mono text-[9px] uppercase text-[#FFB340]">
                  Newly Recovered:
                </span>
                {rekognitionProof.newly_detected_hazards.slice(0, 5).map((label) => (
                  <span
                    key={label}
                    className="rounded border border-[#FF9900]/35 bg-[#FF9900]/10 px-1.5 py-0.5 font-mono text-[9px] text-amber-200"
                  >
                    {label}
                  </span>
                ))}
              </div>
            )}
        </div>
      </div>

      {/* Part 2: Crowdsourced Fog Patch Beacon (AWS SAM / DynamoDB) */}
      <div className="border-t border-slate-800/80 pt-2.5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-100">
            <RadioTower className="h-3.5 w-3.5 text-[#FF9900]" />
            Fog Patch Beacons
          </h3>
          <span className="font-mono text-[9px] text-slate-400">
            AWS SAM · 2h TTL
          </span>
        </div>

        <button
          type="button"
          onClick={onBroadcastBeacon}
          disabled={isBroadcastingBeacon}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-sky-400/45 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:border-sky-400/75 hover:bg-sky-500/25 disabled:opacity-60 transition-all cursor-pointer"
        >
          {isBroadcastingBeacon ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Publishing Beacon...</span>
            </>
          ) : beaconSuccessId ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-400" />
              <span className="text-emerald-200">
                Beacon Broadcast ({beaconSuccessId.slice(0, 14)})
              </span>
            </>
          ) : (
            <>
              <RadioTower className="h-3.5 w-3.5 text-sky-300" />
              <span>Broadcast Fog Patch Beacon</span>
            </>
          )}
        </button>

        {beaconError && (
          <p className="mt-1.5 font-mono text-[10px] text-red-300">
            {beaconError}
          </p>
        )}

        {/* Compact Recent Beacons Feed */}
        <div className="mt-2 flex flex-col gap-1.5">
          {beacons.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-800 bg-[#080D18] px-2.5 py-2 text-center font-mono text-[10px] text-slate-500">
              No active beacons yet — broadcast current fog zone to warn vehicles behind.
            </div>
          ) : (
            beacons.slice(0, 4).map((b) => {
              const imd = IMD_META[b.imd_category] ?? IMD_META.DENSE;
              const isDynamo = b.storage_mode === 'aws-sam-dynamodb';
              return (
                <div
                  key={b.beacon_id}
                  className="rounded-lg border border-slate-800/85 bg-[#080D18] px-2.5 py-1.5 animate-hud-in"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[11px] font-semibold text-slate-200">
                      {b.corridor}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] font-bold tabular-nums text-slate-100">
                      {Math.round(b.visibility_m)} m
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded border px-1 py-0.5 font-mono text-[8.5px] font-bold leading-none ${imd.badgeClass}`}
                      >
                        {imd.shortLabel}
                      </span>
                      <span className="font-mono text-[9.5px] tabular-nums text-slate-400">
                        {formatBeaconTime(b.timestamp_ist)}
                      </span>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[8.5px] font-semibold leading-none ${
                        isDynamo
                          ? 'border-[#FF9900]/45 bg-[#FF9900]/15 text-[#FFB340]'
                          : 'border-slate-700/80 bg-slate-900 text-slate-300'
                      }`}
                    >
                      <Database className="h-2.5 w-2.5" />
                      {isDynamo ? 'DynamoDB TTL' : 'SAM-Compatible Local'}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
}
