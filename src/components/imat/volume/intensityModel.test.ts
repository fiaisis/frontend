import { describe, expect, it } from 'vitest';

import { clampWindow, suggestWindow, voxelShare } from './intensityModel';

import type { AirInfo } from './intensityModel';
import type { VolumeHistogram } from './types';

const DOMAIN: [number, number] = [0, 65535];
const FALLBACK: [number, number] = [0, 59493];

/** Build a histogram over the whole range with whole counts placed at the given values. */
function histogramAt(bins: number, entries: Array<[number, number]>): VolumeHistogram {
  const edges = new Float32Array(bins + 1);
  for (let i = 0; i <= bins; i += 1) edges[i] = (DOMAIN[1] / bins) * i;
  const counts = new Uint32Array(bins);
  for (const [value, amount] of entries) {
    const index = Math.max(0, Math.min(bins - 1, Math.floor((value / DOMAIN[1]) * bins)));
    counts[index] += amount;
  }
  return { counts, edges };
}

/** `IMAT00040959`: four fifths of the volume at one value, the sample's material below it. */
function dimmerThanAir(): VolumeHistogram {
  const entries: Array<[number, number]> = [[59493, 700]];
  for (let value = 23818; value <= 58000; value += 200) entries.push([value, 1]);
  return histogramAt(1024, entries);
}

/** `IMAT00040955`: a third of the volume at the medium's value, the sample brighter than it. */
function brighterThanAir(): VolumeHistogram {
  const entries: Array<[number, number]> = [[23840, 360]];
  for (let value = 24400; value <= 42000; value += 120) entries.push([value, 1]);
  for (let value = 17500; value <= 23300; value += 120) entries.push([value, 1]);
  return histogramAt(1024, entries);
}

const air = (value: number, fraction: number, sampleAbove: boolean): AirInfo => ({ value, fraction, sampleAbove });

describe('suggestWindow', () => {
  it('throws away the air above the sample', () => {
    const suggestion = suggestWindow(dimmerThanAir(), air(59493, 0.8, false), DOMAIN, FALLBACK);

    expect(suggestion.air).toBe(59493);
    expect(suggestion.airFraction).toBe(0.8);
    // The reduction's window ran from absolute zero: a fifth of its width was spent on values that do
    // not occur, and the air itself sat inside it.
    expect(suggestion.window[0]).toBeGreaterThan(20000);
    expect(suggestion.window[1]).toBeLessThan(59493);
    expect(suggestion.reason).toMatch(/treated as air/i);
    expect(suggestion.reason).toMatch(/below it/);
  });

  it('throws away the air below the sample', () => {
    const suggestion = suggestWindow(brighterThanAir(), air(23840, 0.36, true), DOMAIN, [0, 42504]);

    expect(suggestion.air).toBe(23840);
    expect(suggestion.window[0]).toBeGreaterThan(23840);
    expect(suggestion.window[1]).toBeGreaterThan(suggestion.window[0]);
    expect(suggestion.reason).toMatch(/brighter material starting above it/);
    // Everything below the medium — out of the field of view, mostly — is out of the window too.
    expect(suggestion.window[0]).toBeGreaterThan(20000);
  });

  it('refuses to cut away a fifth of a sample on a weak hump', () => {
    const histogram = histogramAt(
      1024,
      Array.from({ length: 500 }, (_, i) => [10000 + i * 90, 100] as [number, number])
    );
    const suggestion = suggestWindow(histogram, air(32000, 0.06, true), DOMAIN, FALLBACK);

    expect(suggestion.air).toBeNull();
    expect(suggestion.window[0]).toBeGreaterThan(10000);
    expect(suggestion.window[1]).toBeLessThan(55000);
    expect(suggestion.reason).toMatch(/not enough to call air/);
  });

  it('fits the middle of the distribution when there is no medium at all', () => {
    const histogram = histogramAt(
      1024,
      Array.from({ length: 400 }, (_, i) => [15000 + i * 80, 10] as [number, number])
    );
    const suggestion = suggestWindow(histogram, null, DOMAIN, FALLBACK);

    expect(suggestion.air).toBeNull();
    expect(suggestion.window[0]).toBeCloseTo(15000, -3);
    expect(suggestion.window[1]).toBeCloseTo(47000, -3);
    expect(suggestion.reason).toMatch(/no medium to discard/);
  });

  it('still offers something draggable when the air sits against the domain edge', () => {
    const histogram = histogramAt(1024, [
      [40, 500],
      [30000, 10],
    ]);
    const suggestion = suggestWindow(histogram, air(40, 0.9, true), DOMAIN, FALLBACK);

    expect(suggestion.window[1]).toBeGreaterThan(suggestion.window[0]);
    expect(suggestion.window[1] - suggestion.window[0]).toBeGreaterThanOrEqual(32);
  });

  it('falls back rather than inventing a window from nothing', () => {
    const empty: VolumeHistogram = { counts: new Uint32Array(8), edges: new Float32Array([0, 1, 2, 3, 4, 5, 6, 7, 8]) };
    expect(suggestWindow(empty, air(1, 0.5, true), DOMAIN, FALLBACK).window).toEqual(FALLBACK);
    expect(suggestWindow(null, air(1, 0.5, true), DOMAIN, FALLBACK).window).toEqual(FALLBACK);
  });
});

