import { describe, expect, it } from 'vitest';

import {
  STORED_MAX,
  STORED_MIN,
  boundToText,
  domainFraction,
  floatDomainToStored,
  floatToStored,
  formatDomainValue,
  formatWindowDomain,
  storedDomainToFloat,
  storedToFloat,
  windowDecimals,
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
  it('keeps three significant digits whatever the asset is measured in', () => {
    // Three significant digits rather than a fixed width: a photon-counting run and a reconstruction that
    // Mantid Imaging rescaled onto its storage dtype differ by four orders of magnitude, and no one width of
    // decimals describes both. The readout sits in a narrow column, which is what three digits are for.
    expect(formatDomainValue(1234.567)).toBe('1235');
    expect(formatDomainValue(65535)).toBe('65535');
    expect(formatDomainValue(999.9)).toBe('1000'); // three digits of 999.9 is 1.00e3, not a fourth digit
    expect(formatDomainValue(10)).toBe('10');
    expect(formatDomainValue(9.991)).toBe('9.99');
  });

  it('keeps three significant digits below one, where a fixed width printed zero', () => {
    // The regression. `IMAT00041047` has a window of -0.002343 to -0.001220 and every bound of it displayed as
    // "-0.00", in the readout, on the histogram axis, in the auto-fit reason - and in the number field, which
    // then offered "0" back as an edit that `clampWindow` accepted.
    expect(formatDomainValue(0.0013)).toBe('0.0013');
    expect(formatDomainValue(-0.00122029)).toBe('-0.00122');
    expect(formatDomainValue(-0.111247)).toBe('-0.111');
    expect(formatDomainValue(1.5e-5)).toBe('0.000015');
  });

  it('switches to exponentials rather than a column of zeros or an ocean of digits', () => {
    expect(formatDomainValue(1e-9)).toBe('1.00e-9');
    expect(formatDomainValue(2.5e9)).toBe('2.50e+9');
  });

  it('formats zero and a value it cannot place', () => {
    expect(formatDomainValue(0)).toBe('0');
    expect(formatDomainValue(NaN)).toBe('\u2013');
  });

  it('formats negatives at the same width as positives', () => {
    expect(formatDomainValue(-1234.567)).toBe('-1235');
    expect(formatDomainValue(-9.991)).toBe('-9.99');
    expect(formatDomainValue(-0.0013)).toBe('-0.0013');
  });
});

describe('windowDecimals', () => {
  it('resolves about four significant digits of the span, whatever size the span is', () => {
    expect(windowDecimals([-0.0111, 0.0157])).toBe(5); // span 0.027 - the rescaled reconstructions
    expect(windowDecimals([-0.114502, -0.107177])).toBe(6); // span 0.0073 - `IMAT00041014`
    expect(windowDecimals([0, 65535])).toBe(0); // a photon-counting asset wants no decimals at all
    expect(windowDecimals([5, 5])).toBe(2); // degenerate range: hold still rather than multiply digits
  });
});

describe('formatWindowDomain', () => {
  it('shows both bounds to the same decimals, because the pair is what gets read', () => {
    expect(formatWindowDomain([-0.002343, -0.00122])).toBe('-0.002343 to -0.001220');
    expect(formatWindowDomain([1200.4, 5200.9])).toBe('1200 to 5201');
  });
});

describe('boundToText', () => {
  it('round-trips through a number field, which Math.round did not', () => {
    // The bound goes into a `type="number"` field and comes back as text. `Math.round(-0.00122)` is `"-0"`, and
    // the committed value was whatever that parsed to - so displaying a window could destroy it.
    expect(boundToText(-0.00122029, 5)).toBe('-0.00122');
    expect(Number(boundToText(-0.00122029, 5))).toBeCloseTo(-0.00122, 8);
    expect(boundToText(65535, 0)).toBe('65535');
    expect(boundToText(NaN, 5)).toBe('');
  });
});

describe('the stored range', () => {
  it('is the whole of uint16, which the shader and the writer both assume', () => {
    expect([STORED_MIN, STORED_MAX]).toEqual([0, 65535]);
  });
});
