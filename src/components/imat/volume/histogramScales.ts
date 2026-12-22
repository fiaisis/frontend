import { formatDomainValue, formatWindowDomain } from './scale';

import type { VolumeHistogram } from './types';

/**
 * The maths behind the intensity window's histogram.
 *
 * h5web's own histogram component is the right tool for a *line* dataset — a few hundred bins of comparable
 * height — and the wrong tool for this one. A reconstructed volume's voxel counts span four orders of
 * magnitude: the surrounding medium puts a few hundred thousand voxels in a single bin while the sample itself
 * spreads a few thousand per bin across its range. On h5web's hard-coded linear y axis, whose range it does not
 * expose as a prop, that draws one needle which runs off the top of the plot and a sample distribution that is
 * invisible. Observed, correctly, as "the graph is broken" and "the peak is just much larger than the height of
 * the window for the plot".
 *
 * So the counts are drawn on a log scale, where the peak and the sample are both visible and nothing can
 * overflow because a bar's height is a ratio of logarithms by construction. This module holds that arithmetic
 * apart from the SVG so it can be tested without a browser's rendering of a pixel.
 */

/** Drawing box in SVG user units; the element itself is scaled to its container by CSS. */
export const PLOT = {
  width: 320,
  height: 108,
  /** Room for the peak-count label on the left and the value axis along the bottom. */
  padLeft: 30,
  padBottom: 15,
} as const;

export const PLOT_WIDTH = PLOT.width - PLOT.padLeft;
export const PLOT_HEIGHT = PLOT.height - PLOT.padBottom;

export function valueToX(value: number, domain: [number, number]): number {
  const fraction = domain[1] > domain[0] ? (value - domain[0]) / (domain[1] - domain[0]) : 0;
  return PLOT.padLeft + Math.min(1, Math.max(0, fraction)) * PLOT_WIDTH;
}

export function xToValue(x: number, domain: [number, number]): number {
  const fraction = (x - PLOT.padLeft) / PLOT_WIDTH;
  return domain[0] + Math.min(1, Math.max(0, fraction)) * (domain[1] - domain[0]);
}

/**
 * Height of a bar in user units, on a log scale.
 *
 * Deliberately ratioed against the peak rather than an absolute count so the tallest bar is exactly the plot
 * height whatever the numbers are — this is the property the linear axis did not have. Counts of zero get
 * nothing; a count of one gets a sliver rather than the bottom of the plot, which is why the `+ 1`s are there.
 */
export function logBarHeight(count: number, peak: number, height: number = PLOT_HEIGHT): number {
  if (count <= 0 || peak <= 0) return 0;
  const ratio = Math.log10(count + 1) / Math.log10(peak + 1);
  return Math.min(1, Math.max(0, ratio)) * height;
}

export type HistogramSummary = {
  /** Voxel count of the tallest bin. */
  peak: number;
  /** Value at the centre of that bin, which is usually the surrounding medium. */
  peakValue: number;
  /** Voxels in the whole histogram. */
  total: number;
};

export function summarize(histogram: VolumeHistogram | null): HistogramSummary | null {
  if (!histogram || histogram.counts.length === 0) return null;
  let peak = 0;
  let peakIndex = 0;
  let total = 0;
  for (let i = 0; i < histogram.counts.length; i += 1) {
    const count = histogram.counts[i] ?? 0;
    total += count;
    if (count > peak) {
      peak = count;
      peakIndex = i;
    }
  }
  if (total <= 0) return null;
  const low = histogram.edges[peakIndex] as number;
  const high = histogram.edges[peakIndex + 1] as number;
  return { peak, peakValue: (low + high) / 2, total };
}

export type HistogramBar = { x: number; width: number; height: number };

/** Bars for the non-empty bins, in user units, measured from the bottom of the plot up. */
export function barsFor(histogram: VolumeHistogram, domain: [number, number]): HistogramBar[] {
  const summary = summarize(histogram);
  if (!summary || summary.peak <= 0) return [];
  const bars: HistogramBar[] = [];
  const bins = histogram.counts.length;
  // One bin per rendered pixel at most: 1024 bins in a 290-unit-wide box would otherwise draw sub-pixel
  // slivers that alias into a texture rather than a shape.
  const step = Math.max(1, Math.floor(bins / PLOT_WIDTH));
  for (let i = 0; i < bins; i += step) {
    let count = 0;
    for (let j = i; j < Math.min(bins, i + step); j += 1) count += histogram.counts[j] ?? 0;
    if (count <= 0) continue;
    const centre = ((histogram.edges[i] as number) + (histogram.edges[Math.min(bins, i + step)] as number)) / 2;
    const x = valueToX(centre, domain);
    bars.push({ x, width: Math.max(1, (PLOT_WIDTH / bins) * step), height: logBarHeight(count, summary.peak) });
  }
  return bars;
}

/** Spoken description of the plot, since a screen reader gets nothing from a hundred rects. */
export function describeHistogram(summary: HistogramSummary | null, window: [number, number]): string {
  if (!summary) return 'Voxel histogram, no data';
  return (
    `Voxel histogram, ${summary.total.toLocaleString()} voxels, tallest bin ${summary.peak.toLocaleString()} ` +
    `voxels at ${formatDomainValue(summary.peakValue)}, drawn on a logarithmic scale; window ` +
    `${formatWindowDomain(window)}`
  );
}
