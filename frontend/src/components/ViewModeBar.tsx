import { Image as ImageIcon, Pause, Play } from 'lucide-react';
import type { InputSource, ViewMode } from '../types/clearpath';
import { VIEW_MODES } from '../services/api';

interface ViewModeBarProps {
  isVideoMode: boolean;
  inputSource: InputSource;
  uploadedFileName: string | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  onTogglePlayPause: () => void;
  viewMode: ViewMode;
  strength: number;
  onViewModeChange: (mode: ViewMode) => void;
  onStrengthChange: (strength: number) => void;
  autoSweep: boolean;
  onAutoSweepChange: (enabled: boolean) => void;
  showFogDrawer: boolean;
  onToggleFogDrawer: () => void;
  simFogDensity: number;
  onSimFogChange: (density: number) => void;
}

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function ViewModeBar({
  isVideoMode,
  inputSource,
  uploadedFileName,
  isPlaying,
  currentTime,
  duration,
  onTogglePlayPause,
  viewMode,
  strength,
  onViewModeChange,
  onStrengthChange,
  autoSweep,
  onAutoSweepChange,
  showFogDrawer,
  onToggleFogDrawer,
  simFogDensity,
  onSimFogChange,
}: ViewModeBarProps) {
  const strengthPct = Math.round(strength * 100);
  const simFogPct = Math.round(simFogDensity * 100);

  return (
    <section
      aria-label="Playback, View Modes, and Dehaze Controls"
      className="shrink-0 rounded-xl border border-white/[0.07] bg-[#16191F] px-3 py-2"
    >
      {/* Main Unified Single Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Left: Playback / Source Indicator */}
        <div className="flex shrink-0 items-center gap-2">
          {isVideoMode ? (
            <>
              <button
                type="button"
                onClick={onTogglePlayPause}
                title="Play / Pause (Space)"
                aria-label={isPlaying ? 'Pause video' : 'Play video'}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.07] bg-[#101217] text-[#E5E7EB] hover:bg-[#1C2028] hover:text-white transition-colors cursor-pointer"
              >
                {isPlaying ? (
                  <Pause className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5 translate-x-px" />
                )}
              </button>
              <span className="hidden xl:inline whitespace-nowrap text-[11.5px] tabular-nums text-[#848C9B]">
                {formatClock(currentTime)}
                <span className="hidden 2xl:inline text-[#5E6675]">
                  {' '}
                  / {formatClock(duration)}
                </span>
              </span>
            </>
          ) : inputSource === 'webcam' ? (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.06] bg-[#101217] px-2.5 py-1.5 text-[12px] font-medium text-[#D1D5DB]">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#4DB380]" />
              Live
            </span>
          ) : (
            <span
              title={uploadedFileName ?? 'Uploaded image'}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.06] bg-[#101217] px-2.5 py-1.5 text-[12px] font-medium text-[#B4BAC6]"
            >
              <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[#848C9B]" />
              Photo
            </span>
          )}
        </div>

        {/* Center: Clean 4-Mode Segmented Control */}
        <div
          role="tablist"
          aria-label="Vision Output Modes"
          className="flex items-center gap-0.5 rounded-lg border border-white/[0.06] bg-[#101217] p-1"
        >
          {VIEW_MODES.map((mode) => {
            const isActive = viewMode === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onViewModeChange(mode.id)}
                title={`${mode.label} (Key ${mode.hotkey}) — ${mode.description}`}
                className={`whitespace-nowrap rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-[#252A34] text-[#F3F4F6]'
                    : 'text-[#848C9B] hover:text-[#D1D5DB]'
                }`}
              >
                {mode.label}
              </button>
            );
          })}
        </div>

        {/* Right: Strength Slider + Auto-Slide + Fog Test */}
        <div className="flex shrink-0 items-center gap-2.5">
          <label className="flex items-center gap-2">
            <span className="whitespace-nowrap text-[12px] text-[#848C9B]">
              Strength
            </span>
            <input
              type="range"
              min={50}
              max={98}
              step={1}
              value={strengthPct}
              onChange={(e) => onStrengthChange(Number(e.target.value) / 100)}
              aria-label="Dehaze Strength"
              className="calm-slider w-16 2xl:w-20"
            />
            <span className="w-8 text-right text-[12px] font-medium tabular-nums text-[#D1D5DB]">
              {strengthPct}%
            </span>
          </label>

          <span
            className="hidden sm:block h-4 w-px bg-white/[0.08]"
            aria-hidden="true"
          />

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onAutoSweepChange(!autoSweep)}
              title="Auto-slide before/after divider (A)"
              className={`whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
                autoSweep
                  ? 'bg-[#252A34] text-[#F3F4F6]'
                  : 'text-[#848C9B] hover:bg-white/[0.04] hover:text-[#D1D5DB]'
              }`}
            >
              Auto-Slide
            </button>

            <button
              type="button"
              onClick={onToggleFogDrawer}
              title="Simulate dense fog over live feed to test real-time clearing"
              className={`whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
                showFogDrawer
                  ? 'bg-[#252A34] text-[#F3F4F6]'
                  : 'text-[#848C9B] hover:bg-white/[0.04] hover:text-[#D1D5DB]'
              }`}
            >
              <span>Fog Test</span>
              {simFogPct > 0 && (
                <span className="ml-1.5 tabular-nums text-[#E59A3C]">
                  {simFogPct}%
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Conditional Row A: Fog Map Legend (Mode 3 active) */}
      {viewMode === 'heatmap' && (
        <div className="mt-2 flex items-center gap-3 border-t border-white/[0.06] pt-2 text-[11.5px] text-[#848C9B] animate-hud-in">
          <span className="whitespace-nowrap">Clear 0%</span>
          <div className="heatmap-legend-bar h-1.5 flex-1 rounded-full" />
          <span className="whitespace-nowrap">Dense 100%</span>
        </div>
      )}

      {/* Conditional Row B: Fog Test Volumetric Fog Drawer */}
      {showFogDrawer && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-2 animate-hud-in">
          <div className="flex items-center gap-2">
            <span className="text-[12px] font-medium text-[#B4BAC6]">
              Test Fog
            </span>
            <span className="w-9 text-[12px] font-medium tabular-nums text-[#E59A3C]">
              {simFogPct}%
            </span>
          </div>

          <input
            type="range"
            min={0}
            max={95}
            step={1}
            value={simFogPct}
            onChange={(e) => onSimFogChange(Number(e.target.value) / 100)}
            aria-label="Simulated Volumetric Fog Density"
            className="calm-slider calm-slider-amber flex-1 min-w-[120px]"
          />

          <div className="flex items-center gap-1">
            {[
              { label: 'Off', value: 0 },
              { label: 'Dense 55%', value: 0.55 },
              { label: 'Whiteout 82%', value: 0.82 },
            ].map((preset) => {
              const active = Math.abs(simFogDensity - preset.value) < 0.02;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => onSimFogChange(preset.value)}
                  className={`whitespace-nowrap rounded-md border px-2.5 py-1 text-[11.5px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'border-white/[0.12] bg-[#252A34] text-[#F3F4F6]'
                      : 'border-white/[0.06] bg-[#101217] text-[#848C9B] hover:text-[#D1D5DB]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
