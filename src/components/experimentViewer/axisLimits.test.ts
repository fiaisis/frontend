import { type ArrayValue } from '@h5web/shared/hdf5-models';
import { type DimensionMapping } from '@h5web/shared/vis-models';
import { describe, expect, test } from 'vitest';

import {
  AUTO_LIMITS,
  countWithin,
  cropToLimits,
  describeLimits,
  formatLimit,
  getBinCentres,
  getCropIndices,
  getExtent,
  getLimitsError,
  hasLimits,
  isOrdered,
  parseLimit,
} from './axisLimits';

import type { CropResult } from './axisLimits';

/** A 3x4 image, row-major: rows are K (0, 1, 2), columns are H (10, 20, 30, 40). */
const IMAGE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const DIMS = [3, 4];
const AXIS_VALUES = [
  [0, 1, 2],
  [10, 20, 30, 40],
];
const MAPPING: DimensionMapping = ['y', 'x'];

const describeCrop = (overrides: Partial<Parameters<typeof cropToLimits>[0]> = {}): CropResult<ArrayValue> =>
  cropToLimits({
    value: IMAGE,
    dims: DIMS,
    dimMapping: MAPPING,
    axisValues: AXIS_VALUES,
    ...overrides,
  });

describe('parseLimit', () => {
  test('reads a number, and treats an empty or auto field as automatic', () => {
    expect(parseLimit('42')).toBe(42);
    expect(parseLimit(' -2.5 ')).toBe(-2.5);
    expect(parseLimit('1e2')).toBe(100);
    expect(parseLimit('')).toBeNull();
    expect(parseLimit('  ')).toBeNull();
    expect(parseLimit('Auto')).toBeNull();
    expect(parseLimit('automatic')).toBeNull();
  });

  test('refuses anything that is not a finite number', () => {
    expect(parseLimit('bright pink')).toBeUndefined();
    expect(parseLimit('10..20')).toBeUndefined();
    expect(parseLimit('Infinity')).toBeUndefined();
  });
});

describe('formatLimit', () => {
  test('writes an automatic limit as an empty field', () => {
    expect(formatLimit(null)).toBe('');
    expect(formatLimit(-0.5)).toBe('-0.5');
  });
});

describe('hasLimits', () => {
  test('is only true when at least one end has been typed', () => {
    expect(hasLimits(undefined)).toBe(false);
    expect(hasLimits(AUTO_LIMITS)).toBe(false);
    expect(hasLimits({ min: null, max: 5 })).toBe(true);
  });
});

describe('getExtent', () => {
  test('ignores the order the axis is stored in', () => {
    expect(getExtent([10, 20, 30])).toEqual([10, 30]);
    expect(getExtent([30, 20, 10])).toEqual([10, 30]);
    expect(getExtent([])).toBeUndefined();
    expect(getExtent(undefined)).toBeUndefined();
  });
});

describe('countWithin', () => {
  test('counts the values between the limits, ignoring ends left to the data', () => {
    const values = [10, 20, 30, 40];
    expect(countWithin(values, { min: 20, max: 30 })).toBe(2);
    expect(countWithin(values, { min: 25, max: null })).toBe(2);
    expect(countWithin(values, AUTO_LIMITS)).toBe(4);
    expect(countWithin(values, { min: 100, max: null })).toBe(0);
  });
});

describe('getCropIndices', () => {
  test('leaves the axis alone when there is nothing to crop', () => {
    expect(getCropIndices([10, 20, 30], AUTO_LIMITS)).toBeUndefined();
    expect(getCropIndices([10, 20, 30], { min: 0, max: 100 })).toBeUndefined();
    expect(getCropIndices([10, 20, 30], { min: 50, max: 60 })).toBeUndefined();
  });

  test('finds the window of matching indices, in either axis order', () => {
    expect(getCropIndices([10, 20, 30, 40], { min: 20, max: 30 })).toEqual([1, 2]);
    expect(getCropIndices([40, 30, 20, 10], { min: 20, max: 30 })).toEqual([1, 2]);
  });

  test('crops a non-monotonic axis as one block, from the first to the last match', () => {
    // A wavelength scale runs down then up: the crop must stay rectangular.
    expect(getCropIndices([5, 1, 0, 2, 4, 6], { min: 0, max: 2 })).toEqual([1, 3]);
  });

  test('keeps an open end open', () => {
    expect(getCropIndices([10, 20, 30, 40], { min: 25, max: null })).toEqual([2, 3]);
    expect(getCropIndices([10, 20, 30, 40], { min: null, max: 25 })).toEqual([0, 1]);
  });
});

