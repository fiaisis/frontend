import { describe, expect, test } from 'vitest';

import {
  clampSliceIndex,
  clipForSlice,
  describeSlice,
  describeSliceControl,
  sliceDisplayRange,
  sliceFraction,
  sliceIndexFromFraction,
  sliceTextureZ,
  sourceRange,
} from './slicePlane';

/** The real pair from run 40959: 2048 source slices, 256 planes, 128 for the quick level. */
const SOURCE_SLICES = 2048;
const FULL_PLANES = 256;
const FULL_STRIDE = 8;
const QUICK_PLANES = 128;
const QUICK_STRIDE = 16;

describe('clampSliceIndex', () => {
  test('keeps the index inside the planes that exist', () => {
    expect(clampSliceIndex(-4, 256)).toBe(0);
    expect(clampSliceIndex(255, 256)).toBe(255);
    expect(clampSliceIndex(256, 256)).toBe(255);
    expect(clampSliceIndex(9999, 256)).toBe(255);
  });

  test('rounds, and refuses to invent a plane for nonsense', () => {
    expect(clampSliceIndex(10.6, 256)).toBe(11);
    expect(clampSliceIndex(Number.NaN, 256)).toBe(0);
    expect(clampSliceIndex(3, 0)).toBe(0);
  });
});

describe('sliceTextureZ', () => {
  test('sits on the voxel centre, not on its lower edge', () => {
    // Half a texel off is the difference between showing slice 0 and showing a blend of slices 0 and 1.
    expect(sliceTextureZ(0, 4)).toBeCloseTo(0.125, 10);
    expect(sliceTextureZ(3, 4)).toBeCloseTo(0.875, 10);
    expect(sliceTextureZ(1, 256)).toBeCloseTo(1.5 / 256, 10);
  });

  test('never reaches the outside of the volume, and never goes backwards', () => {
    let previous = 0;
    for (let index = 0; index < FULL_PLANES; index += 1) {
      const z = sliceTextureZ(index, FULL_PLANES);
      expect(z).toBeGreaterThan(previous);
      expect(z).toBeGreaterThan(0);
      expect(z).toBeLessThan(1);
      previous = z;
    }
  });
});

describe('carrying a plane between resolution levels', () => {
  test('every index survives the round trip exactly', () => {
    for (const planes of [QUICK_PLANES, FULL_PLANES]) {
      for (let index = 0; index < planes; index += 1) {
        expect(sliceIndexFromFraction(sliceFraction(index, planes), planes)).toBe(index);
      }
    }
  });

  test('the same fraction means the same place in the model on either level', () => {
    for (let index = 0; index < QUICK_PLANES; index += 1) {
      const fraction = sliceFraction(index, QUICK_PLANES);
      const fine = sliceIndexFromFraction(fraction, FULL_PLANES);
      // Within half a fine plane of where it started: the plane may snap, but it cannot drift.
      expect(Math.abs(sliceTextureZ(fine, FULL_PLANES) - fraction)).toBeLessThanOrEqual(0.5 / FULL_PLANES + 1e-9);
    }
  });

  test('nonsense fractions land somewhere sensible rather than at NaN', () => {
    expect(sliceIndexFromFraction(Number.NaN, FULL_PLANES)).toBe(0);
    expect(sliceIndexFromFraction(-1, FULL_PLANES)).toBe(0);
    expect(sliceIndexFromFraction(4, FULL_PLANES)).toBe(FULL_PLANES - 1);
  });
});

