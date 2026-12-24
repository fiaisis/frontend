import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { fetchLiveDataStatus, LiveDataProcessorState } from './plottingServiceAPI';
import { isProcessorStatusStale, useLiveDataStatus } from './useLiveDataStatus';

vi.mock('./plottingServiceAPI', () => ({
  fetchLiveDataStatus: vi.fn(),
}));

const makeStatus = (overrides: Partial<LiveDataProcessorState> = {}): LiveDataProcessorState => ({
  state: 'real_time',
  instrument: 'MERLIN',
  run_name: 'MERLIN00075560',
  run_title: 'Vanadium standard 25meV',
  run_start_timestamp: '2026-11-26 09:54:39',
  run_start_time_ms: 1795686879000,
  updated_at: new Date().toISOString(),
  lag_seconds: 0.3,
  event_count: 125000,
  last_reduction_at: new Date().toISOString(),
  detail: null,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test('does not poll when instrument is null', () => {
  const { result } = renderHook(() => useLiveDataStatus(null));

  expect(result.current.status).toBeNull();
  expect(fetchLiveDataStatus).not.toHaveBeenCalled();
});

test('polls immediately and on the configured interval', async () => {
  const first = makeStatus({ state: 'catching_up', lag_seconds: 42 });
  const second = makeStatus({ state: 'real_time', lag_seconds: 0.4 });
  vi.mocked(fetchLiveDataStatus).mockResolvedValueOnce(first).mockResolvedValueOnce(second);

  const { result } = renderHook(() => useLiveDataStatus('MERLIN', { pollIntervalMs: 3000 }));

  await act(async () => {
    await Promise.resolve();
  });
  expect(result.current.status).toEqual(first);
  expect(fetchLiveDataStatus).toHaveBeenCalledTimes(1);

  await act(async () => {
    vi.advanceTimersByTime(3000);
    await Promise.resolve();
  });
  expect(result.current.status).toEqual(second);
  expect(fetchLiveDataStatus).toHaveBeenCalledTimes(2);
});

test('pauses polling when document is hidden and resumes on visibilitychange', async () => {
  vi.mocked(fetchLiveDataStatus).mockResolvedValue(makeStatus());

  renderHook(() => useLiveDataStatus('MERLIN', { pollIntervalMs: 3000 }));

  await act(async () => {
    await Promise.resolve();
  });
  expect(fetchLiveDataStatus).toHaveBeenCalledTimes(1);

  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(9000);
  });
  expect(fetchLiveDataStatus).toHaveBeenCalledTimes(1);

  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();
  });
  expect(fetchLiveDataStatus).toHaveBeenCalledTimes(2);
});

test('triggers immediate refresh when refreshTrigger changes', async () => {
  vi.mocked(fetchLiveDataStatus).mockResolvedValue(makeStatus());

  const { rerender } = renderHook(
    ({ trigger }) => useLiveDataStatus('MERLIN', { pollIntervalMs: 30_000, refreshTrigger: trigger }),
    { initialProps: { trigger: null as object | null } }
  );

  await act(async () => {
    await Promise.resolve();
  });
  expect(fetchLiveDataStatus).toHaveBeenCalledTimes(1);

  await act(async () => {
    rerender({ trigger: { file: 'live.nxs', change_type: 'modified' } });
    await Promise.resolve();
  });
  expect(fetchLiveDataStatus).toHaveBeenCalledTimes(2);
});

test('detects stale heartbeat except while reducing or shutting down', () => {
  const now = Date.parse('2026-11-26T10:15:00Z');
  const old = '2026-11-26T10:13:00Z';
  const fresh = '2026-11-26T10:14:40Z';

  expect(isProcessorStatusStale(makeStatus({ state: 'real_time', updated_at: old }), now, 60_000)).toBe(true);
  expect(isProcessorStatusStale(makeStatus({ state: 'real_time', updated_at: fresh }), now, 60_000)).toBe(false);
  expect(isProcessorStatusStale(makeStatus({ state: 'reducing', updated_at: old }), now, 60_000)).toBe(false);
  expect(isProcessorStatusStale(makeStatus({ state: 'shutting_down', updated_at: old }), now, 60_000)).toBe(false);
});
