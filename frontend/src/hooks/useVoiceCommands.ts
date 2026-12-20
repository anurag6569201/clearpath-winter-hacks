/**
 * ClearPath AI — Hands-Free Driver Voice Commands Hook
 *
 * Uses the browser Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`)
 * with graceful fallback on unsupported browsers. Listens continuously when enabled
 * for practical English and Hindi-transliterated driver commands.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

export type VoiceCommand =
  | 'analyze'
  | 'report_fog'
  | 'drive_mode'
  | 'toggle_record'
  | 'open_map';

export interface UseVoiceCommandsOptions {
  /** Called whenever a recognized voice command is triggered */
  onCommand?: (command: VoiceCommand, transcript: string) => void;
  /** BCP-47 speech recognition locale (defaults to 'en-IN') */
  lang?: string;
  /** Cooldown in ms before the same command can fire again (default: 1500ms) */
  cooldownMs?: number;
  /** Automatically begin listening on mount if supported (default: false) */
  autoStart?: boolean;
}

export interface UseVoiceCommandsReturn {
  isSupported: boolean;
  isListening: boolean;
  lastTranscript: string;
  lastCommand: VoiceCommand | null;
  start: () => void;
  stop: () => void;
  toggle: () => void;
}

// Minimal local Web Speech API typings (avoids relying on non-standard lib.dom extensions)
interface SpeechRecognitionAlternativeLike {
  readonly transcript: string;
  readonly confidence: number;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  readonly length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike extends Event {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike extends Event {
  readonly error: string;
  readonly message?: string;
}

interface SpeechRecognitionLike extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: ((ev: Event) => void) | null;
  onend: ((ev: Event) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

interface WindowWithSpeechRecognition extends Window {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
}

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as WindowWithSpeechRecognition;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const FATAL_SPEECH_ERRORS = new Set([
  'not-allowed',
  'service-not-allowed',
  'audio-capture',
  'language-not-supported',
]);

/**
 * Pure intent matcher for English & Hindi-transliterated driver phrases.
 * Order is chosen carefully so "beacons" maps to 'open_map' before "beacon" maps to 'report_fog'.
 */
export function matchVoiceCommand(rawTranscript: string): VoiceCommand | null {
  const text = rawTranscript
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text) return null;

  // Open Fog Map: "fog map", "show map", "beacons"
  if (
    text.includes('fog map') ||
    text.includes('show map') ||
    /\bbeacons\b/.test(text)
  ) {
    return 'open_map';
  }

  // Broadcast fog beacon: "report fog", "mark fog", "beacon", "kohra"
  if (
    text.includes('report fog') ||
    text.includes('mark fog') ||
    /\bbeacon\b/.test(text) ||
    text.includes('kohra') ||
    text.includes('कोहरा')
  ) {
    return 'report_fog';
  }

  // Analyze road: "analyze", "safe ahead", "check road", "kaisa hai"
  if (
    text.includes('analyze') ||
    text.includes('analyse') ||
    text.includes('safe ahead') ||
    text.includes('check road') ||
    text.includes('kaisa hai') ||
    text.includes('कैसा है')
  ) {
    return 'analyze';
  }

  // Toggle Drive Mode: "drive mode", "hud"
  if (text.includes('drive mode') || /\bhud\b/.test(text)) {
    return 'drive_mode';
  }

  // Toggle Recording/Export: "record", "export", "save video"
  if (
    /\brecord\b/.test(text) ||
    /\bexport\b/.test(text) ||
    text.includes('save video')
  ) {
    return 'toggle_record';
  }

  return null;
}

export function useVoiceCommands(
  options: UseVoiceCommandsOptions = {},
): UseVoiceCommandsReturn {
  const {
    onCommand,
    lang = 'en-IN',
    cooldownMs = 1500,
    autoStart = false,
  } = options;

  const [isSupported] = useState<boolean>(() => getSpeechRecognitionCtor() !== null);
  const [isListening, setIsListening] = useState<boolean>(false);
  const [lastTranscript, setLastTranscript] = useState<string>('');
  const [lastCommand, setLastCommand] = useState<VoiceCommand | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const shouldListenRef = useRef<boolean>(false);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCommandRef = useRef<UseVoiceCommandsOptions['onCommand']>(onCommand);
  const lastFiredRef = useRef<{ command: VoiceCommand | null; atMs: number }>({
    command: null,
    atMs: 0,
  });

  useEffect(() => {
    onCommandRef.current = onCommand;
  }, [onCommand]);

  const clearRestartTimer = useCallback(() => {
    if (restartTimerRef.current !== null) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const ensureRecognition = useCallback((): SpeechRecognitionLike | null => {
    if (recognitionRef.current) {
      recognitionRef.current.lang = lang;
      return recognitionRef.current;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return null;

    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.lang = lang;

    rec.onstart = () => {
      setIsListening(true);
    };

    rec.onresult = (event: SpeechRecognitionEventLike) => {
      let latestTranscript = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        if (res && res.length > 0) {
          latestTranscript = res[0].transcript.trim();
        }
      }
      if (!latestTranscript) return;

      setLastTranscript(latestTranscript);
      const matched = matchVoiceCommand(latestTranscript);
      if (!matched) return;

      const now = Date.now();
      const prev = lastFiredRef.current;
      if (prev.command === matched && now - prev.atMs < cooldownMs) {
        return;
      }

      lastFiredRef.current = { command: matched, atMs: now };
      setLastCommand(matched);
      onCommandRef.current?.(matched, latestTranscript);
    };

    rec.onerror = (event: SpeechRecognitionErrorEventLike) => {
      if (FATAL_SPEECH_ERRORS.has(event.error)) {
        shouldListenRef.current = false;
        clearRestartTimer();
        setIsListening(false);
      }
    };

    rec.onend = () => {
      setIsListening(false);
      // Keep continuous hands-free listening alive across browser silence timeouts
      if (shouldListenRef.current) {
        clearRestartTimer();
        restartTimerRef.current = setTimeout(() => {
          if (!shouldListenRef.current || !recognitionRef.current) return;
          try {
            recognitionRef.current.start();
          } catch {
            // Already started or temporarily busy; next onend will reconcile
          }
        }, 250);
      }
    };

    recognitionRef.current = rec;
    return rec;
  }, [clearRestartTimer, cooldownMs, lang]);

  const start = useCallback(() => {
    if (!isSupported) return;
    const rec = ensureRecognition();
    if (!rec) return;

    shouldListenRef.current = true;
    clearRestartTimer();
    try {
      rec.start();
    } catch {
      // SpeechRecognition throws InvalidStateError if already running
      setIsListening(true);
    }
  }, [clearRestartTimer, ensureRecognition, isSupported]);

  const stop = useCallback(() => {
    shouldListenRef.current = false;
    clearRestartTimer();
    const rec = recognitionRef.current;
    if (rec) {
      try {
        rec.stop();
      } catch {
        // Ignore stop errors if already stopped
      }
    }
    setIsListening(false);
  }, [clearRestartTimer]);

  const toggle = useCallback(() => {
    if (shouldListenRef.current || isListening) {
      stop();
    } else {
      start();
    }
  }, [isListening, start, stop]);

  // Optional auto-start on mount
  useEffect(() => {
    if (autoStart && isSupported) {
      start();
    }
  }, [autoStart, isSupported, start]);

  // Clean shutdown on unmount
  useEffect(() => {
    return () => {
      shouldListenRef.current = false;
      clearRestartTimer();
      const rec = recognitionRef.current;
      if (rec) {
        rec.onstart = null;
        rec.onend = null;
        rec.onerror = null;
        rec.onresult = null;
        try {
          rec.abort();
        } catch {
          // Ignore abort errors on teardown
        }
        recognitionRef.current = null;
      }
    };
  }, [clearRestartTimer]);

  return {
    isSupported,
    isListening,
    lastTranscript,
    lastCommand,
    start,
    stop,
    toggle,
  };
}
