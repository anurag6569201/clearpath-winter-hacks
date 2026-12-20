import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import {
  AlertTriangle,
  FlipHorizontal2,
  Mic,
  MicOff,
  Radio,
  ScanEye,
  SwitchCamera,
  X,
} from 'lucide-react';
import { useWakeLock } from '../hooks/useWakeLock';
import { IMD_META } from '../services/api';
import type { FogTelemetry } from '../types/clearpath';

export interface DriveModeHUDProps {
  isOpen: boolean;
  onClose: () => void;
  telemetry: FogTelemetry | null;
  liveSpeedKmh: number | null;
  isOverspeeding: boolean;
  nearestBeaconText: string | null;
  isVoiceListening: boolean;
  onToggleVoiceCommand: () => void;
  onAnalyzeNow: () => void;
  onBroadcastBeacon: () => void;
  cameraFacing: 'environment' | 'user';
  onToggleCameraFacing: () => void;
  recommendedMaxKmh?: number | null;
  children?: ReactNode;
}

export function DriveModeHUD({
  isOpen,
  onClose,
  telemetry,
  liveSpeedKmh,
  isOverspeeding,
  nearestBeaconText,
  isVoiceListening,
  onToggleVoiceCommand,
  onAnalyzeNow,
  onBroadcastBeacon,
  cameraFacing,
  onToggleCameraFacing,
  recommendedMaxKmh,
  children,
}: DriveModeHUDProps) {
  const [mirrorMode, setMirrorMode] = useState(false);
  const { isSupported: wakeLockSupported, isActive: wakeLockActive } =
    useWakeLock(isOpen);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const imdMeta = telemetry ? IMD_META[telemetry.imd_category] : null;
  const maxSafeSpeedKmh =
    recommendedMaxKmh ?? imdMeta?.safeSpeedKmh ?? null;
  const visibilityMeters = telemetry
    ? Math.round(telemetry.visibility_m)
    : null;
  const fogDensityPct = telemetry
    ? Math.round(Math.min(100, Math.max(0, telemetry.fog_density_pct)))
    : null;
  const brakeLightsDetected = telemetry?.brake_lights_detected ?? 0;
  const displaySpeed =
    liveSpeedKmh !== null ? Math.max(0, Math.round(liveSpeedKmh)) : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="ClearPath Drive Mode HUD"
      className="fixed inset-0 z-50 bg-[#0A0C10] text-[#F3F4F6] select-none overflow-hidden"
    >
      {/* Optional live defogged canvas / camera viewport layer */}
      {children && (
        <div className="absolute inset-0 z-0 overflow-hidden">
          <div className="h-full w-full">{children}</div>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#0A0C10]/85 via-[#0A0C10]/45 to-[#0A0C10]/95"
          />
        </div>
      )}

      {/* Overspeeding edge glow */}
      {isOverspeeding && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 animate-pulse border-4 border-[#E05A4F]/80 shadow-[inset_0_0_80px_rgba(224,90,79,0.35)]"
        />
      )}

      {/* Mirrorable HUD Content Layer */}
      <div
        className={`relative z-20 flex h-full w-full flex-col justify-between p-4 sm:p-6 transition-transform duration-200 ${
          mirrorMode ? 'scale-x-[-1]' : ''
        }`}
      >
        {/* Top Utility Strip */}
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 rounded-xl border border-white/[0.08] bg-[#16191F]/90 px-3 py-2 backdrop-blur-md">
            <span className="h-2 w-2 rounded-full bg-[#4DB380]" />
            <span className="text-sm font-semibold tracking-tight text-[#F3F4F6]">
              DRIVE HUD
            </span>
            {wakeLockSupported && (
              <span
                className={`hidden sm:inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                  wakeLockActive
                    ? 'bg-[#4DB380]/15 text-[#4DB380]'
                    : 'bg-white/[0.05] text-[#848C9B]'
                }`}
              >
                {wakeLockActive ? 'Screen Awake' : 'Wake Lock Idle'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Rear / Front Camera Toggle */}
            <button
              type="button"
              onClick={onToggleCameraFacing}
              aria-label={`Switch camera facing (currently ${
                cameraFacing === 'environment' ? 'rear' : 'front'
              })`}
              className="flex min-h-[44px] items-center gap-2 rounded-xl border border-white/[0.1] bg-[#16191F]/90 px-3.5 py-2 text-xs sm:text-sm font-medium text-[#F3F4F6] hover:bg-[#1E222B] active:scale-[0.98] transition cursor-pointer backdrop-blur-md"
            >
              <SwitchCamera className="h-4 w-4 text-[#E59A3C]" />
              <span>{cameraFacing === 'environment' ? 'Rear Cam' : 'Front Cam'}</span>
            </button>

            {/* Quick AI Scene Scan */}
            <button
              type="button"
              onClick={onAnalyzeNow}
              aria-label="Run AI fog analysis now"
              className="flex min-h-[44px] items-center gap-2 rounded-xl border border-white/[0.1] bg-[#16191F]/90 px-3.5 py-2 text-xs sm:text-sm font-medium text-[#F3F4F6] hover:bg-[#1E222B] active:scale-[0.98] transition cursor-pointer backdrop-blur-md"
            >
              <ScanEye className="h-4 w-4 text-[#4DB380]" />
              <span className="hidden sm:inline">Analyze</span>
            </button>

            {/* Windshield Mirror Mode Toggle */}
            <button
              type="button"
              onClick={() => setMirrorMode((prev) => !prev)}
              aria-pressed={mirrorMode}
              title="Flip horizontally for night windshield reflection"
              className={`flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 py-2 text-xs sm:text-sm font-semibold active:scale-[0.98] transition cursor-pointer backdrop-blur-md ${
                mirrorMode
                  ? 'border-[#E59A3C]/60 bg-[#E59A3C]/20 text-[#E59A3C]'
                  : 'border-white/[0.1] bg-[#16191F]/90 text-[#D1D5DB] hover:bg-[#1E222B]'
              }`}
            >
              <FlipHorizontal2 className="h-4 w-4" />
              <span>{mirrorMode ? 'HUD Mirror On' : 'HUD Mirror'}</span>
            </button>
          </div>
        </header>

        {/* Center Glanceable Telemetry Stage */}
        <main className="my-auto flex flex-col items-center justify-center gap-4 sm:gap-6 py-3">
          {/* Overspeeding Alert Banner */}
          {isOverspeeding && (
            <div
              role="alert"
              className="flex w-full max-w-2xl animate-pulse items-center justify-center gap-3 rounded-2xl border-2 border-[#E05A4F] bg-[#E05A4F]/20 px-4 py-3 text-center backdrop-blur-md"
            >
              <AlertTriangle className="h-6 w-6 shrink-0 text-[#E05A4F]" />
              <span className="text-base sm:text-xl font-bold tracking-wide text-[#F3F4F6] uppercase">
                Slow Down — Exceeds Safe Fog Speed
                {maxSafeSpeedKmh !== null ? ` (${maxSafeSpeedKmh} km/h)` : ''}
              </span>
            </div>
          )}

          {/* Nearest Fog Patch Warning Banner */}
          {nearestBeaconText && (
            <div
              role="status"
              className="flex w-full max-w-2xl items-center gap-3 rounded-2xl border border-[#E59A3C]/45 bg-[#16191F]/90 px-4 py-3 backdrop-blur-md"
            >
              <Radio className="h-5 w-5 shrink-0 text-[#E59A3C] animate-pulse" />
              <p className="text-sm sm:text-base font-medium text-[#F3F4F6] leading-snug">
                {nearestBeaconText}
              </p>
            </div>
          )}

          {/* Primary Speed vs Safe Max Speed Cluster */}
          <div className="grid w-full max-w-3xl grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-5">
            {/* Current Speed Card */}
            <div
              className={`flex flex-col items-center justify-center rounded-3xl border px-6 py-5 sm:py-7 backdrop-blur-md transition-colors ${
                isOverspeeding
                  ? 'border-[#E05A4F] bg-[#E05A4F]/15 animate-pulse'
                  : 'border-white/[0.1] bg-[#0F1115]/85'
              }`}
            >
              <span className="text-xs sm:text-sm font-semibold uppercase tracking-[0.16em] text-[#848C9B]">
                Current Speed
              </span>
              <div className="mt-1 flex items-baseline gap-2">
                <span
                  className={`text-6xl sm:text-8xl font-bold leading-none tracking-tight tabular-nums ${
                    isOverspeeding ? 'text-[#E05A4F]' : 'text-[#F3F4F6]'
                  }`}
                >
                  {displaySpeed !== null ? displaySpeed : '--'}
                </span>
                <span className="text-lg sm:text-2xl font-medium text-[#848C9B]">
                  km/h
                </span>
              </div>
              <div className="mt-3 flex items-center gap-2 rounded-full border border-white/[0.08] bg-[#16191F]/90 px-3.5 py-1">
                <span className="text-xs uppercase tracking-wider text-[#848C9B]">
                  Max Safe
                </span>
                <span
                  className={`text-base sm:text-lg font-bold tabular-nums ${
                    isOverspeeding ? 'text-[#E59A3C]' : 'text-[#4DB380]'
                  }`}
                >
                  {maxSafeSpeedKmh !== null ? `${maxSafeSpeedKmh} km/h` : '-- km/h'}
                </span>
              </div>
            </div>

            {/* Visibility + IMD Fog Category Card */}
            <div className="flex flex-col items-center justify-center rounded-3xl border border-white/[0.1] bg-[#0F1115]/85 px-6 py-5 sm:py-7 backdrop-blur-md">
              <span className="text-xs sm:text-sm font-semibold uppercase tracking-[0.16em] text-[#848C9B]">
                Forward Visibility
              </span>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-6xl sm:text-8xl font-bold leading-none tracking-tight tabular-nums text-[#F3F4F6]">
                  {visibilityMeters !== null ? visibilityMeters : '--'}
                </span>
                <span className="text-lg sm:text-2xl font-medium text-[#848C9B]">
                  m
                </span>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                {imdMeta ? (
                  <span
                    className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1 text-xs sm:text-sm font-semibold uppercase tracking-wide ${imdMeta.badgeClass}`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${imdMeta.dotClass}`}
                    />
                    IMD {imdMeta.label} ({imdMeta.rangeLabel})
                  </span>
                ) : (
                  <span className="inline-flex items-center rounded-full border border-white/[0.1] bg-[#16191F] px-3.5 py-1 text-xs sm:text-sm font-medium text-[#848C9B]">
                    Calibrating Fog Sensor...
                  </span>
                )}

                {fogDensityPct !== null && (
                  <span className="rounded-full border border-white/[0.08] bg-[#16191F]/90 px-3 py-1 text-xs font-medium tabular-nums text-[#D1D5DB]">
                    Fog {fogDensityPct}%
                  </span>
                )}

                {brakeLightsDetected > 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E05A4F]/50 bg-[#E05A4F]/20 px-3 py-1 text-xs font-semibold text-[#E05A4F]">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    {brakeLightsDetected} Brake{' '}
                    {brakeLightsDetected === 1 ? 'Light' : 'Lights'}
                  </span>
                )}
              </div>
            </div>
          </div>
        </main>

        {/* Bottom 3 Large Thumb-Friendly Action Buttons */}
        <footer className="mx-auto grid w-full max-w-3xl grid-cols-3 gap-3 sm:gap-4">
          {/* 1. Voice Ask */}
          <button
            type="button"
            onClick={onToggleVoiceCommand}
            aria-pressed={isVoiceListening}
            className={`flex min-h-[72px] sm:min-h-[80px] flex-col items-center justify-center gap-1.5 rounded-2xl border px-3 py-3 text-sm sm:text-base font-semibold active:scale-[0.98] transition cursor-pointer backdrop-blur-md ${
              isVoiceListening
                ? 'border-[#4DB380] bg-[#4DB380]/20 text-[#4DB380] animate-pulse'
                : 'border-white/[0.12] bg-[#16191F]/95 text-[#F3F4F6] hover:bg-[#1E222B]'
            }`}
          >
            {isVoiceListening ? (
              <MicOff className="h-6 w-6 shrink-0" />
            ) : (
              <Mic className="h-6 w-6 shrink-0 text-[#4DB380]" />
            )}
            <span>{isVoiceListening ? 'Listening...' : 'Voice Ask'}</span>
          </button>

          {/* 2. Report Fog Beacon */}
          <button
            type="button"
            onClick={onBroadcastBeacon}
            className="flex min-h-[72px] sm:min-h-[80px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-[#E59A3C]/45 bg-[#E59A3C]/15 px-3 py-3 text-sm sm:text-base font-semibold text-[#E59A3C] hover:bg-[#E59A3C]/25 active:scale-[0.98] transition cursor-pointer backdrop-blur-md"
          >
            <Radio className="h-6 w-6 shrink-0" />
            <span>Report Fog</span>
          </button>

          {/* 3. Exit Drive Mode */}
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[72px] sm:min-h-[80px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-[#E05A4F]/35 bg-[#16191F]/95 px-3 py-3 text-sm sm:text-base font-semibold text-[#F3F4F6] hover:border-[#E05A4F]/60 hover:bg-[#E05A4F]/15 hover:text-[#E05A4F] active:scale-[0.98] transition cursor-pointer backdrop-blur-md"
          >
            <X className="h-6 w-6 shrink-0 text-[#E05A4F]" />
            <span>Exit Drive</span>
          </button>
        </footer>
      </div>
    </div>
  );
}
