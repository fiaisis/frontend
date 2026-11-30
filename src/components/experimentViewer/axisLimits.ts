import { type ArrayValue, type NumericType } from '@h5web/shared/hdf5-models';
import { type DimensionMapping } from '@h5web/shared/vis-models';

import { toNumArray } from '../../h5web/packages/app/src/vis-packs/core/utils';

/**
 * H5Web fits a heatmap's axes to the plotted data and offers a domain editor only for the *signal*
 * (the colour bar), so there is no way to say "plot H between -2 and 2". Typed axis limits are the
 * axis equivalent of the colour-scale limits: the plotted window is cropped to them before the data
 * reaches H5Web, which then fits the axes to what is left — so the axes, the aspect ratio, the grid
 * and the tooltips all describe the cropped window, as they do for a cropped signal domain.
 *
 * This module holds the arithmetic; `AxisLimitsControls` is the toolbar UI that drives it.
 */

/** One end of a typed axis window. `null` leaves that end to the data. */
export interface AxisLimits {
  min: number | null;
  max: number | null;
}

/** Typed limits, keyed by the path of the axis scale dataset they were entered for. */
export type LimitsByAxis = Record<string, AxisLimits>;

export const AUTO_LIMITS: AxisLimits = { min: null, max: null };

/** Are any limits set at all? */
export function hasLimits(limits: AxisLimits | undefined): boolean {
  return limits !== undefined && (limits.min !== null || limits.max !== null);
}

/**
 * Read one limit field. `''` and `auto` (like the colour-bar limit editor) hand the end back to the
 * data; anything that is not a number returns `undefined` so the caller can refuse the input.
 */
export function parseLimit(text: string): number | null | undefined {
  const input = text.trim();

  if (input === '' || /^auto(matic)?$/i.test(input)) {
    return null;
  }

  const value = Number(input);
  return Number.isFinite(value) ? value : undefined;
}

/** Display form of a limit for an input field (`''` means automatic). */
export function formatLimit(value: number | null): string {
  return value === null ? '' : String(value);
}