describe('getLimitsError', () => {
  const values = [10, 20, 30, 40];

  test('accepts limits that leave something to plot', () => {
    expect(getLimitsError('H', values, AUTO_LIMITS)).toBeUndefined();
    expect(getLimitsError('H', values, { min: 10, max: 40 })).toBeUndefined();
    expect(getLimitsError('H', values, { min: 15, max: null })).toBeUndefined();
  });

  test('refuses limits that cross over', () => {
    expect(getLimitsError('H', values, { min: 30, max: 30 })).toContain('lower limit must be less');
    expect(getLimitsError('H', values, { min: 40, max: 10 })).toContain('lower limit must be less');
  });

  test('says what the axis actually covers when the limits miss it', () => {
    expect(getLimitsError('H', values, { min: 100, max: 200 })).toContain('H has no values in that range');
    expect(getLimitsError('H', values, { min: 100, max: 200 })).toContain('runs from 10 to 40');
  });

  test('refuses a range that would leave a single pixel', () => {
    expect(getLimitsError('H', values, { min: 21, max: 31 })).toContain('only one value'); // only H = 30
  });
});

describe('cropToLimits', () => {
  test('returns the arrays it was given when nothing is cropped', () => {
    const cropped = describeCrop();

    expect(cropped.cropped).toBe(false);
    expect(cropped.value).toBe(IMAGE);
    expect(cropped.dims).toBe(DIMS);
    expect(cropped.axisValues).toBe(AXIS_VALUES);
  });

  test('crops the columns of the x axis, and its scale', () => {
    const cropped = describeCrop({ xLimits: { min: 20, max: 30 } });

    expect(cropped.cropped).toBe(true);
    expect(cropped.dims).toEqual([3, 2]);
    expect(Array.from(cropped.value)).toEqual([2, 3, 6, 7, 10, 11]);
    expect(cropped.axisValues[1]).toEqual([20, 30]);
    expect(cropped.axisValues[0]).toBe(AXIS_VALUES[0]); // the y scale is untouched
  });

  test('crops the rows of the y axis, and its scale', () => {
    const cropped = describeCrop({ yLimits: { min: 1, max: 2 } });

    expect(cropped.dims).toEqual([2, 4]);
    expect(Array.from(cropped.value)).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
    expect(cropped.axisValues[0]).toEqual([1, 2]);
  });

  test('crops both axes at once', () => {
    const cropped = describeCrop({ xLimits: { min: 20, max: 30 }, yLimits: { min: 1, max: 2 } });

    expect(cropped.dims).toEqual([2, 2]);
    expect(Array.from(cropped.value)).toEqual([6, 7, 10, 11]);
  });

  test('keeps the kind of array it was given', () => {
    const cropped = describeCrop({ value: Float64Array.from(IMAGE), xLimits: { min: 20, max: 30 } });

    expect(cropped.value).toBeInstanceOf(Float64Array);
    expect(Array.from(cropped.value)).toEqual([2, 3, 6, 7, 10, 11]);
  });

  test('follows the row-major order of a fetched slice, not the whole signal', () => {
    // A 4D signal (25x25x200x200) sliced to K (y) and H (x) arrives as 200x200 values, so the crop
    // works on the sliced dimensions: here a 2x3 slice of a 4D signal with the first dim sliced at 2.
    const cropped = cropToLimits({
      value: [1, 2, 3, 4, 5, 6],
      dims: [4, 2, 3],
      dimMapping: [2, 'y', 'x'],
      axisValues: [
        [0, 1, 2, 3],
        [0, 1],
        [100, 200, 300],
      ],
      xLimits: { min: 200, max: 300 },
    });

    expect(cropped.dims).toEqual([4, 2, 2]);
    expect(Array.from(cropped.value)).toEqual([2, 3, 5, 6]);
    expect(cropped.axisValues[2]).toEqual([200, 300]);
  });

  test('leaves an axis alone when its scale does not line up with it', () => {
    const cropped = describeCrop({
      // A 2D index scale: 12 values for a 4-wide axis, so it cannot be cropped by index.
      axisValues: [AXIS_VALUES[0], [10, 20, 30, 40, 10, 20, 30, 40, 10, 20, 30, 40]],
      xLimits: { min: 20, max: 30 },
    });

    expect(cropped.cropped).toBe(false);
  });

  test('leaves the signal alone when the plot has no x or y axis', () => {
    const cropped = describeCrop({ dimMapping: ['x', 1], xLimits: { min: 20, max: 30 } });

    expect(cropped.cropped).toBe(false);
  });

  test('refuses to crop down to a single column', () => {
    const cropped = describeCrop({ xLimits: { min: 21, max: 31 } }); // only H = 30 is inside

    expect(cropped.cropped).toBe(false);
  });

  test('crops an axis whose scale is stored as bin edges', () => {
    // Five edges bound four pixels whose centres are 10, 20, 30 and 40, so 12 to 32 takes the middle
    // two - and hands back the three edges that bound them, not two.
    const cropped = describeCrop({
      axisValues: [AXIS_VALUES[0], [5, 15, 25, 35, 45]],
      xLimits: { min: 12, max: 32 },
    });

    expect(cropped.cropped).toBe(true);
    expect(cropped.dims).toEqual([3, 2]);
    expect(cropped.axisValues[1]).toEqual([15, 25, 35]);
    expect(cropped.value).toEqual([2, 3, 6, 7, 10, 11]);
  });

  test('leaves an axis alone when its scale does not run in order', () => {
    // The live MERLIN polar axis wanders rather than climbing, so its first and last matching pixels
    // would say nothing about what lies between them.
    const cropped = describeCrop({
      axisValues: [AXIS_VALUES[0], [40, 10, 30, 20]],
      xLimits: { min: 20, max: 40 },
    });

    expect(cropped.cropped).toBe(false);
  });
});

