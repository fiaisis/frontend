import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { useVolumeAsset } from './useVolumeAsset';
import { h5Api } from '../../../lib/api';

import type { Job } from '../../../lib/types';

vi.mock('../../../lib/api', () => ({
  h5Api: { get: vi.fn(), head: vi.fn() },
}));

const get = vi.mocked(h5Api.get);
const head = vi.mocked(h5Api.head);
const ASSET = 'IMAT/RBNumber/RB2620013/autoreduced/run-40959/IMAT00040959_3d.nxs';

/** axios hands the mock the request config; the loader only uses `params`. */
type MockConfig = { params?: Record<string, string> };
const paramsOf = (config: unknown): Record<string, string> => (config as MockConfig | undefined)?.params ?? {};

/** An axios-shaped failure: the loader reads `error.response.status`. */
function httpError(status: number): Error {
  return Object.assign(new Error(`Request failed with status ${status}`), { response: { status } });
}

function makeJob(id: number, filename: string): Job {
  // The viewer holds the API's job *detail*, which is where the run number and instrument come from.
  return {
    id,
    start: '2026-07-01T00:00:00',
    end: '2026-07-01T00:10:00',
    state: 'SUCCESSFUL',
    status_message: '',
    runner_image: '',
    type: 'IMAT (fast) - reconstruction',
    inputs: { recon: 'true' },
    outputs: '',
    stacktrace: '',
    script: { value: '' },
    run: {
      experiment_number: 2620013,
      filename,
      run_start: '2026-07-01T00:00:00',
      run_end: '2026-07-01T00:10:00',
      title: 'phantom',
      users: 's04',
      good_frames: 2048,
      raw_frames: 2048,
      instrument_name: 'IMAT',
    },
  };
}

const ATTRS: Record<string, Record<string, unknown>> = {
  '/entry/data/tomography': {
    source_shape: [8, 8, 8],
    downsample: [1, 1, 1],
    scale_offset: 0,
    scale_factor: 1,
    window_low: 1,
    window_high: 2,
    invert_density: 0,
    background: 1,
    background_fraction: 0.5,
    min: 0,
    max: 3,
    p01: 0,
    p50: 1,
    p99: 2,
  },
  '/entry/data/tomography_preview': { downsample: [2, 2, 2], scale_offset: 0, scale_factor: 1 },
  '/entry/provenance': { reconstructed: 1, run_number: 40959 },
};

function empty(kind: 'u16' | 'f32' | 'u32', length: number): ArrayBuffer {
  const view =
    kind === 'u16' ? new Uint16Array(length) : kind === 'f32' ? new Float32Array(length) : new Uint32Array(length);
  return view.buffer as ArrayBuffer;
}

/** Answers every endpoint the loader touches, with the shape of a four-second-old preview. */
function serveAsset(): void {
  serveSizes();
  get.mockImplementation(async (url: string, config?: unknown) => {
    const params = paramsOf(config);
    if (url.startsWith('/find_file')) return { status: 200, data: ASSET };
    if (url === '/attr') return { status: 200, data: ATTRS[params.path] ?? {} };
    if (url === '/meta') {
      return {
        status: 200,
        data: {
          children: [
            { name: 'tomography', shape: [2, 2, 2] },
            { name: 'tomography_preview', shape: [2, 2, 2] },
          ],
        },
      };
    }
    if (url === '/data') {
      return { status: 200, data: params.path.includes('counts') ? empty('u32', 4) : empty('f32', 5) };
    }
    if (url === '/imat/volume') {
      return { status: 200, data: empty('u16', 8), headers: { 'x-volume-dtype': 'uint16', 'x-volume-bytes': '16' } };
    }
    throw new Error(`unexpected request: ${url}`);
  });
}

const requestedUrls = (): string[] => get.mock.calls.map(([url]) => url);
const volumeRequests = (): unknown[][] => get.mock.calls.filter(([url]) => url === '/imat/volume');

function serveSizes(): void {
  head.mockResolvedValue({ status: 200, headers: { 'content-length': '16' } });
}

beforeEach(() => {
  get.mockReset();
  head.mockReset();
});