/** Smallest and largest value of an axis scale, whatever order the scale is stored in. */
export function getExtent(values: ArrayLike<number> | undefined): [number, number] | undefined {
  if (!values || values.length === 0) {
    return undefined;
  }

  let min = values[0];
  let max = values[0];

  for (let i = 1; i < values.length; i += 1) {
    const value = values[i];
    if (Number.isFinite(value)) {
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }

  return [min, max];
}

/** How many values of an axis scale fall inside the limits. */
export function countWithin(values: ArrayLike<number>, limits: AxisLimits): number {
  const { min, max } = limits;
  let count = 0;

  for (let i = 0; i < values.length; i += 1) {
    if (values[i] >= (min ?? -Infinity) && values[i] <= (max ?? Infinity)) {
      count += 1;
    }
  }

  return count;
}

/** An axis scale, reduced to one number per plotted pixel. */
export interface BinCentres {
  centres: number[];
  /** True when the file gave one value per edge, so there are `binCount + 1` of them. */
  isEdge: boolean;
}

/**
 * The centre of each pixel along an axis, whether the file stores one value per bin or one value per
 * edge — NeXus allows both, and energy axes are commonly written as edges. Returns `undefined` for a
 * scale that matches neither, which is what a 2D scale (one long list for a whole grid of pixels) and
 * an index axis both look like from here.
 */
export function getBinCentres(values: ArrayLike<number> | undefined, binCount: number): BinCentres | undefined {
  if (!values || values.length === 0 || binCount < 1) {
    return undefined;
  }

  if (values.length === binCount) {
    return { centres: Array.from(values, Number), isEdge: false };
  }

  if (values.length === binCount + 1) {
    const edges = Array.from(values, Number);
    const centres = edges.slice(0, -1).map((edge, i) => (edge + edges[i + 1]) / 2);

    return { centres, isEdge: true };
  }

  return undefined;
}

/** Whether an axis runs steadily up or steadily down, which is what makes a window along it meaningful. */
export function isOrdered(values: ArrayLike<number>): boolean {
  let ascending: boolean | undefined;

  for (let i = 1; i < values.length; i += 1) {
    const step = values[i] - values[i - 1];
    if (Number.isNaN(step) || step === 0) {
      continue;
    }

    if (ascending === undefined) {
      ascending = step > 0;
    } else if (ascending !== step > 0) {
      return false; // the scale turns back on itself: pixel 100 is not beyond pixel 50
    }
  }

  return true;
}

/**
 * Inclusive index window of the values inside the limits, or `undefined` when there is nothing to
 * crop. Both ends of a descending scale are found by scanning, but a scale that changes direction has
 * no window to give: the caller is pointed at `isOrdered` for that.
 */
export function getCropIndices(
  values: ArrayLike<number> | undefined,
  limits: AxisLimits
): [number, number] | undefined {
  if (!values || values.length === 0 || !hasLimits(limits)) {
    return undefined;
  }

  let first = -1;
  let last = -1;

  for (let i = 0; i < values.length; i += 1) {
    if (values[i] >= (limits.min ?? -Infinity) && values[i] <= (limits.max ?? Infinity)) {
      first = first === -1 ? i : first;
      last = i;
    }
  }

  if (first === -1 || (first === 0 && last === values.length - 1)) {
    return undefined; // nothing matched, or everything already matches: leave the data alone
  }

  return [first, last];
}

/** Why the limits cannot be plotted, in the words to show under the fields, if they cannot. */
export function getLimitsError(
  axisLabel: string,
  values: ArrayLike<number> | undefined,
  limits: AxisLimits
): string | undefined {
  const { min, max } = limits;

  if (min !== null && max !== null && min >= max) {
    return `${axisLabel}: the lower limit must be less than the upper limit.`;
  }

  if (!hasLimits(limits) || !values || values.length === 0) {
    return undefined;
  }

  const inside = countWithin(values, limits);
  if (inside === 0) {
    const [low, high] = getExtent(values) ?? [0, 0];
    return `${axisLabel} has no values in that range — it runs from ${low} to ${high}.`;
  }

  if (inside < 2) {
    return `${axisLabel} has only one value in that range — widen the limits.`;
  }

  return undefined;
}

/** What the limits fields can say about one axis. */
export interface LimitsStatus {
  /** False when the axis has nothing the typed numbers can be compared against. */
  canLimit: boolean;
  /** Short line kept under the fields: how much of the axis is being plotted. */
  detail: string;
  /** In a sentence, why a typed window is not plotted; empty when it can be. */
  reason: string;
}

/**
 * Say what the fields have done to an axis, and - when a typed window cannot be plotted - why. The
 * short line is what stays on screen, so the explanation is only offered when an edit asks for
 * something the axis cannot give: doing nothing and keeping quiet about it is indistinguishable from a
 * broken control. The rules here mirror `cropToLimits`, which decides whether anything is cropped.
 */
export function describeLimits(
  axisLabel: string,
  values: ArrayLike<number> | undefined,
  limits: AxisLimits,
  binCount: number
): LimitsStatus {
  const unusable = (detail: string, reason: string): LimitsStatus => ({ canLimit: false, detail, reason });

  if (!values || values.length === 0) {
    return unusable('index only', `${axisLabel} has no scale of its own to limit - it is plotted by index`);
  }

  const bins = getBinCentres(values, binCount);

  if (!bins) {
    return unusable(
      'no scale',
      `${axisLabel} has ${values.length} scale values for ${binCount} pixels, so there is nothing to limit it by`
    );
  }

  const { centres } = bins;
  const extent = getExtent(centres);

  if (!extent || Number.isNaN(extent[0]) || Number.isNaN(extent[1])) {
    return unusable('no scale', `${axisLabel} is not a plain list of numbers, so there is nothing to limit it by`);
  }

  if (!isOrdered(centres)) {
    return unusable(
      'not in order',
      `${axisLabel} does not run in order - its ${binCount} values wander from ${extent[0]} to ${extent[1]} - so it has no window to take`
    );
  }

  const all = `${binCount} of ${binCount} px, ${extent[0]} to ${extent[1]}`;

  if (!hasLimits(limits)) {
    return { canLimit: true, detail: all, reason: '' };
  }

  const indices = getCropIndices(centres, limits);

  if (!indices || indices[1] - indices[0] < 1) {
    return { canLimit: true, detail: `${all} (all)`, reason: '' };
  }

  const [start, end] = indices;
  const window = getExtent(centres.slice(start, end + 1));

  return {
    canLimit: true,
    detail: `${end - start + 1} of ${binCount} px, ${window?.[0]} to ${window?.[1]}`,
    reason: '',
  };
}

type IndexRange = readonly [start: number, endInclusive: number];

/** Take the elements of `ranges` that actually shorten their dimension. */
const isCrop = (range: IndexRange, length: number): boolean => range[0] !== 0 || range[1] !== length - 1;

/** Row-major copy of the elements inside `ranges`, which must line up with `dims`. */
function cropFlat(values: ArrayLike<unknown>, dims: number[], ranges: readonly IndexRange[]): unknown[] {
  const sizes = ranges.map(([start, end]) => end - start + 1);
  const strides = dims.map((_, dim) => dims.slice(dim + 1).reduce((size, dimSize) => size * dimSize, 1));
  const index = sizes.map(() => 0);

  const total = sizes.reduce((size, dimSize) => size * dimSize, 1);
  const out: unknown[] = [];

  for (let i = 0; i < total; i += 1) {
    let offset = 0;
    for (let dim = 0; dim < dims.length; dim += 1) {
      offset += (ranges[dim][0] + index[dim]) * strides[dim];
    }

    out.push(values[offset]);

    for (let dim = dims.length - 1; dim >= 0; dim -= 1) {
      index[dim] += 1;
      if (index[dim] < sizes[dim]) {
        break;
      }
      index[dim] = 0; // carry to the next dimension up
    }
  }

  return out;
}

/** Return the cropped values in the same kind of array as the originals (typed arrays included). */
function asSourceArray(values: unknown[], source: ArrayLike<unknown>): ArrayLike<unknown> {
  if (Array.isArray(source)) {
    return values;
  }

  if (ArrayBuffer.isView(source)) {
    const Ctor = source.constructor as { new (values: unknown[]): ArrayLike<unknown> };
    return new Ctor(values);
  }

  return values;
}

/** `slice` for anything array-like, keeping the original kind of array. */
function sliceArray(values: ArrayLike<unknown>, start: number, end: number): ArrayLike<unknown> {
  const length = Math.max(0, end - start);
  return asSourceArray(
    Array.from({ length }, (_, i) => values[start + i]),
    values
  );
}

interface CropArgs<T extends ArrayValue> {
  /** The signal as fetched for the current slice, i.e. row-major over the *sliced* dims. */
  value: T;
  /** Signal dimensions, including the ones being sliced. */
  dims: number[];
  dimMapping: DimensionMapping;
  axisValues: (ArrayValue<NumericType> | undefined)[];
  xLimits?: AxisLimits;
  yLimits?: AxisLimits;
}

export interface CropResult<T extends ArrayValue> extends CropArgs<T> {
  /** False when the limits changed nothing, so callers can keep their own props untouched. */
  cropped: boolean;
}

/** Number of dimensions before `dim` that are still plotted (x or y), i.e. its index in the slice. */
function getSlicedDimIndex(dimMapping: DimensionMapping, dim: number): number {
  return dimMapping.slice(0, dim).filter((val) => typeof val !== 'number').length;
}

/**
 * Crop a fetched signal to the plotted axes' limits.
 *
 * Only the x and y dimensions are cropped, since the other dimensions are already fixed by the slice
 * sliders. An axis is left alone when it has no usable scale (a 2D scale, for instance, whose values
 * do not line up with a single row of pixels), when its scale does not run in order, when its limits
 * are invalid, or when they would leave fewer than two pixels. Scales stored as bin edges — one value
 * more than there are pixels, which is how energy axes are often written — are understood.
 */
export function cropToLimits<T extends ArrayValue>(args: CropArgs<T>): CropResult<T> {
  const { value, dims, dimMapping, axisValues, xLimits = AUTO_LIMITS, yLimits = AUTO_LIMITS } = args;

  const axes = [
    { dim: dimMapping.indexOf('x'), limits: xLimits },
    { dim: dimMapping.indexOf('y'), limits: yLimits },
  ];

  if (axes.some(({ dim }) => dim === -1)) {
    return { value, dims, dimMapping, axisValues, cropped: false };
  }

  const slicedDims = dims.filter((_, i) => typeof dimMapping[i] !== 'number');

  /** Index range to plot along one plotted dimension. */
  const getRange = (dim: number, limits: AxisLimits, length: number): IndexRange => {
    if (!hasLimits(limits)) {
      return [0, length - 1];
    }

    const bins = getBinCentres(toNumArray(axisValues[dim]), dims[dim]);
    if (!bins || !isOrdered(bins.centres)) {
      return [0, length - 1]; // no scale that lines up with this dimension, or none that runs in order
    }

    const indices = getCropIndices(bins.centres, limits);
    return indices && indices[1] - indices[0] >= 1 ? indices : [0, length - 1];
  };

  const ranges = slicedDims.map((length, i) => {
    const axis = axes.find(({ dim }) => getSlicedDimIndex(dimMapping, dim) === i);
    return axis ? getRange(axis.dim, axis.limits, length) : ([0, length - 1] as const);
  });

  if (!ranges.some((range, i) => isCrop(range, slicedDims[i]))) {
    return { value, dims, dimMapping, axisValues, cropped: false };
  }

  const croppedDims = [...dims];
  const croppedAxisValues = [...axisValues];

  axes.forEach(({ dim }) => {
    const sliced = getSlicedDimIndex(dimMapping, dim);
    const [start, end] = ranges[sliced];
    croppedDims[dim] = end - start + 1;

    if (!isCrop(ranges[sliced], slicedDims[sliced])) {
      return; // keep the original scale object, so H5Web does not redo work it has already done
    }

    const scale = axisValues[dim];
    if (scale) {
      // A scale stored as edges has one value more than the axis has pixels, so the window has to take
      // one edge more at the far end to cover the same bins.
      const extra = getBinCentres(toNumArray(scale), dims[dim])?.isEdge ? 1 : 0;
      croppedAxisValues[dim] = sliceArray(scale, start, end + 1 + extra) as ArrayValue<NumericType>;
    }
  });

  return {
    value: asSourceArray(cropFlat(value, slicedDims, ranges), value) as T,
    dims: croppedDims,
    dimMapping,
    axisValues: croppedAxisValues,
    cropped: true,
  };
}
