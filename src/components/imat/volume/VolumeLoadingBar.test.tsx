import { cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, test } from 'vitest';

import VolumeLoadingBar from './VolumeLoadingBar';
import { applyProgress, emptyAccount } from './loadingModel';
import { getJobTableChromeColors } from '../../jobs/constants';

import type { ProgressAccount } from './loadingModel';
import type { VolumePhase } from './types';

// Vitest globals are off in this project, so testing-library cannot register its own cleanup.
afterEach(cleanup);

const CHROME = getJobTableChromeColors('dark');
const VOLUME = '/entry/data/tomography';

/** The load is several requests, so an account is built the way the loader would build it. */
function accountWith(
  steps: Array<[VolumePhase, string, number, number | null]>,
  from: ProgressAccount = emptyAccount()
): ProgressAccount {
  return steps.reduce((acc, [phase, key, loaded, total]) => applyProgress(acc, { phase, key, loaded, total }), from);
}

const bar = (): HTMLElement => screen.getByRole('progressbar', { name: 'Loading 3D preview' });

describe('VolumeLoadingBar', () => {
  test('measures rather than guesses, before any size is known', () => {
    // Nothing announces a size at the very start. A bar stuck at 0 % reads as a stalled download, so it spins
    // without a number instead of inventing a total.
    render(<VolumeLoadingBar account={emptyAccount()} chrome={CHROME} />);

    expect(bar().getAttribute('aria-valuenow')).toBeNull();
    expect(screen.getByText('measuring…')).toBeDefined();
  });

  test('reports a percentage once it knows what it asked for', () => {
    render(<VolumeLoadingBar account={accountWith([['volume', VOLUME, 13_000_000, 26_000_000]])} chrome={CHROME} />);

    const value = Number(bar().getAttribute('aria-valuenow'));
    expect(value).toBeGreaterThan(0);
    expect(value).toBeLessThan(100);
    expect(screen.getByText(/MB/)).toBeDefined();
  });

  test('names the phase it is on, in the words the viewer uses elsewhere', () => {
    render(<VolumeLoadingBar account={accountWith([['volume', VOLUME, 1, null]])} chrome={CHROME} />);
    // The headline, not the same words in the phase list underneath it.
    expect(screen.getByText('Downloading the full preview', { selector: 'p' })).toBeDefined();
  });

  test('marks which phase in the list is running right now', () => {
    // The headline names the active phase and the list ticks the finished ones; only the dot in the list says
    // which of the six is in progress, and a stale dot next to a moving bar is worse than no dot.
    const running = accountWith([['volume', VOLUME, 5, null]]);
    render(<VolumeLoadingBar account={running} chrome={CHROME} />);

    const row = screen
      .getAllByText('Downloading the full preview')
      .map((node) => node.closest('li')?.textContent ?? '');
    expect(row.some((text) => text.startsWith('\u25cf'))).toBe(true);
  });

  test('explains the two phases that otherwise look like duplicated work', () => {
    // The preview and the full level are the same picture twice on purpose. Without the aside, a user watching
    // a 3 MB download followed by a 26 MB one reasonably assumes it started over.
    render(<VolumeLoadingBar account={emptyAccount()} chrome={CHROME} />);

    expect(screen.getByText('Low resolution, shown first so something appears')).toBeDefined();
    expect(screen.getByText('Higher resolution, replaces the preview when it arrives')).toBeDefined();
  });

  test('says it is almost ready when every announced request has finished', () => {
    const announced = accountWith([
      ['metadata', '/attr', 400, 400],
      ['volume', VOLUME, 26_000_000, 26_000_000],
    ]);

    render(<VolumeLoadingBar account={announced} chrome={CHROME} />);
    expect(screen.getByText('Almost ready')).toBeDefined();
  });

  test('ticks a phase off when its bytes have all arrived', () => {
    // The list is the part of this bar that is not a guess: a tick means those bytes are in, which is what makes
    // it worth showing next to a percentage that is only an estimate over announced sizes.
    const done = accountWith([['histogram', '/entry/histogram/counts', 24, 24]]);
    render(<VolumeLoadingBar account={done} chrome={CHROME} />);

    const items = screen.getAllByText('Reading the intensity histogram');
    const ticked = items.map((node) => node.closest('li')?.textContent ?? '');
    expect(ticked.some((text) => text.startsWith('\u2713'))).toBe(true);
  });
});
