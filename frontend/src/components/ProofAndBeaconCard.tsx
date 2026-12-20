import { Check, Loader2, RadioTower } from 'lucide-react';
import type {
  FogBeacon,
  FogTelemetry,
  RekognitionProof,
} from '../types/clearpath';
import { IMD_META } from '../services/api';

interface ProofTabContentProps {
  telemetry: FogTelemetry | null;
  rekognitionProof: RekognitionProof | null;
}

interface AlertsTabContentProps {
  beacons: FogBeacon[];
  isBroadcastingBeacon: boolean;
  beaconSuccessId: string | null;
  beaconError: string | null;
  onBroadcastBeacon: () => void;
}

export interface ProofAndBeaconCardProps
  extends ProofTabContentProps,
    AlertsTabContentProps {}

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

export function ProofTabContent({
  telemetry,
  rekognitionProof,
}: ProofTabContentProps) {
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
    <div className="pt-1 animate-hud-in">
      {/* Quiet Caption Row */}
      <div className="mb-2.5 flex items-center justify-between gap-2 text-[11.5px]">
        <span className="text-[#848C9B]">Visibility Recovery</span>
        {hasRekognitionCloud ? (
          <span className="font-medium text-[#E59A3C]">Amazon Rekognition</span>
        ) : (
          <span className="text-[#848C9B]">
            {rekognitionProof?.grade
              ? `Hautière · ${rekognitionProof.grade}`
              : 'Blind Contrast Proof'}
          </span>
        )}
      </div>

      {/* Minimal Borderless Table */}
      <table className="w-full text-[12px]">
        <thead>
          <tr className="border-b border-white/[0.07] text-[11px] font-medium text-[#848C9B]">
            <th className="pb-2 text-left font-medium">Metric</th>
            <th className="pb-2 text-right font-medium">Before</th>
            <th className="pb-2 text-right font-medium">After</th>
            <th className="pb-2 text-right font-medium">Gain</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.05] tabular-nums">
          <tr>
            <td className="py-2.5 text-[#D1D5DB]">Visible Edges</td>
            <td className="py-2.5 text-right text-[#848C9B]">
              {rawEdges !== null ? `${rawEdges.toFixed(1)}%` : '--'}
            </td>
            <td className="py-2.5 text-right font-medium text-[#F3F4F6]">
              {defogEdges !== null ? `${defogEdges.toFixed(1)}%` : '--'}
            </td>
            <td className="py-2.5 text-right font-medium text-[#4DB380]">
              {edgeDeltaPct !== null
                ? `${edgeDeltaPct >= 0 ? '+' : ''}${edgeDeltaPct}%`
                : '--'}
            </td>
          </tr>
          <tr>
            <td className="py-2.5 text-[#D1D5DB]">RMS Contrast</td>
            <td className="py-2.5 text-right text-[#848C9B]">
              {rawRms !== null ? rawRms.toFixed(2) : '--'}
            </td>
            <td className="py-2.5 text-right font-medium text-[#F3F4F6]">
              {defogRms !== null ? defogRms.toFixed(2) : '--'}
            </td>
            <td className="py-2.5 text-right font-medium text-[#4DB380]">
              {rmsDeltaPct !== null
                ? `${rmsDeltaPct >= 0 ? '+' : ''}${rmsDeltaPct}%`
                : '--'}
            </td>
          </tr>
          {hasRekognitionCloud && rekognitionProof && (
            <tr>
              <td className="py-2.5 text-[#D1D5DB]">Objects Detected</td>
              <td className="py-2.5 text-right text-[#848C9B]">
                {rekognitionProof.raw_label_count}
              </td>
              <td className="py-2.5 text-right font-medium text-[#F3F4F6]">
                {rekognitionProof.defogged_label_count}
              </td>
              <td className="py-2.5 text-right font-medium text-[#E59A3C]">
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

      {/* Highlight Clipping Footer */}
      {telemetry && (
        <div className="mt-2.5 flex items-center justify-between border-t border-white/[0.06] pt-2.5 text-[11.5px]">
          <span className="text-[#848C9B]">Highlight Clipping</span>
          <span
            className={`font-medium tabular-nums ${
              telemetry.saturation_clip_pct <= 2.5
                ? 'text-[#4DB380]'
                : 'text-[#E09643]'
            }`}
          >
            {telemetry.saturation_clip_pct.toFixed(1)}% ·{' '}
            {telemetry.saturation_clip_pct <= 2.5 ? 'Clean' : 'High'}
          </span>
        </div>
      )}

      {/* Newly Recovered Amazon Rekognition Objects */}
      {hasRekognitionCloud &&
        rekognitionProof &&
        rekognitionProof.newly_detected_hazards.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] pt-2.5">
            <span className="text-[11px] text-[#848C9B]">
              Recovered objects:
            </span>
            {rekognitionProof.newly_detected_hazards
              .slice(0, 5)
              .map((label) => (
                <span
                  key={label}
                  className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[11px] text-[#E5E7EB]"
                >
                  {label}
                </span>
              ))}
          </div>
        )}
    </div>
  );
}

