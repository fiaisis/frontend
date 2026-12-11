import { describe, expect, test } from 'vitest';

import { applyProgress, applyUpload, emptyAccount, formatBytes, formatFraction, overallProgress } from './loadingModel';

import type { VolumeProgress } from './types';

const event = (key: string, phase: VolumeProgress['phase'], loaded: number, total: number | null): VolumeProgress => ({
  key,
  phase,
  loaded,
  total,
});

describe('applyProgress', () => {
  test('banks the bytes of a finished request and starts the next one clean', () => {
    let account = emptyAccount();

    account = applyProgress(account, event('preview', 'preview', 400, 1000));
    expect(account.requests.preview.inflight).toBe(400);
    expect(account.requests.preview.total).toBe(1000);

    account = applyProgress(account, event('preview', 'preview', 1000, 1000));
    expect(account.requests.preview.completed).toBe(1000);
    expect(account.requests.preview.inflight).toBe(0);
    expect(account.requests.preview.total).toBeNull();
  });

  test('keeps bytes with no Content-Length out of the fraction but in the readout', () => {
    let account = emptyAccount();
    account = applyProgress(account, event('metadata', 'metadata', 1200, null));

    const overall = overallProgress(account);
    expect(overall.indeterminate).toBe(true);
    expect(overall.fraction).toBe(0);
    expect(overall.loadedBytes).toBe(1200);
    expect(overall.totalBytes).toBeNull();
  });

  test('counts the several datasets of one phase separately', () => {
    // Keys are requests, not phases. Today each phase happens to be one dataset, but a third resolution level
    // would arrive in the `volume` phase beside the second, and a phase-keyed model would quietly overwrite
    // the first level's total with the second's and shorten the bar.
    let account = emptyAccount();
    account = applyProgress(account, event('/entry/data/tomography', 'volume', 0, 1000));
    account = applyProgress(account, event('/entry/data/tomography_lod2', 'volume', 0, 1000));
    account = applyProgress(account, event('/entry/data/tomography_lod3', 'volume', 0, 1000));
    expect(overallProgress(account).totalBytes).toBe(3000);

    account = applyProgress(account, event('/entry/data/tomography', 'volume', 500, 1000));
    expect(overallProgress(account).fraction).toBeCloseTo(500 / 3000, 5);
  });

  test('an announcement of a size is not progress', () => {
    let account = emptyAccount();
    account = applyProgress(account, event('volume', 'volume', 0, 26_000_000));

    const overall = overallProgress(account);
    expect(overall.totalBytes).toBe(26_000_000);
    expect(overall.fraction).toBe(0);
    expect(overall.activePhase).toBe('volume');
  });

  test('a larger size known later cannot push the bar backwards', () => {
    let account = emptyAccount();
    account = applyProgress(account, event('preview', 'preview', 1000, 1000));
    const before = overallProgress(account).fraction;
    expect(before).toBe(1); // the only announced bytes are finished

    account = applyProgress(account, event('volume', 'volume', 0, 9000));

    // The honest reading is "we now expect more"; the dishonest one is a bar that retreats.
    expect(overallProgress(account).totalBytes).toBe(10000);
    expect(overallProgress(account).fraction).toBeGreaterThanOrEqual(before);
  });

  test('the upload phase counts like any other once the renderer reports it', () => {
    let account = emptyAccount();
    account = applyUpload(account, 0, 20_000_000);
    expect(overallProgress(account).totalBytes).toBe(20_000_000);

    account = applyUpload(account, 20_000_000, 20_000_000);
    expect(overallProgress(account).fraction).toBe(1);
    expect(overallProgress(account).donePhases).toContain('upload');
  });
});

describe('overallProgress', () => {
  test('weights phases by their real sizes', () => {
    // A realistic mix, measured on run 40959: a 3.3 MB preview, a 26.5 MB volume, plus small JSON calls.
    let account = emptyAccount();
    account = applyProgress(account, event('metadata', 'metadata', 2000, null));
    // Sizes are announced up front by HEAD, which is what makes a single overall bar meaningful.
    account = applyProgress(account, event('preview', 'preview', 0, 3_330_000));
    account = applyProgress(account, event('volume', 'volume', 0, 26_540_000));
    account = applyProgress(account, event('preview', 'preview', 3_330_000, 3_330_000));
    account = applyProgress(account, event('volume', 'volume', 13_270_000, 26_540_000));

    const overall = overallProgress(account);
    expect(overall.totalBytes).toBe(29_870_000);
    // The preview alone is only a tenth of the load, which is why showing it first is worth doing.
    expect(overall.fraction).toBeCloseTo((3_330_000 + 13_270_000) / 29_870_000, 5);
  });

  test('never exceeds one', () => {
    let account = emptyAccount();
    account = applyProgress(account, event('preview', 'preview', 5000, 1000));
    expect(overallProgress(account).fraction).toBe(1);
  });

  test('reports which phase is in flight and which are done', () => {
    let account = emptyAccount();
    account = applyProgress(account, event('metadata', 'metadata', 1, null));
    account = applyProgress(account, { ...event('metadata', 'metadata', 1, null), done: true });
    account = applyProgress(account, event('preview', 'preview', 0, 100));
    account = applyProgress(account, event('preview', 'preview', 100, 100));
    account = applyProgress(account, event('volume', 'volume', 1, 1000));

    const overall = overallProgress(account);
    expect(overall.activePhase).toBe('volume');
    expect(overall.donePhases).toContain('preview');
    expect(overall.donePhases).not.toContain('volume');
  });
});

describe('formatBytes', () => {
  test('reads like a download, not like a byte count', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(999)).toBe('999 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(26_540_000)).toBe('25.3 MB');
    expect(formatBytes(3_330_000)).toBe('3.2 MB');
  });

  test('handles a total that is not known yet', () => {
    expect(formatFraction(1024, null)).toBe('1.0 KB');
    expect(formatFraction(1024, 4096)).toBe('1.0 KB of 4.0 KB');
  });
});
