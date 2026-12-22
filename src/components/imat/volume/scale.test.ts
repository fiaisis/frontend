import { describe, expect, it } from 'vitest';

import {
  boundToText,
  domainFraction,
  formatDomainValue,
  formatWindowDomain,
  physicalDomainToStored,
  physicalToStored,
  windowDecimals,
} from './scale';

import type { VoxelScale } from './scale';

/**
 * The map from the reconstruction's units to the file's own. A wrong value here does not crash anything: it
 * draws a volume that looks like a volume and prints a number that reads fine, so the arithmetic is pinned.
 */
const SCALE: VoxelScale = { offset: -1, factor: 0.002 };

describe('physicalToStored', () => {
  it('inverts the map the writer wrote', () => {
    // reconstruction = offset + factor x file value, so the file value is that quotient and nothing else.
    for (const value of [0, 1, 100, 20984, 65535]) {
      expect(physicalToStored(SCALE.offset + SCALE.factor * value, SCALE)).toBeCloseTo(value, 8);
    }
  });

  it('does not clip: a bound outside the file range stays where it is', () => {
    // Clamping belongs to a texture, where an out-of-range value has to be pulled back to something drawable.
    // Here it would move a window bound or a histogram edge and leave a plausible number behind.
    expect(physicalToStored(-500, SCALE)).toBeCloseTo((-500 - SCALE.offset) / SCALE.factor, 8);
    expect(physicalToStored(500, SCALE)).toBeCloseTo((500 - SCALE.offset) / SCALE.factor, 8);
  });

  it('leaves the value alone when the scale cannot divide', () => {
    // A float-stored asset carries no map at all. Answering 0 would invent a bound at the bottom of a range.
    for (const factor of [0, NaN, Infinity]) {
      expect(physicalToStored(0.2, { offset: 0, factor })).toBe(0.2);
    }
  });

  it('passes a value that is not a number through for the formatter to handle', () => {
    expect(Number.isNaN(physicalToStored(NaN, SCALE))).toBe(true);
  });
});

describe('physicalDomainToStored', () => {
  it('converts both ends through the same map, keeping the order', () => {
    const file = physicalDomainToStored([SCALE.offset, SCALE.offset + SCALE.factor * 65535], SCALE);
    expect(file[0]).toBeCloseTo(0, 8);
    expect(file[1]).toBeCloseTo(65535, 6);
    expect(file[0]).toBeLessThan(file[1]);
  });

  it('is what an unrescaled asset leaves untouched', () => {
    const identity: VoxelScale = { offset: 0, factor: 1 };
    expect(physicalDomainToStored([-0.9, 0.4], identity)).toEqual([-0.9, 0.4]);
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
