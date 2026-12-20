import { Eye, Flame, Moon, Navigation, Sliders } from 'lucide-react';
import type { ViewMode } from '../types/clearpath';
import { VIEW_MODES } from '../services/api';

interface ViewModeBarProps {
  viewMode: ViewMode;
  strength: number;
  onViewModeChange: (mode: ViewMode) => void;
  onStrengthChange: (strength: number) => void;
}

const MODE_ICONS: Record<ViewMode, typeof Eye> = {
  dehaze: Eye,
  corridor: Navigation,
  heatmap: Flame,
  night_amber: Moon,
};

export function ViewModeBar({
  viewMode,
  strength,
  onViewModeChange,
  onStrengthChange,
}: ViewModeBarProps) {
  const strengthPct = Math.round(strength * 100);

  return (
    <section
      aria-label="View Modes and Dehaze Tuning"
      className="shrink-0 rounded-xl border border-slate-800/80 bg-[#111827]/85 px-3 py-2 backdrop-blur-md"
    >
      <div className="flex flex-wrap lg:flex-nowrap items-center justify-between gap-2">
        {/* 4 Segmented Mode Buttons (Hotkeys 1–4) */}
        <div className="flex flex-1 min-w-0 flex-wrap lg:flex-nowrap items-center gap-1.5">
          {VIEW_MODES.map((mode) => {
            const Icon = MODE_ICONS[mode.id];
            const isActive = viewMode === mode.id;
            const activeColors =
              mode.id === 'night_amber'
                ? 'border-amber-400/50 bg-amber-500/15 text-amber-200 shadow-[0_0_12px_rgba(245,158,11,0.16)]'
                : mode.id === 'heatmap'
                  ? 'border-orange-400/50 bg-orange-500/15 text-orange-200 shadow-[0_0_12px_rgba(249,115,22,0.16)]'
                  : 'border-sky-400/50 bg-sky-500/15 text-sky-200 shadow-[0_0_12px_rgba(56,189,248,0.18)]';

            return (
              <button
                key={mode.id}
                type="button"
                onClick={() => onViewModeChange(mode.id)}
                title={`${mode.label} (Key ${mode.hotkey}) — ${mode.description}`}
                className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2 py-1.5 text-xs font-medium transition-all cursor-pointer ${
                  isActive
                    ? activeColors
                    : 'border-slate-800 bg-[#0A101E] text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                <kbd
                  className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded font-mono text-[10px] font-bold ${
                    isActive
                      ? 'bg-slate-950/60 text-current'
                      : 'bg-slate-800/90 text-slate-400'
                  }`}
                >
                  {mode.hotkey}
                </kbd>
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden 2xl:inline">{mode.label}</span>
                <span className="2xl:hidden">{mode.shortLabel}</span>
              </button>
            );
          })}
        </div>

        {/* Dehaze Strength Slider (50% - 98%) */}
        <div className="flex shrink-0 items-center gap-2 rounded-lg border border-slate-800/90 bg-[#0A101E] px-2.5 py-1.5">
          <div className="flex items-center gap-1 text-[11px] font-medium text-slate-300">
            <Sliders className="h-3.5 w-3.5 shrink-0 text-sky-400" />
            <span className="whitespace-nowrap">Dehaze ω</span>
          </div>
          <input
            type="range"
            min={50}
            max={98}
            step={1}
            value={strengthPct}
            onChange={(e) => onStrengthChange(Number(e.target.value) / 100)}
            aria-label="Dehaze Strength"
            className="hud-slider w-20 sm:w-24"
          />
          <span className="w-8 text-right font-mono text-xs font-semibold tabular-nums text-sky-300">
            {strengthPct}%
          </span>
        </div>
      </div>

      {/* Heatmap Physics Legend (Revealed when Mode 3 is active) */}
      {viewMode === 'heatmap' && (
        <div className="mt-2 flex items-center gap-3 border-t border-slate-800/80 pt-1.5 animate-hud-in">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-orange-300 shrink-0">
            Optical Veil 1 − t(x)
          </span>
          <div className="flex flex-1 items-center gap-2">
            <span className="font-mono text-[10px] text-sky-300 whitespace-nowrap">
              0% Clear Near-Field
            </span>
            <div className="heatmap-legend-bar h-2 flex-1 rounded-full border border-slate-700/60" />
            <span className="font-mono text-[10px] text-red-300 whitespace-nowrap">
              100% Dense Whiteout
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
