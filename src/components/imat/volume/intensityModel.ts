import { formatDomainValue } from './scale';

import type { VolumeHistogram } from './types';

/**
 * What the intensity window should be, worked out from the histogram rather than from the range.
 *
 * A reconstructed neutron radiograph is mostly empty space: the voxels between the beam and the sample all
 * end up at nearly the same value, which the reduction measures and calls the background. In `IMAT00040959`
 * four fifths of the volume sits at one value; in `IMAT00040955` it is a third, with the sample brighter than
 * the medium around it rather than dimmer.
 *
 * A window of "minimum to maximum" spends most of its contrast on values that are not the sample, and the
 * result is a pale block with a denser patch somewhere inside it. So: take the medium's value as the air,
 * start the window at its edge on the sample side, and run to the far percentile of what is left. The air
 * keeps its own number and share, so the panel can say what was thrown away instead of hiding it.
 *
 * Which side the sample is on is not guessed — the writer's `invert_density` flag says whether it had to
 * flip the display to make dense material bright, which is the same as saying whether the sample is dimmer
 * or brighter than the medium.
 */

/**
 * A fitted window narrower than this share of the data range is a spike rather than a window, so it is widened
 * to this.
 *
 * Held as a share rather than as a number of units. The floor used to be `32`, which is a sensible number of
 * counts for a run whose voxels count neutrons in the thousands and wider than the whole of a reconstruction
 * whose values sit between -0.009 and +0.014 - where it did not widen a degenerate fit so much as swallow the
 * data, turning every Auto-fit into min-to-max. The examples this model was tuned against (see above) are all
 * one regime, which is how it survived contact with the other.
 */
const MIN_SPAN_FRACTION = 0.01;

/** A pile-up this tall (share of voxels within the writer's tolerance of the median) is a medium, not a bell curve. */
const MIN_MEDIUM_FRACTION = 0.15;

/** Width of the band treated as the medium, as a share of the data range. */
const AIR_BAND = 0.004;

export type AirInfo = {
  /** Stored value of the surrounding medium, in data units. */
  value: number;
  /** Share of voxels the reduction measured within its tolerance of that value. */
  fraction: number;
  /** Whether the sample is brighter than the medium; false when the writer inverts to show it. */
  sampleAbove: boolean;
};

export type WindowSuggestion = {
  window: [number, number];
  /** The air value that was excluded, or `null` when the window was fitted to the whole distribution. */
  air: number | null;
  /** Share of voxels treated as air. */
  airFraction: number;
  /** How the window was chosen, for the panel to show rather than leave to guesswork. */
  reason: string;
};

const clampToDomain = (value: number, domain: [number, number]): number =>
  Math.min(Math.max(value, domain[0]), domain[1]);

/** Percentile of the voxels whose centre lies in `[from, to]`, in data units, or null if that holds nothing. */
function percentileWithin(histogram: VolumeHistogram, from: number, to: number, fraction: number): number | null {
  const { counts, edges } = histogram;
  let total = 0;
  for (let i = 0; i < counts.length; i += 1) {
    const centre = ((edges[i] as number) + (edges[i + 1] as number)) / 2;
    if (centre >= from && centre <= to) total += counts[i] ?? 0;
  }
  if (total <= 0) return null;

  const target = total * fraction;
  let seen = 0;
  for (let i = 0; i < counts.length; i += 1) {
    const centre = ((edges[i] as number) + (edges[i + 1] as number)) / 2;
    if (centre < from || centre > to) continue;
    seen += counts[i] ?? 0;
    if (seen >= target) return centre;
  }
  return to;
}

