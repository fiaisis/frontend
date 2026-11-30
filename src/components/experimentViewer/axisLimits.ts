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

/**
 * Inclusive index window of the values inside the limits, or `undefined` when there is nothing to
 * crop. The first and last matching indices are used so that a descending — or not-quite-monotonic —
 * scale is still cropped as one rectangular block.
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

/** What the limits fields can say about one axis, and whether they can do anything to it. */
export interface LimitsStatus {
  /** False when the axis has no plain numeric scale to compare typed numbers against. */
  canLimit: boolean;
  /** Which part of the axis is being plotted, in words, to sit under the fields. */
  detail: string;
}

/**
 * Say what the fields have actually done to an axis. Refusing to plot something is one thing; doing
 * nothing and keeping quiet about it is another, and looks exactly like the control being broken. The
 * rules here mirror `cropToLimits`, which is what decides whether anything is cropped.
 */
export function describeLimits(
  axisLabel: string,
  values: ArrayLike<number> | undefined,
  limits: AxisLimits,
  binCount: number
): LimitsStatus {
  const extent = getExtent(values);

  if (!values || values.length === 0) {
    return {
      canLimit: false,
      detail: `${axisLabel} has no scale of its own to limit - it is plotted by index`,
    };
  }

  if (values.length !== binCount) {
    return {
      canLimit: false,
      detail: `${axisLabel} has ${values.length} scale values for ${binCount} pixels, so there is nothing to limit it by`,
    };
  }

  if (!extent || Number.isNaN(extent[0]) || Number.isNaN(extent[1])) {
    return {
      canLimit: false,
      detail: `${axisLabel} is not a plain list of numbers, so there is nothing to limit it by`,
    };
  }

  if (!hasLimits(limits)) {
    return { canLimit: true, detail: `all ${binCount} values, ${extent[0]} to ${extent[1]}` };
  }

  const indices = getCropIndices(values, limits);

  if (!indices || indices[1] - indices[0] < 1) {
    return { canLimit: true, detail: `all ${binCount} values - those limits do not window the axis` };
  }

  const [start, end] = indices;

  return {
    canLimit: true,
    detail: `${end - start + 1} of ${binCount} values, ${values[start]} to ${values[end]}`,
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
 * do not line up with a single row of pixels), when its limits are invalid, or when they would leave
 * fewer than two pixels.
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

    const scale = toNumArray(axisValues[dim]);
    if (!scale || scale.length !== dims[dim]) {
      return [0, length - 1]; // not a 1D scale that lines up with this dimension
    }

    const indices = getCropIndices(scale, limits);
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
      croppedAxisValues[dim] = sliceArray(scale, start, end + 1) as ArrayValue<NumericType>;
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
