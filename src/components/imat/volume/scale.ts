/**
 * Converting between the two unit systems an IMAT 3D preview is described in.
 *
 * The asset's *metadata* — window, percentiles, histogram edges, isosurface level — is in the float units of
 * the reconstruction, because that is what reduction measured and what the 2D slice viewer shows, and users
 * compare the two. The asset's *voxels* are 16-bit unsigned integers, because that is what fits in a texture
 * and what the shader windows. Reduction stores the linear map between them as `scale_offset` and
 * `scale_factor`, the same map Mantid Imaging applies when it writes the TIFF slices.
 *
 * So every number that reaches the shader goes through here, and every number shown to a user stays in float
 * units. Getting this wrong does not crash anything: it shows a volume that looks like a volume.
 */

import type { Domain } from '@h5web/shared/vis-models';

/** The stored range is the whole of uint16; the writer clips to it. */
export const STORED_MIN = 0;
export const STORED_MAX = 65535;

export type VoxelScale = {
  offset: number;
  factor: number;
};

export function floatToStored(value: number, scale: VoxelScale): number {
  if (!Number.isFinite(scale.factor) || scale.factor === 0) return STORED_MIN;
  return Math.min(STORED_MAX, Math.max(STORED_MIN, (value - scale.offset) / scale.factor));
}

export function storedToFloat(value: number, scale: VoxelScale): number {
  return value * scale.factor + scale.offset;
}

export function floatDomainToStored(domain: Domain, scale: VoxelScale): Domain {
  return [floatToStored(domain[0], scale), floatToStored(domain[1], scale)];
}

export function storedDomainToFloat(domain: Domain, scale: VoxelScale): Domain {
  return [storedToFloat(domain[0], scale), storedToFloat(domain[1], scale)];
}

/** Where a value sits inside a domain, as 0..1, for the "window at 42 % of range" readout. */
export function domainFraction(value: number, domain: Domain): number {
  const span = domain[1] - domain[0];
  if (!Number.isFinite(value) || !Number.isFinite(span) || span <= 0) return 0;
  return Math.min(1, Math.max(0, (value - domain[0]) / span));
}

/** Digits kept when a single value from an asset is printed. */
const SIGNIFICANT_DIGITS = 3;

/** Beyond this many decimals the number is being described rather than read, so the text stops growing. */
const MAX_DECIMALS = 10;

/**
 * Fixed-point text for a value from an asset, whatever units the reconstruction was written in.
 *
 * Assets do not agree on size. A photon-counting run carries values in the thousands. Mantid Imaging rescales
 * a reconstruction onto its storage dtype on the way out - `image.json` records the offset and slope, and the
 * writer carries them into the asset - which leaves the same volume sitting between -0.009 and +0.014. A fixed
 * number of decimals is right for the first and prints the second as a column of zeros, so the decimals follow
 * the value: three significant digits, in fixed notation between 1e-7 and 1e9, and exponential beyond that,
 * where fixed notation costs more characters than the number is worth.
 */
export function formatDomainValue(value: number): string {
  if (!Number.isFinite(value)) return '\u2013';
  if (value === 0) return '0';
  const magnitude = Math.abs(value);
  if (magnitude < 1e-7 || magnitude >= 1e9) return value.toExponential(2);
  const decimals = Math.max(0, SIGNIFICANT_DIGITS - 1 - Math.floor(Math.log10(magnitude)));
  const text = value.toFixed(Math.min(decimals, MAX_DECIMALS));
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
}

/**
 * Decimals that resolve a window well: about four significant digits across its span, whatever the span is.
 *
 * Both bounds share the answer deliberately. `[-0.00234, -0.0012]` reads as two unrelated numbers; the pair is
 * what is being compared, so both are shown to the same precision.
 *
 * :param domain: the data range the window is drawn inside, not the window itself, so that editing one bound
 *   does not rescale the text of the other
 */
export function windowDecimals(domain: Domain): number {
  const span = domain[1] - domain[0];
  if (!Number.isFinite(span) || span <= 0) return 2;
  return Math.min(MAX_DECIMALS, Math.max(0, Math.ceil(-Math.log10(span)) + 3));
}

/** A window as text, both bounds aligned to the same decimals. */
export function formatWindowDomain(domain: Domain): string {
  const decimals = windowDecimals(domain);
  return `${domain[0].toFixed(decimals)} to ${domain[1].toFixed(decimals)}`;
}

/**
 * A bound as text that a `type="number"` field accepts and hands back unchanged.
 *
 * Not `formatDomainValue`, which is for reading and may answer in exponential notation or with a dash. And not
 * `Math.round`, which is what the window fields used to say: on an asset whose window sits at -0.0013 that
 * produced the string `"0"`, the field offered it back as a new bound, and `clampWindow` accepted it.
 */
export function boundToText(value: number, decimals: number): string {
  return Number.isFinite(value) ? String(Number(value.toFixed(Math.min(decimals, 12)))) : '';
}
