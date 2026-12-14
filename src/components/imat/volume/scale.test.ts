import { describe, expect, it } from 'vitest';

import {
  STORED_MAX,
  STORED_MIN,
  domainFraction,
  floatDomainToStored,
  floatToStored,
  formatDomainValue,
  storedDomainToFloat,
  storedToFloat,
} from './scale';

import type { VoxelScale } from './scale';

/**
 * The map between float units and stored voxels. A wrong value here does not crash anything, it draws a
 * volume that looks like a volume, so the arithmetic is pinned rather than trusted.
 */
const SCALE: VoxelScale = { offset: -1, factor: 0.002 };

describe('floatToStored and storedToFloat', () => {
  it('inverts to within one stored step', () => {
    for (const value of [-1, 0, 0.0037, 0.5, 12.25]) {
      expect(Math.abs(storedToFloat(floatToStored(value, SCALE), SCALE) - value)).toBeLessThan(SCALE.factor);
    }
  });

  it('maps the offset to zero and one factor above it to one', () => {
    expect(floatToStored(SCALE.offset, SCALE)).toBe(0);
    expect(floatToStored(SCALE.offset + SCALE.factor, SCALE)).toBeCloseTo(1, 10);
  });

  it('clips both ends rather than writing an out-of-range voxel', () => {
    // The texture is uint16, so an unclipped value wraps and paints a dark speck somewhere no one can
    // explain. The writer clips too; the viewer must not disagree with it.
    expect(floatToStored(-500, SCALE)).toBe(STORED_MIN);
    expect(floatToStored(500, SCALE)).toBe(STORED_MAX);
  });

  it('falls back to the stored minimum when the scale cannot divide', () => {
    for (const factor of [0, NaN, Infinity]) {
      expect(floatToStored(0.2, { offset: 0, factor })).toBe(STORED_MIN);
    }
  });
});

describe('domain conversion', () => {
  it('converts both ends through the same map, keeping the order', () => {
    const stored = floatDomainToStored([0.01, 0.02], SCALE);
    expect(stored[0]).toBeLessThan(stored[1]);
    expect(storedDomainToFloat(stored, SCALE)).toEqual([
      storedToFloat(stored[0], SCALE),
      storedToFloat(stored[1], SCALE),
    ]);
  });

  it('keeps a whole-range domain inside the stored range', () => {
    // Close to rather than equal to the range ends: the stored value is a float on its way into a uint16
    // array, where it lands on 65535 exactly.
    const stored = floatDomainToStored([SCALE.offset, SCALE.offset + SCALE.factor * 65535], SCALE);
    expect(stored[0]).toBeCloseTo(STORED_MIN, 6);
    expect(stored[1]).toBeCloseTo(STORED_MAX, 6);
  });
});

describe('domainFraction', () => {
  it('reports the ends and the middle', () => {
    expect(domainFraction(10, [10, 20])).toBe(0);
    expect(domainFraction(15, [10, 20])).toBe(0.5);
    expect(domainFraction(20, [10, 20])).toBe(1);
  });

  it('clamps a window outside the domain instead of a negative percentage', () => {
    expect(domainFraction(0, [10, 20])).toBe(0);
    expect(domainFraction(99, [10, 20])).toBe(1);
  });

  it('reports zero for a domain it cannot measure', () => {
    expect(domainFraction(10, [10, 10])).toBe(0);
    expect(domainFraction(10, [20, 10])).toBe(0);
  });

  it('reports zero rather than NaN for a value it cannot place', () => {
    // A degenerate window reaches here from the panel, and a NaN would be printed into the readout.
    expect(domainFraction(NaN, [10, 20])).toBe(0);
  });
});

describe('formatDomainValue', () => {
  it('keeps roughly three significant digits either side of the thresholds', () => {
    // The window readout sits in a narrow column, so precision is traded for width at fixed magnitudes.
    expect(formatDomainValue(1234.567)).toBe('1235');
    expect(formatDomainValue(999.9)).toBe('999.9');
    expect(formatDomainValue(10)).toBe('10.0');
    expect(formatDomainValue(9.991)).toBe('9.99');
    expect(formatDomainValue(0)).toBe('0.00');
  });

  it('formats negatives at the same width as positives', () => {
    expect(formatDomainValue(-1234.567)).toBe('-1235');
    expect(formatDomainValue(-9.991)).toBe('-9.99');
  });
});

describe('the stored range', () => {
  it('is the whole of uint16, which the shader and the writer both assume', () => {
    expect([STORED_MIN, STORED_MAX]).toEqual([0, 65535]);
  });
});
