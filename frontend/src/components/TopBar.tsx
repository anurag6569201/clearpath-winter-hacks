import { useRef } from 'react';
import {
  Camera,
  CloudFog,
  Layers,
  Moon,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  CopilotLanguage,
  FogTelemetry,
  IMDCategory,
  InputSource,
} from '../types/clearpath';
import { IMD_META } from '../services/api';

interface TopBarProps {
  inputSource: InputSource;
  uploadedFileName: string | null;
  onSelectSource: (source: InputSource) => void;
  onUploadFile: (file: File) => void;
  telemetry: FogTelemetry | null;
  voiceEnabled: boolean;
  isSpeaking: boolean;
  language: CopilotLanguage;
  onToggleVoice: () => void;
  onToggleLanguage: () => void;
  onOpenArchitecture: () => void;
}

export function TopBar({
  inputSource,
  uploadedFileName,
  onSelectSource,
  onUploadFile,
  telemetry,
  voiceEnabled,
  isSpeaking,
  language,
  onToggleVoice,
  onToggleLanguage,
  onOpenArchitecture,
}: TopBarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const imdCategory: IMDCategory = telemetry?.imd_category ?? 'DENSE';
  const imdMeta = IMD_META[imdCategory];
  const isVeryDense = telemetry !== null && imdCategory === 'VERY_DENSE';

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadFile(file);
    }
    // Allow re-selecting the exact same file cleanly
    e.target.value = '';
  };

  return (
    <header className="shrink-0 border-b border-slate-800/90 bg-[#0B101D]/95 backdrop-blur-md px-3 py-1.5 lg:h-[52px] lg:py-0">
      <div className="flex h-full flex-wrap items-center justify-between gap-2">
        {/* Left: ClearPath AI Brand & Winter Hacks Badge */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-sky-400/35 bg-gradient-to-br from-sky-500/20 via-sky-500/10 to-slate-900 shadow-[0_0_16px_rgba(56,189,248,0.18)]">
            <svg
              viewBox="0 0 28 28"
              className="h-5 w-5"
              fill="none"
              aria-hidden="true"
            >
              {/* Highway corridor piercing through fog bands */}
              <path
                d="M5 23L11.5 7H16.5L23 23"
                stroke="#38BDF8"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M14 9.5V13.5M14 16.5V21.5"
                stroke="#E0F2FE"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <path
                d="M4 11.5H9M19 11.5H24M3 16H7.5M20.5 16H25"
                stroke="#FF9900"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeOpacity="0.85"
              />
            </svg>
          </div>

          <div className="flex items-center gap-2 min-w-0">
            <div className="leading-none">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-bold tracking-tight text-slate-50">
                  CLEARPATH
                </span>
                <span className="text-sm font-semibold tracking-tight text-sky-400">
                  AI
                </span>
              </div>
              <p className="hidden xl:block text-[10px] tracking-wide text-slate-400 mt-0.5">
                Winter Fog Vision Cockpit
              </p>
            </div>

            <span className="hidden sm:inline-flex items-center gap-1 rounded-full border border-[#FF9900]/35 bg-[#FF9900]/10 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-[#FFB340]">
              WINTER HACKS · AWS
            </span>
          </div>
        </div>

        {/* Center: 4 Instant Input Source Buttons */}
        <nav
          aria-label="Video Input Sources"
          className="flex items-center gap-1 rounded-lg border border-slate-800/90 bg-[#070B13] p-0.5"
        >
          <button
            type="button"
            onClick={() => onSelectSource('demo_day')}
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-all cursor-pointer ${
              inputSource === 'demo_day'
                ? 'bg-sky-500/20 text-sky-200 border border-sky-400/45 shadow-[0_0_12px_rgba(56,189,248,0.18)]'
                : 'border border-transparent text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
            }`}
          >
            <CloudFog className="h-3.5 w-3.5 text-sky-400" />
            <span>Dawn Fog</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectSource('demo_night')}
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-all cursor-pointer ${
              inputSource === 'demo_night'
                ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45 shadow-[0_0_12px_rgba(251,191,36,0.16)]'
                : 'border border-transparent text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
            }`}
          >
            <Moon className="h-3.5 w-3.5 text-amber-400" />
            <span>Night Glare</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title={
              uploadedFileName
                ? `Active upload: ${uploadedFileName} (click to choose another)`
                : 'Upload any foggy dashcam video or photo (.mp4, .mov, .jpg, .png)'
            }
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-all cursor-pointer ${
              inputSource === 'upload'
                ? 'bg-sky-500/20 text-sky-200 border border-sky-400/45 shadow-[0_0_12px_rgba(56,189,248,0.18)]'
                : 'border border-transparent text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
            }`}
          >
            <Upload className="h-3.5 w-3.5 text-slate-300" />
            <span className="max-w-[96px] truncate">
              {inputSource === 'upload' && uploadedFileName
                ? uploadedFileName
                : 'Upload'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onSelectSource('webcam')}
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-all cursor-pointer ${
              inputSource === 'webcam'
                ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/45 shadow-[0_0_12px_rgba(16,185,129,0.2)]'
                : 'border border-transparent text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
            }`}
          >
            <Camera className="h-3.5 w-3.5 text-emerald-400" />
            <span>Live Webcam</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="video/*,image/*,.mp4,.webm,.mov,.jpg,.jpeg,.png,.webp"
            onChange={handleFileChange}
            className="hidden"
          />
        </nav>

        {/* Right: IMD Status Pill, Voice/Lang Toggle, Architecture Modal Button */}
        <div className="flex items-center gap-1.5">
          {/* Live IMD Fog Tier Pill */}
          <div
            className={`hidden md:flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] font-semibold tracking-tight transition-colors ${
              telemetry
                ? imdMeta.badgeClass
                : 'border-slate-700/80 bg-slate-900/80 text-slate-400'
            } ${isVeryDense ? 'animate-imd-critical' : ''}`}
            title={`Official IMD Fog Category: ${imdMeta.label} (${imdMeta.rangeLabel})`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                telemetry ? imdMeta.dotClass : 'bg-slate-500'
              } ${isVeryDense ? 'animate-pulse' : ''}`}
            />
            <span>IMD: {telemetry ? imdMeta.shortLabel : 'CALIBRATING'}</span>
            {telemetry && (
              <span className="tabular-nums opacity-90">
                · {Math.round(telemetry.visibility_m)}m
              </span>
            )}
          </div>

          {/* Voice Alert + Language Toggle */}
          <div className="flex items-center rounded-lg border border-slate-800/90 bg-[#0E1525] p-0.5">
            <button
              type="button"
              onClick={onToggleVoice}
              title={`Toggle Voice Alerts (Hotkey: M) — Currently ${voiceEnabled ? 'ON' : 'MUTED'}`}
              className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                voiceEnabled
                  ? isSpeaking
                    ? 'bg-sky-500/25 text-sky-200'
                    : 'text-sky-300 hover:bg-slate-800/80'
                  : 'text-slate-500 hover:bg-slate-800/80 hover:text-slate-300'
              }`}
            >
              {voiceEnabled ? (
                <Volume2
                  className={`h-3.5 w-3.5 ${isSpeaking ? 'animate-pulse text-sky-300' : ''}`}
                />
              ) : (
                <VolumeX className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">
                {voiceEnabled ? 'Voice' : 'Muted'}
              </span>
            </button>
            <button
              type="button"
              onClick={onToggleLanguage}
              title="Switch Copilot & Voice Language (Indian English / Hindi)"
              className="rounded-md border-l border-slate-800 px-1.5 py-1 font-mono text-[10px] font-semibold text-slate-300 hover:bg-slate-800/80 hover:text-sky-300 transition-colors cursor-pointer"
            >
              {language === 'en-IN' ? 'EN-IN' : 'HI-IN'}
            </button>
          </div>

          {/* Architecture Modal Button */}
          <button
            type="button"
            onClick={onOpenArchitecture}
            title="View Edge-to-AWS Hybrid Architecture Diagram"
            className="flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#111827] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-[#FF9900]/55 hover:bg-[#172033] hover:text-white transition-all cursor-pointer"
          >
            <Layers className="h-3.5 w-3.5 text-[#FF9900]" />
            <span className="hidden sm:inline">Architecture</span>
          </button>
        </div>
      </div>
    </header>
  );
}
