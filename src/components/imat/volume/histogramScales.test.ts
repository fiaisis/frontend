import { describe, expect, it } from 'vitest';

import {
  PLOT_HEIGHT,
  PLOT_WIDTH,
  PLOT,
  barsFor,
  describeHistogram,
  logBarHeight,
  summarize,
  valueToX,
  xToValue,
} from './histogramScales';

import type { VolumeHistogram } from './types';

const DOMAIN: [number, number] = [0, 65535];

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

/** The shape that broke the linear axis: 480 000 voxels in one bin, 2 000 per bin across the sample. */
function withAMedium(bins = 1024): VolumeHistogram {
  const entries: Array<[number, number]> = [[23840, 480_000]];
  for (let value = 24400; value <= 36000; value += 12) entries.push([value, 2000]);
  return histogramAt(bins, entries);
}

describe('logBarHeight', () => {
  it('makes the tallest bar exactly the height of the plot', () => {
    expect(logBarHeight(480_000, 480_000)).toBeCloseTo(PLOT_HEIGHT, 6);
  });

  it('keeps every other bar inside the plot, however silly the counts are', () => {
    for (const count of [0, 1, 10, 5_000, 480_000, 9_999_999]) {
      expect(logBarHeight(count, 480_000)).toBeLessThanOrEqual(PLOT_HEIGHT);
      expect(logBarHeight(count, 480_000)).toBeGreaterThanOrEqual(0);
    }
  });

  it('shows a bin of one voxel next to a bin of half a million', () => {
    // The whole point: on a linear axis the sample's tallest bar would be 2 000 / 480 000 of the height,
    // which is 0.4 px in a 93-unit plot, i.e. invisible.
    const small = logBarHeight(2000, 480_000);
    expect(small).toBeGreaterThan(PLOT_HEIGHT * 0.4);
    expect(small).toBeLessThan(PLOT_HEIGHT);
  });

  it('rises with the count and draws nothing for an empty bin', () => {
    expect(logBarHeight(0, 100)).toBe(0);
    expect(logBarHeight(10, 100)).toBeLessThan(logBarHeight(90, 100));
  });
});

describe('valueToX and xToValue', () => {
  it('round-trips a value through the axis', () => {
    for (const value of [0, 12345, 36469, 65535]) {
      expect(xToValue(valueToX(value, DOMAIN), DOMAIN)).toBeCloseTo(value, 3);
    }
  });

  it('refuses to leave the box', () => {
    expect(valueToX(-1e6, DOMAIN)).toBe(PLOT.padLeft);
    expect(valueToX(1e6, DOMAIN)).toBeCloseTo(PLOT.padLeft + PLOT_WIDTH, 6);
    expect(xToValue(-100, DOMAIN)).toBe(DOMAIN[0]);
    expect(xToValue(1e6, DOMAIN)).toBe(DOMAIN[1]);
  });
});

describe('barsFor', () => {
  it('draws the sample as well as the medium, and nothing outside the box', () => {
    const bars = barsFor(withAMedium(), DOMAIN);
    expect(bars.length).toBeGreaterThan(10);

    const tallest = Math.max(...bars.map((bar) => bar.height));
    expect(tallest).toBeLessThanOrEqual(PLOT_HEIGHT + 1e-6);

    for (const bar of bars) {
      expect(bar.x).toBeGreaterThanOrEqual(PLOT.padLeft - 1);
      expect(bar.x).toBeLessThanOrEqual(PLOT.padLeft + PLOT_WIDTH + 1);
      expect(bar.width).toBeGreaterThan(0);
    }

    // A bar for the sample, not just the medium: the tallest bar is the medium, and the rest are visible.
    expect(tallest).toBeGreaterThan(logBarHeight(2000, 480_000) * 1.5);
    expect(bars.filter((bar) => bar.height > 0 && bar.height < tallest)).toHaveLength(bars.length - 1);
  });

  it('draws nothing for an all-zero histogram', () => {
    expect(barsFor(histogramAt(64, []), DOMAIN)).toEqual([]);
  });
});

describe('summarize', () => {
  it('reports the peak, where it is, and the total', () => {
    const summary = summarize(withAMedium());
    expect(summary?.peak).toBe(480_000);
    expect(summary?.peakValue).toBeCloseTo(23840, -2);
    expect(summary?.total).toBeGreaterThan(480_000);
    expect(summarize(null)).toBeNull();
  });
});

describe('describeHistogram', () => {
  it('says the scale is logarithmic, because the numbers alone would mislead', () => {
    const text = describeHistogram(summarize(withAMedium()), [24102, 36319]);
    expect(text).toMatch(/logarithmic/i);
    expect(text).toMatch(/480,000/);
    expect(text).toMatch(/24102 to 36319/);
    expect(describeHistogram(null, [0, 1])).toMatch(/no data/);
  });
});