describe('getBinCentres', () => {
  test('takes a scale of one value per pixel as it stands', () => {
    expect(getBinCentres([10, 20, 30], 3)).toEqual({ centres: [10, 20, 30], isEdge: false });
  });

  test('midpoints a scale stored as bin edges', () => {
    expect(getBinCentres([5, 15, 25, 35], 3)).toEqual({ centres: [10, 20, 30], isEdge: true });
  });

  test('refuses a scale that matches neither the pixels nor their edges', () => {
    expect(getBinCentres([10, 20], 4)).toBeUndefined();
    expect(getBinCentres([10, 20, 30, 40, 50, 60], 4)).toBeUndefined(); // a 2D scale, flattened
    expect(getBinCentres(undefined, 4)).toBeUndefined();
  });
});

describe('isOrdered', () => {
  test('accepts a scale that runs either way, or stands still', () => {
    expect(isOrdered([10, 20, 30])).toBe(true);
    expect(isOrdered([30, 20, 10])).toBe(true);
    expect(isOrdered([10, 10, 20])).toBe(true);
  });

  test('rejects a scale that turns back on itself', () => {
    expect(isOrdered([90, 95, 92, 99])).toBe(false);
    expect(isOrdered([1, 2, 2, 1])).toBe(false);
  });
});

describe('describeLimits', () => {
  const H = [10, 20, 30, 40];

  test('says how much of the axis is plotted, and asks for nothing', () => {
    expect(describeLimits('H (rtu)', H, AUTO_LIMITS, 4)).toEqual({
      canLimit: true,
      detail: '4 of 4 px, 10 to 40',
      reason: '',
    });
  });

  test('says which of the pixels are plotted once a window is set', () => {
    expect(describeLimits('H (rtu)', H, { min: 20, max: 30 }, 4)).toEqual({
      canLimit: true,
      detail: '2 of 4 px, 20 to 30',
      reason: '',
    });
  });

  test('understands a scale stored as bin edges', () => {
    expect(describeLimits('energy (meV)', [5, 15, 25, 35], { min: 12, max: 32 }, 3).detail).toBe('2 of 3 px, 20 to 30');
  });

  test('says so when the limits window nothing, as the crop leaves the axis alone', () => {
    expect(describeLimits('H (rtu)', H, { min: -100, max: 100 }, 4).detail).toBe('4 of 4 px, 10 to 40 (all)');
    expect(describeLimits('H (rtu)', H, { min: 21, max: 31 }, 4).detail).toBe('4 of 4 px, 10 to 40 (all)');
  });

  test('keeps the explanation for an axis that turns back on itself', () => {
    expect(describeLimits('polar', [90, 95, 92, 99], { min: 92, max: 95 }, 4)).toEqual({
      canLimit: false,
      detail: 'not in order',
      reason: 'polar does not run in order - its 4 values wander from 90 to 99 - so it has no window to take',
    });
  });

  test('keeps the explanation for an axis plotted by index', () => {
    expect(describeLimits('Row', undefined, { min: 1, max: 2 }, 4)).toEqual({
      canLimit: false,
      detail: 'index only',
      reason: 'Row has no scale of its own to limit - it is plotted by index',
    });
  });

  test('says a scale that does not line up with its pixels cannot be windowed', () => {
    // A 2D scale, which H5Web hands over as one long list for a 4-pixel axis.
    const status = describeLimits('H (rtu)', [10, 20, 30, 40, 10, 20, 30, 40], { min: 20, max: 30 }, 4);

    expect(status.canLimit).toBe(false);
    expect(status.detail).toBe('no scale');
    expect(status.reason).toContain('8 scale values for 4 pixels');
  });

  test('says a scale of nothing but NaNs cannot be windowed', () => {
    expect(describeLimits('H (rtu)', [NaN, NaN, NaN, NaN], { min: 20, max: 30 }, 4).reason).toContain(
      'not a plain list of numbers'
    );
  });
});