describe('useVolumeAsset', () => {
  test('looking up availability does not fetch a single voxel', async () => {
    serveAsset();

    const { result } = renderHook(() => useVolumeAsset({ job: makeJob(97146, 'IMAT00040959'), active: false }));

    await waitFor(() => expect(result.current.availability).toBe('available'));
    expect(result.current.assetPath).toBe(ASSET);
    expect(result.current.status).toBe('idle');
    expect(volumeRequests()).toHaveLength(0);
  });

  test('fetches the preview only while the 3D view is active', async () => {
    serveAsset();

    const { result, rerender } = renderHook(
      ({ active }: { active: boolean }) => useVolumeAsset({ job: makeJob(97146, 'IMAT00040959'), active }),
      {
        initialProps: { active: false },
      }
    );

    rerender({ active: true });

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.asset).not.toBeNull();
    expect(result.current.asset?.meta.runNumber).toBe(40959);
    expect(requestedUrls()).toContain('/imat/volume');
  });

  test('leaving the view cancels what is still in flight', async () => {
    // A preview can be mid-download when the user flips back to 2D or selects another run. The payloads are
    // megabytes, a response landing after unmount is a state update on a hook that stopped listening, and the
    // loader checks this signal between stages so a cancelled load does not go on fetching the next level.
    const signals: AbortSignal[] = [];
    serveAsset();
    const serve = get.getMockImplementation() as (...args: unknown[]) => unknown;
    get.mockImplementation(async (url: string, config?: unknown) => {
      const signal = (config as { signal?: AbortSignal } | undefined)?.signal;
      if (signal) signals.push(signal);
      return serve(url, config);
    });

    const { result, unmount } = renderHook(() => useVolumeAsset({ job: makeJob(97146, 'IMAT00040959'), active: true }));

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(signals.length).toBeGreaterThan(0);
    expect(signals.every((signal) => !signal.aborted)).toBe(true);

    unmount();
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });

  test('a run with no preview explains why, and never asks for voxels', async () => {
    get.mockImplementation(async (url: string) => {
      if (url.startsWith('/find_file')) return { status: 400, data: '' };
      throw new Error(`unexpected request: ${url}`);
    });

    const { result } = renderHook(() => useVolumeAsset({ job: makeJob(97146, 'IMAT00040959'), active: true }));

    await waitFor(() => expect(result.current.availability).toBe('missing'));
    expect(result.current.availabilityHint).toMatch(/no 3D preview/i);
    expect(result.current.status).toBe('idle');
    expect(volumeRequests()).toHaveLength(0);
  });

  test('a forbidden experiment says that, rather than saying the preview is missing', async () => {
    get.mockRejectedValue(httpError(403));

    const { result } = renderHook(() => useVolumeAsset({ job: makeJob(97146, 'IMAT00040959'), active: true }));

    await waitFor(() => expect(result.current.availability).toBe('forbidden'));
    expect(result.current.availabilityHint).toMatch(/do not have access/i);
  });

  test('a load failure is reported with a retry, and retry asks again', async () => {
    let failVolume = true;
    serveSizes();
    get.mockImplementation(async (url: string, config?: unknown) => {
      const params = paramsOf(config);
      if (url.startsWith('/find_file')) return { status: 200, data: ASSET };
      if (url === '/imat/volume' && failVolume) throw httpError(500);
      if (url === '/attr') return { status: 200, data: ATTRS[params.path] ?? {} };
      if (url === '/meta') {
        return {
          status: 200,
          data: {
            children: [
              { name: 'tomography', shape: [2, 2, 2] },
              { name: 'tomography_preview', shape: [2, 2, 2] },
            ],
          },
        };
      }
      if (url === '/data')
        return { status: 200, data: params.path.includes('counts') ? empty('u32', 4) : empty('f32', 5) };
      if (url === '/imat/volume') {
        return { status: 200, data: empty('u16', 8), headers: { 'x-volume-dtype': 'uint16' } };
      }
      throw new Error(`unexpected request: ${url}`);
    });

    const { result } = renderHook(() => useVolumeAsset({ job: makeJob(97146, 'IMAT00040959'), active: true }));

    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.message).toMatch(/failed/i);

    failVolume = false;
    result.current.retry();

    await waitFor(() => expect(result.current.status).toBe('ready'));
  });

  test('switching run drops the previous preview instead of showing it under the new one', async () => {
    serveAsset();

    const { result, rerender } = renderHook(({ job }: { job: Job }) => useVolumeAsset({ job, active: true }), {
      initialProps: { job: makeJob(97146, 'IMAT00040959') },
    });

    await waitFor(() => expect(result.current.status).toBe('ready'));

    rerender({ job: makeJob(97241, 'IMAT00040960') });

    expect(result.current.status).toBe('idle');
    expect(result.current.asset).toBeNull();
    await waitFor(() => expect(result.current.availability).toBe('available'));
  });

  test('a job with no run number asks for nothing', async () => {
    const { result } = renderHook(() => useVolumeAsset({ job: makeJob(1, 'IMAT-nothing-here'), active: true }));

    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(result.current.availability).toBe('unknown');
    expect(requestedUrls()).toHaveLength(0);
  });
});