describe('sourceRange', () => {
  test('names the source slices a plane was averaged from', () => {
    expect(sourceRange(0, FULL_STRIDE, SOURCE_SLICES)).toEqual({ first: 0, last: 7, averaged: 8, of: 2048 });
    expect(sourceRange(128, FULL_STRIDE, SOURCE_SLICES)).toEqual({
      first: 1024,
      last: 1031,
      averaged: 8,
      of: 2048,
    });
    expect(sourceRange(255, FULL_STRIDE, SOURCE_SLICES)).toEqual({
      first: 2040,
      last: 2047,
      averaged: 8,
      of: 2048,
    });
  });

  test('the quick level says the wider truth about itself', () => {
    // Same place in the model, different answer: 128 planes are block-means of sixteen slices, not eight, and
    // a label that forgot which level is on screen would overstate what the viewer is showing.
    expect(sourceRange(64, QUICK_STRIDE, SOURCE_SLICES)).toEqual({
      first: 1024,
      last: 1039,
      averaged: 16,
      of: 2048,
    });
    expect(sourceRange(127, QUICK_STRIDE, SOURCE_SLICES)).toEqual({
      first: 2032,
      last: 2047,
      averaged: 16,
      of: 2048,
    });
    expect(sourceRange(128, QUICK_STRIDE, SOURCE_SLICES)).toEqual({
      first: 2032,
      last: 2047,
      averaged: 16,
      of: 2048,
    });
  });

  test('a stride that does not divide the run stops at the last real slice', () => {
    expect(sourceRange(243, 8, 1955)).toEqual({ first: 1944, last: 1951, averaged: 8, of: 1955 });
    expect(sourceRange(3, 5, 16)).toEqual({ first: 15, last: 15, averaged: 1, of: 16 });
  });

  test('reports no source at all rather than a negative count', () => {
    expect(sourceRange(0, 8, 0)).toEqual({ first: 0, last: -1, averaged: 0, of: 0 });
  });
});

describe('describeSlice', () => {
  test('gives the plane number and the source slices it stands for', () => {
    expect(describeSlice(128, FULL_PLANES, FULL_STRIDE, SOURCE_SLICES)).toBe(
      'slice 128 / 256 - source slices 1024-1031 of 2048 (block-mean of 8)'
    );
  });

  test('says slice, not block-mean, when a plane is a real single slice', () => {
    expect(describeSlice(4, 16, 1, 16)).toBe('slice 4 / 16 - source slice 4 of 16');
  });

  test('falls back to the plane number when the run size is unknown', () => {
    expect(describeSlice(9, 256, 8, 0)).toBe('slice 9 / 256');
  });
});

describe('sliceDisplayRange', () => {
  test('uses the intensity window when told to, so slice and volume agree about what is material', () => {
    expect(sliceDisplayRange('window', [30500, 30900], [30000, 31000])).toEqual([30500, 30900]);
  });

  test("uses the run's own range when the window is off, not the whole 16-bit span", () => {
    // 0..65535 is what "no window" literally means for a uint16 asset, and it would draw a pale smear: these
    // runs occupy roughly 20000..40000. The asset's min/max is the range that actually shows the slice.
    expect(sliceDisplayRange('full', [30500, 30900], [30000, 31000])).toEqual([30000, 31000]);
  });

  test('orders whichever way round the bounds arrived, because a dragged window can be upside down', () => {
    expect(sliceDisplayRange('window', [30900, 30500], [31000, 30000])).toEqual([30500, 30900]);
    expect(sliceDisplayRange('full', [30500, 30900], [31000, 30000])).toEqual([30000, 31000]);
  });

  test('falls back to the window when the data range is a single value, rather than a span of zero', () => {
    expect(sliceDisplayRange('full', [30500, 30900], [31000, 31000])).toEqual([30500, 30900]);
  });
});

describe('clipForSlice', () => {
  test('hides the near half by default, which is what makes it a cross-section', () => {
    const z = sliceTextureZ(128, FULL_PLANES);
    expect(clipForSlice(128, FULL_PLANES, 'above')).toEqual({ min: 0, max: z });
  });

  test('flipping keeps the other half, and the two together are the whole volume', () => {
    const above = clipForSlice(128, FULL_PLANES, 'above');
    const below = clipForSlice(128, FULL_PLANES, 'below');
    expect(below).toEqual({ min: above.max, max: 1 });
    expect(above.min).toBe(0);
  });
});

describe('describeSliceControl', () => {
  test('says which side is being shown, since the buttons do not', () => {
    const text = describeSliceControl(64, FULL_PLANES, FULL_STRIDE, SOURCE_SLICES, 'above');
    expect(text).toContain('slice 64 of 255');
    expect(text).toContain('source slices 512 to 519 of 2048, the mean of 8');
    expect(text).toContain('Showing material below it.');
    expect(describeSliceControl(64, FULL_PLANES, FULL_STRIDE, SOURCE_SLICES, 'below')).toContain(
      'Showing material above it.'
    );
  });

  test('still reads properly when there is no source information', () => {
    expect(describeSliceControl(0, 8, 1, 0, 'above')).toBe('Cut plane, slice 0 of 7. Showing material below it.');
  });
});