export function suggestWindow(
  histogram: VolumeHistogram | null,
  air: AirInfo | null,
  domain: [number, number],
  fallback: [number, number]
): WindowSuggestion {
  const span = domain[1] - domain[0];
  const minSpan = MIN_SPAN_FRACTION * span;
  const plain = (reason: string): WindowSuggestion => ({
    window: [clampToDomain(fallback[0], domain), clampToDomain(fallback[1], domain)],
    air: null,
    airFraction: 0,
    reason,
  });

  if (!histogram || histogram.counts.length === 0 || span <= 0) {
    return plain('this asset carries no histogram, so there is nothing to fit');
  }

  let total = 0;
  for (let i = 0; i < histogram.counts.length; i += 1) total += histogram.counts[i] ?? 0;
  if (total <= 0) return plain('every histogram bin is empty');

  const fitted = (
    low: number | null,
    high: number | null,
    reason: string,
    airValue: number | null,
    airFraction: number
  ): WindowSuggestion => {
    let lo = clampToDomain(low ?? domain[0], domain);
    let hi = clampToDomain(high ?? domain[1], domain);
    if (hi - lo < minSpan) {
      const middle = (hi + lo) / 2;
      lo = clampToDomain(middle - minSpan / 2, domain);
      hi = clampToDomain(middle + minSpan / 2, domain);
    }
    if (!(hi > lo)) return plain(reason);
    return { window: [lo, hi], air: airValue, airFraction, reason };
  };

  const knownAir =
    air !== null && air.fraction >= MIN_MEDIUM_FRACTION && air.value > domain[0] && air.value < domain[1] ? air : null;

  if (!knownAir) {
    // No medium to discard: fit the middle of the distribution, which still keeps the out-of-field zeros
    // and the saturated pixels out of the window in a way that min-to-max does not.
    const reason =
      knownAir === null && air !== null
        ? `${((air.fraction as number) * 100).toFixed(0)} % of the voxels sit at one value, which is not enough to call air`
        : 'fitted to the middle 98 % of voxels, with no medium to discard';
    return fitted(
      percentileWithin(histogram, domain[0], domain[1], 0.01),
      percentileWithin(histogram, domain[0], domain[1], 0.99),
      reason,
      null,
      air?.fraction ?? 0
    );
  }

  const band = Math.max(AIR_BAND * span, minSpan / 2);
  const airHighEdge = knownAir.value + band;
  const airLowEdge = knownAir.value - band;
  const percent = Math.round(knownAir.fraction * 100);
  const value = formatDomainValue(knownAir.value);

  if (knownAir.sampleAbove) {
    const high = percentileWithin(histogram, airHighEdge, domain[1], 0.99);
    return fitted(
      airHighEdge,
      high,
      `${percent} % of the voxels sit at ${value} and were treated as air, brighter material starting above it`,
      knownAir.value,
      knownAir.fraction
    );
  }

  const low = percentileWithin(histogram, domain[0], airLowEdge, 0.01);
  return fitted(
    low,
    airLowEdge,
    `${percent} % of the voxels sit at ${value} and were treated as air, denser material starting below it`,
    knownAir.value,
    knownAir.fraction
  );
}

/**
 * Force a window into the data's own bounds and put it the right way round.
 *
 * Every path that can change the window goes through this, because they do not agree on what they are given.
 * The two number fields are clamped by their own code; h5web's domain editor is not — its edit popup is
 * designed to let you set a *display* domain wider than the data in the 2D viewer, so it happily reports
 * `[-5000, 1e6]`, and a window outside the volume leaves the shader mapping every voxel to the same end of
 * the ramp: the sample vanishes and the histogram's markers fly off past the axis.
 */
export function clampWindow(candidate: readonly [number, number], domain: [number, number]): [number, number] {
  // A bound that is not a number goes to the edge it was standing in for, rather than poisoning the window:
  // an empty text field arrives as NaN and must not turn into `[-NaN, NaN]`.
  const bound = (value: number, fallback: number): number =>
    Number.isFinite(value) ? Math.min(Math.max(value, domain[0]), domain[1]) : fallback;
  const low = bound(candidate[0], domain[0]);
  const high = bound(candidate[1], domain[1]);
  return low <= high ? [low, high] : [high, low];
}

/** Share of voxels whose value falls inside `window`, for the panel to show beside the histogram. */
export function voxelShare(histogram: VolumeHistogram | null, window: [number, number]): number | null {
  if (!histogram || histogram.counts.length === 0) return null;
  let total = 0;
  let inside = 0;
  for (let i = 0; i < histogram.counts.length; i += 1) {
    const count = histogram.counts[i] ?? 0;
    total += count;
    const centre = ((histogram.edges[i] as number) + (histogram.edges[i + 1] as number)) / 2;
    if (centre >= window[0] && centre <= window[1]) inside += count;
  }
  return total > 0 ? inside / total : null;
}
