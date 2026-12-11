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

export function formatDomainValue(value: number): string {
  const magnitude = Math.abs(value);
  if (magnitude >= 1000) return value.toFixed(0);
  if (magnitude >= 10) return value.toFixed(1);
  return value.toFixed(2);
}