describe('suggestWindow on a reconstruction measured in fractions', () => {
  // Mantid Imaging rescales a reconstruction onto its storage dtype on the way out, and the writer carries the
  // offset and slope from `image.json` into the asset. The volume that arrives as uint16 counts in
  // `IMAT00040959` therefore arrives between -0.0087 and +0.0144 here: the same physics, four orders of
  // magnitude apart, and every constant in this model was tuned on the first of those.
  const TINY: [number, number] = [-0.00867953, 0.01435402];
  const TINY_SPAN = TINY[1] - TINY[0];
  const AIR = -0.00234324;
  const TINY_FALLBACK: [number, number] = [-0.00234324, -0.00122029];
  const at = (value: number): number => Math.min(1023, Math.floor(((value - TINY[0]) / TINY_SPAN) * 1024));

  /** `IMAT00041047`: 62 % of the volume at the medium, the sample just above it, a thin tail out to the top. */
  function rescaled(): VolumeHistogram {
    const counts = new Uint32Array(1024);
    counts[at(AIR)] = 620;
    for (let value = -0.0022; value <= -0.0011; value += 0.00002) counts[at(value)] += 18;
    for (let value = 0.0; value <= TINY[1]; value += 0.002) counts[at(value)] += 1;
    return { counts, edges: Float32Array.from({ length: 1025 }, (_, i) => TINY[0] + (TINY_SPAN * i) / 1024) };
  }

  it('fits a window inside the data instead of handing back the whole of it', () => {
    const suggestion = suggestWindow(rescaled(), air(AIR, 0.62, true), TINY, TINY_FALLBACK);

    // Every Auto-fit on these assets used to return exactly the data range: the minimum usable width was 32
    // units and this whole volume spans 0.023, so the branch meant to rescue a degenerate fit swallowed the
    // data and the histogram was never consulted. Measured on `IMAT00041047`: 100 % of the data before,
    // 5.0 % after, against the writer's own 4.9 %.
    expect(suggestion.window[0]).toBeGreaterThan(TINY[0]);
    expect(suggestion.window[1]).toBeLessThan(TINY[1]);
    expect(suggestion.window[1] - suggestion.window[0]).toBeLessThan(TINY_SPAN * 0.25);
  });

  it('names the medium at the precision the medium is measured at', () => {
    const suggestion = suggestWindow(rescaled(), air(AIR, 0.62, true), TINY, TINY_FALLBACK);

    // The reason is shown to the user under the Auto-fit button. It used to read "62 % of the voxels sit at 0"
    // because the value went through Math.round on its way into the sentence.
    expect(suggestion.reason).toContain('sit at -0.00234');
    expect(suggestion.reason).not.toMatch(/sit at 0\b/);
  });

  it('widens a spike by a share of the range rather than running past the end of it', () => {
    const spike = new Uint32Array(1024);
    spike[at(0)] = 1000;
    const histogram = {
      counts: spike,
      edges: Float32Array.from({ length: 1025 }, (_, i) => TINY[0] + (TINY_SPAN * i) / 1024),
    };

    const suggestion = suggestWindow(histogram as VolumeHistogram, null, TINY, TINY_FALLBACK);

    // One bin holding everything is the case the minimum width exists for. The rescue is now one percent of
    // the range, which is a window; as a fixed 32 units it was wider than the data and clamped to both ends.
    expect(suggestion.window[1] - suggestion.window[0]).toBeCloseTo(TINY_SPAN * 0.01, 6);
  });

  it('leaves the counts case alone, which is where the constants came from', () => {
    const suggestion = suggestWindow(dimmerThanAir(), air(59493, 0.8, false), DOMAIN, FALLBACK);

    expect(suggestion.window[0]).toBeGreaterThan(20000);
    expect(suggestion.window[1]).toBeLessThan(59493);
  });
});

describe('clampWindow', () => {
  it('keeps a window inside the data, whichever way it arrives', () => {
    // h5web's domain editor is built for setting a display domain wider than the data and does not clamp;
    // a window outside the volume maps every voxel to the same end of the ramp and the sample disappears.
    expect(clampWindow([-5000, 1_000_000], DOMAIN)).toEqual([0, 65535]);
    expect(clampWindow([70000, 80000], DOMAIN)).toEqual([65535, 65535]);
    expect(clampWindow([40000, 20000], DOMAIN)).toEqual([20000, 40000]);
    expect(clampWindow([NaN, 40000], DOMAIN)).toEqual([0, 40000]);
    expect(clampWindow([20000, NaN], DOMAIN)).toEqual([20000, 65535]);
    expect(clampWindow([24102, 36319], DOMAIN)).toEqual([24102, 36319]);
  });
});

describe('voxelShare', () => {
  it('counts the voxels inside the window and no others', () => {
    const histogram = histogramAt(1024, [
      [1000, 25],
      [20000, 50],
      [60000, 25],
    ]);

    expect(voxelShare(histogram, DOMAIN)).toBeCloseTo(1, 5);
    expect(voxelShare(histogram, [10000, 30000])).toBeCloseTo(0.5, 5);
    expect(voxelShare(histogram, [100000, 200000])).toBe(0);
    expect(voxelShare(null, [0, 1])).toBeNull();
  });
});
