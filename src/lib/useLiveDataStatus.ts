import { useCallback, useEffect, useRef, useState } from 'react';

import { fetchLiveDataStatus, LiveDataProcessorState } from './plottingServiceAPI';

export const DEFAULT_STATUS_POLL_INTERVAL_MS = 3000;
export const DEFAULT_STATUS_STALE_THRESHOLD_MS = 60_000;

export interface UseLiveDataStatusOptions {
  pollIntervalMs?: number;
  staleThresholdMs?: number;
  refreshTrigger?: unknown;
  enabled?: boolean;
}

export interface LiveDataStatusResult {
  status: LiveDataProcessorState | null;
  isStale: boolean;
  isLoading: boolean;
  error: string | null;
}

export const isProcessorStatusStale = (
  status: LiveDataProcessorState | null,
  nowMs: number = Date.now(),
  staleThresholdMs: number = DEFAULT_STATUS_STALE_THRESHOLD_MS
): boolean => {
  if (!status || !status.updated_at) {
    return false;
  }
  // Reductions can legitimately run longer than the heartbeat threshold.
  if (status.state === 'reducing' || status.state === 'shutting_down') {
    return false;
  }
  const updatedMs = Date.parse(status.updated_at);
  if (Number.isNaN(updatedMs)) {
    return false;
  }
  return nowMs - updatedMs > staleThresholdMs;
};

export function useLiveDataStatus(
  instrument: string | null,
  options: UseLiveDataStatusOptions = {}
): LiveDataStatusResult {
  const {
    pollIntervalMs = DEFAULT_STATUS_POLL_INTERVAL_MS,
    staleThresholdMs = DEFAULT_STATUS_STALE_THRESHOLD_MS,
    refreshTrigger,
    enabled = true,
  } = options;

  const [status, setStatus] = useState<LiveDataProcessorState | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const abortControllerRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);

  const pollOnce = useCallback(async (): Promise<void> => {
    if (!instrument || !enabled) {
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const requestId = ++requestIdRef.current;

    try {
      const nextStatus = await fetchLiveDataStatus(instrument, controller.signal);
      if (requestId !== requestIdRef.current || controller.signal.aborted) {
        return;
      }
      setStatus(nextStatus);
      setNowMs(Date.now());
      setError(null);
    } catch (err: unknown) {
      if (requestId !== requestIdRef.current || controller.signal.aborted) {
        return;
      }
      const message = err instanceof Error ? err.message : 'Failed to fetch live-data status';
      setError(message);
    } finally {
      if (requestId === requestIdRef.current && !controller.signal.aborted) {
        setIsLoading(false);
      }
    }
  }, [instrument, enabled]);

  // Reset state when instrument changes or polling is disabled
  useEffect(() => {
    abortControllerRef.current?.abort();
    requestIdRef.current += 1;
    setStatus(null);
    setError(null);
    setIsLoading(Boolean(instrument && enabled));
  }, [instrument, enabled]);

  // Visibility-aware polling loop
  useEffect(() => {
    if (!instrument || !enabled) {
      return;
    }

    let timerId: ReturnType<typeof setInterval> | null = null;

    const startPolling = (): void => {
      if (timerId !== null) {
        return;
      }
      void pollOnce();
      timerId = setInterval(() => {
        if (!document.hidden) {
          void pollOnce();
        }
      }, pollIntervalMs);
    };

    const stopPolling = (): void => {
      if (timerId !== null) {
        clearInterval(timerId);
        timerId = null;
      }
    };

    const handleVisibilityChange = (): void => {
      if (document.hidden) {
        stopPolling();
      } else {
        startPolling();
      }
    };

    if (!document.hidden) {
      startPolling();
    }
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      stopPolling();
      abortControllerRef.current?.abort();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [instrument, enabled, pollIntervalMs, pollOnce]);

  // Immediate refresh when an external trigger (e.g. file change SSE) fires
  useEffect(() => {
    if (refreshTrigger !== undefined && refreshTrigger !== null && instrument && enabled && !document.hidden) {
      void pollOnce();
    }
  }, [refreshTrigger, instrument, enabled, pollOnce]);

  const isStale = isProcessorStatusStale(status, nowMs, staleThresholdMs);

  return { status, isStale, isLoading, error };
}