export function AlertsTabContent({
  beacons,
  isBroadcastingBeacon,
  beaconSuccessId,
  beaconError,
  onBroadcastBeacon,
}: AlertsTabContentProps) {
  return (
    <div className="pt-1 animate-hud-in">
      <button
        type="button"
        onClick={onBroadcastBeacon}
        disabled={isBroadcastingBeacon}
        className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-[#1C2028] px-3 py-2 text-[12.5px] font-medium text-[#F3F4F6] hover:bg-[#242933] disabled:opacity-60 transition-colors cursor-pointer"
      >
        {isBroadcastingBeacon ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#B4BAC6]" />
            <span>Sharing alert…</span>
          </>
        ) : beaconSuccessId ? (
          <>
            <Check className="h-3.5 w-3.5 text-[#4DB380]" />
            <span>Alert shared</span>
          </>
        ) : (
          <>
            <RadioTower className="h-3.5 w-3.5 text-[#B4BAC6]" />
            <span>Share Fog Alert</span>
          </>
        )}
      </button>

      {beaconError && (
        <p className="mt-2 text-[11.5px] text-[#E05A5A]">{beaconError}</p>
      )}

      {/* Recent Corridor Alerts List */}
      <div className="mt-3">
        {beacons.length === 0 ? (
          <p className="py-6 text-center text-[12px] leading-relaxed text-[#848C9B]">
            No active alerts on nearby highways. Share current fog conditions to
            warn trailing drivers.
          </p>
        ) : (
          <ul className="divide-y divide-white/[0.06]">
            {beacons.slice(0, 6).map((b) => {
              const imd = IMD_META[b.imd_category] ?? IMD_META.DENSE;
              const isDynamo = b.storage_mode === 'aws-sam-dynamodb';
              return (
                <li key={b.beacon_id} className="py-2.5 animate-hud-in">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[12.5px] font-medium text-[#E5E7EB]">
                      {b.corridor}
                    </span>
                    <span className="shrink-0 text-[12px] font-semibold tabular-nums text-[#F3F4F6]">
                      {Math.round(b.visibility_m)} m
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[#848C9B]">
                    <span className="flex items-center gap-1.5 min-w-0 truncate">
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${imd.dotClass}`}
                      />
                      <span>{imd.label}</span>
                      <span className="tabular-nums">
                        · {formatBeaconTime(b.timestamp_ist)}
                      </span>
                    </span>
                    <span className="shrink-0">
                      {isDynamo ? 'DynamoDB · 2h TTL' : 'AWS SAM Local · 2h TTL'}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

export function ProofAndBeaconCard(props: ProofAndBeaconCardProps) {
  return (
    <section
      aria-label="Visibility Proof and Corridor Alerts"
      className="flex flex-col gap-4 rounded-2xl border border-white/[0.07] bg-[#16191F] p-5"
    >
      <ProofTabContent
        telemetry={props.telemetry}
        rekognitionProof={props.rekognitionProof}
      />
      <div className="border-t border-white/[0.07] pt-4">
        <AlertsTabContent
          beacons={props.beacons}
          isBroadcastingBeacon={props.isBroadcastingBeacon}
          beaconSuccessId={props.beaconSuccessId}
          beaconError={props.beaconError}
          onBroadcastBeacon={props.onBroadcastBeacon}
        />
      </div>
    </section>
  );
}
