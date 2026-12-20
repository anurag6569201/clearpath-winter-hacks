import { useEffect, useRef, useState } from 'react';

export interface UseWakeLockResult {
  isSupported: boolean;
  isActive: boolean;
}

/**
 * Keeps the device screen awake via the Screen Wake Lock API while `active` is true.
 * Automatically re-acquires the lock when the page returns to the foreground
 * (`visibilitychange`) and falls back to a safe no-op when unsupported.
 */
export function useWakeLock(active: boolean): UseWakeLockResult {
  const isSupported =
    typeof navigator !== 'undefined' &&
    'wakeLock' in navigator &&
    typeof navigator.wakeLock?.request === 'function';

  const [isActive, setIsActive] = useState(false);
  const sentinelRef = useRef<WakeLockSentinel | null>(null);

  useEffect(() => {
    if (!active || !isSupported) {
      setIsActive(false);
      return;
    }

    let cancelled = false;

    const handleRelease = () => {
      sentinelRef.current = null;
      if (!cancelled) {
        setIsActive(false);
      }
    };

    const acquireLock = async () => {
      if (cancelled || sentinelRef.current !== null) {
        return;
      }
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }

      try {
        const sentinel = await navigator.wakeLock.request('screen');
        if (cancelled) {
          await sentinel.release().catch(() => {});
          return;
        }
        sentinel.addEventListener('release', handleRelease);
        sentinelRef.current = sentinel;
        setIsActive(true);
      } catch {
        if (!cancelled) {
          setIsActive(false);
        }
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void acquireLock();
      }
    };

    void acquireLock();

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      cancelled = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      const sentinel = sentinelRef.current;
      sentinelRef.current = null;
      if (sentinel) {
        sentinel.removeEventListener('release', handleRelease);
        void sentinel.release().catch(() => {});
      }
      setIsActive(false);
    };
  }, [active, isSupported]);

  return { isSupported, isActive };
}
