import { useRef } from 'react';
import {
  Camera,
  CloudFog,
  Gauge,
  Layers,
  Map,
  Mic,
  MicOff,
  Moon,
  Upload,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  CopilotLanguage,
  FogTelemetry,
  InputSource,
} from '../types/clearpath';

interface TopBarProps {
  inputSource: InputSource;
  uploadedFileName: string | null;
  onSelectSource: (source: InputSource) => void;
  onUploadFile: (file: File) => void;
  telemetry?: FogTelemetry | null;
  voiceEnabled: boolean;
  isSpeaking: boolean;
  language: CopilotLanguage;
  onToggleVoice: () => void;
  onToggleLanguage: () => void;
  onOpenArchitecture: () => void;
  onOpenDriveMode: () => void;
  onOpenFogMap: () => void;
  beaconCount?: number;
  isRecording: boolean;
  recordingElapsedMs: number;
  onToggleRecord: () => void;
  isVoiceCmdSupported: boolean;
  isVoiceCmdListening: boolean;
  onToggleVoiceCommand: () => void;
}

function formatRecordingTimer(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function TopBar({
  inputSource,
  uploadedFileName,
  onSelectSource,
  onUploadFile,
  voiceEnabled,
  isSpeaking,
  language,
  onToggleVoice,
  onToggleLanguage,
  onOpenArchitecture,
  onOpenDriveMode,
  onOpenFogMap,
  beaconCount = 0,
  isRecording,
  recordingElapsedMs,
  onToggleRecord,
  isVoiceCmdSupported,
  isVoiceCmdListening,
  onToggleVoiceCommand,
}: TopBarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadFile(file);
    }
    // Allow re-selecting the exact same file cleanly
    e.target.value = '';
  };

  const tabClass = (active: boolean) =>
    `flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1 text-[12.5px] font-medium transition-colors cursor-pointer ${
      active
        ? 'bg-[#252A34] text-[#F3F4F6]'
        : 'text-[#848C9B] hover:text-[#D1D5DB]'
    }`;

  return (
    <header className="shrink-0 border-b border-white/[0.07] bg-[#0F1115]/95 backdrop-blur-md px-4 py-2 lg:h-14 lg:px-6 lg:py-0">
      <div className="flex h-full flex-wrap items-center justify-between gap-3">
        {/* Left: Refined Brand Mark + Title */}
        <div className="flex items-center gap-2.5 min-w-0">
          <svg
            viewBox="0 0 24 24"
            className="h-6 w-6 shrink-0"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M4.5 20L10 5.5H14L19.5 20"
              stroke="#F3F4F6"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M12 8.5V11.5M12 14.5V18.5"
              stroke="#F3F4F6"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
            <path
              d="M3.5 10.5H7.5M16.5 10.5H20.5M2.5 14.5H6M18 14.5H21.5"
              stroke="#E59A3C"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeOpacity="0.75"
            />
          </svg>

          <div className="flex items-baseline gap-1 select-none">
            <span className="text-[15px] font-semibold tracking-[-0.02em] text-[#F3F4F6]">
              ClearPath
            </span>
            <span className="text-[15px] font-normal tracking-[-0.01em] text-[#848C9B]">
              AI
            </span>
          </div>
        </div>

        {/* Center: Quiet Segmented Source Switcher */}
        <nav
          aria-label="Video Input Sources"
          className="flex items-center gap-0.5 rounded-lg border border-white/[0.07] bg-[#16191F] p-1"
        >
          <button
            type="button"
            onClick={() => onSelectSource('demo_day')}
            className={tabClass(inputSource === 'demo_day')}
          >
            <CloudFog
              className={`h-3.5 w-3.5 shrink-0 ${
                inputSource === 'demo_day' ? 'opacity-100' : 'opacity-75'
              }`}
            />
            <span>Mountain Fog</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectSource('demo_night')}
            className={tabClass(inputSource === 'demo_night')}
          >
            <Moon
              className={`h-3.5 w-3.5 shrink-0 ${
                inputSource === 'demo_night' ? 'opacity-100' : 'opacity-75'
              }`}
            />
            <span>Night Fog</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title={
              uploadedFileName
                ? `Active upload: ${uploadedFileName} (click to choose another)`
                : 'Upload any foggy dashcam video or photo (.mp4, .mov, .jpg, .png)'
            }
            className={tabClass(inputSource === 'upload')}
          >
            <Upload
              className={`h-3.5 w-3.5 shrink-0 ${
                inputSource === 'upload' ? 'opacity-100' : 'opacity-75'
              }`}
            />
            <span className="max-w-[96px] truncate">
              {inputSource === 'upload' && uploadedFileName
                ? uploadedFileName
                : 'Upload'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onSelectSource('webcam')}
            className={tabClass(inputSource === 'webcam')}
          >
            <Camera
              className={`h-3.5 w-3.5 shrink-0 ${
                inputSource === 'webcam' ? 'opacity-100' : 'opacity-75'
              }`}
            />
            <span>Webcam</span>
            {inputSource === 'webcam' && (
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#4DB380]" />
            )}
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="video/*,image/*,.mp4,.webm,.mov,.jpg,.jpeg,.png,.webp"
            onChange={handleFileChange}
            className="hidden"
          />
        </nav>

        {/* Right: Compact Dark Cockpit Actions */}
        <div className="flex items-center gap-1.5">
          {/* Drive Mode HUD */}
          <button
            type="button"
            onClick={onOpenDriveMode}
            title="Open Full-Screen Drive Mode HUD (D)"
            className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/[0.08] bg-[#16191F] px-2.5 py-1.5 text-[12px] font-medium text-[#D1D5DB] hover:border-[#4DB380]/40 hover:bg-[#1C2028] hover:text-[#F3F4F6] transition-colors cursor-pointer"
          >
            <Gauge className="h-3.5 w-3.5 shrink-0 text-[#4DB380]" />
            <span className="hidden md:inline">Drive</span>
          </button>

          {/* Highway Fog Map */}
          <button
            type="button"
            onClick={onOpenFogMap}
            title="Open Highway Fog Beacon Map"
            className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/[0.08] bg-[#16191F] px-2.5 py-1.5 text-[12px] font-medium text-[#D1D5DB] hover:border-[#E59A3C]/40 hover:bg-[#1C2028] hover:text-[#F3F4F6] transition-colors cursor-pointer"
          >
            <Map className="h-3.5 w-3.5 shrink-0 text-[#E59A3C]" />
            <span className="hidden md:inline">Map</span>
            {beaconCount > 0 && (
              <span className="rounded-full bg-[#E59A3C]/15 px-1.5 py-0.2 text-[10.5px] font-semibold tabular-nums text-[#E59A3C]">
                {beaconCount}
              </span>
            )}
          </button>

          {/* Defogged Video Export / Rec */}
          <button
            type="button"
            onClick={onToggleRecord}
            title={
              isRecording
                ? 'Stop recording and download defogged video clip'
                : 'Record & export defogged dashcam video clip'
            }
            className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
              isRecording
                ? 'border-[#E05A4F]/50 bg-[#E05A4F]/15 text-[#F3B6B6] hover:bg-[#E05A4F]/25'
                : 'border-white/[0.08] bg-[#16191F] text-[#D1D5DB] hover:bg-[#1C2028] hover:text-[#F3F4F6]'
            }`}
          >
            {isRecording ? (
              <>
                <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#E05A4F]" />
                <span className="tabular-nums font-semibold">
                  {formatRecordingTimer(recordingElapsedMs)}
                </span>
              </>
            ) : (
              <>
                <Video className="h-3.5 w-3.5 shrink-0 text-[#B4BAC6]" />
                <span className="hidden lg:inline">Rec</span>
              </>
            )}
          </button>

          {/* Hands-Free Voice Commands Mic */}
          <button
            type="button"
            onClick={onToggleVoiceCommand}
            disabled={!isVoiceCmdSupported}
            title={
              !isVoiceCmdSupported
                ? 'Voice commands require Web Speech Recognition (Chrome/Edge/Safari)'
                : isVoiceCmdListening
                  ? 'Listening for voice commands ("Analyze", "Report fog", "Drive mode", "Record", "Map") — click to stop'
                  : 'Enable hands-free voice commands ("Analyze", "Report fog", "Drive mode", "Record", "Map")'
            }
            className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
              !isVoiceCmdSupported
                ? 'cursor-not-allowed border-white/[0.05] bg-[#16191F]/60 text-[#5E6675]'
                : isVoiceCmdListening
                  ? 'cursor-pointer border-[#4DB380]/50 bg-[#4DB380]/15 text-[#4DB380]'
                  : 'cursor-pointer border-white/[0.08] bg-[#16191F] text-[#D1D5DB] hover:bg-[#1C2028] hover:text-[#F3F4F6]'
            }`}
          >
            {isVoiceCmdListening ? (
              <Mic className="h-3.5 w-3.5 shrink-0 animate-pulse text-[#4DB380]" />
            ) : (
              <MicOff className="h-3.5 w-3.5 shrink-0 opacity-75" />
            )}
            <span className="hidden xl:inline">
              {isVoiceCmdListening ? 'Listening' : 'Voice Cmd'}
            </span>
          </button>

          {/* Voice Alert + Language Toggle */}
          <div className="flex items-center rounded-lg border border-white/[0.07] bg-[#16191F] p-0.5">
            <button
              type="button"
              onClick={onToggleVoice}
              title={`Toggle voice alerts (M) — currently ${voiceEnabled ? 'On' : 'Muted'}`}
              className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] font-medium transition-colors cursor-pointer ${
                voiceEnabled
                  ? 'text-[#D1D5DB] hover:bg-white/[0.05] hover:text-[#F3F4F6]'
                  : 'text-[#5E6675] hover:bg-white/[0.04] hover:text-[#848C9B]'
              }`}
            >
              {voiceEnabled ? (
                <Volume2
                  className={`h-3.5 w-3.5 shrink-0 ${
                    isSpeaking ? 'animate-pulse text-[#68A3D9]' : ''
                  }`}
                />
              ) : (
                <VolumeX className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="hidden xl:inline">
                {voiceEnabled ? 'Voice' : 'Muted'}
              </span>
            </button>
            <button
              type="button"
              onClick={onToggleLanguage}
              title="Switch voice language (Indian English / Hindi)"
              className="border-l border-white/[0.07] px-2 py-1 text-[11.5px] font-medium text-[#848C9B] hover:text-[#F3F4F6] transition-colors cursor-pointer"
            >
              {language === 'en-IN' ? 'EN' : 'HI'}
            </button>
          </div>

          {/* How AWS Works Modal Trigger */}
          <button
            type="button"
            onClick={onOpenArchitecture}
            title="See how local WebGL2 vision pairs with AWS Strands and AWS Cloud"
            className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/[0.08] bg-[#16191F] px-2.5 py-1.5 text-[12px] font-medium text-[#D1D5DB] hover:bg-[#1C2028] hover:text-[#F3F4F6] transition-colors cursor-pointer"
          >
            <Layers className="h-3.5 w-3.5 shrink-0 text-[#E59A3C]" />
            <span className="hidden 2xl:inline">How AWS Works</span>
          </button>
        </div>
      </div>
    </header>
  );
}
