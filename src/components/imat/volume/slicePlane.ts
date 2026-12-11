/**
 * Where the cut plane is, in every unit that matters.
 *
 * Four things want to know, and they want different numbers:
 *
 *   - the slider wants an **index** into the planes that actually exist (256 for the full preview of a
 *     2048-slice run, 128 for the quick one);
 *   - the shader wants a **texture coordinate** through the box, because that is how it addresses the volume;
 *   - the panel wants the **source slices** the plane was averaged from, because a reviewer cross-checks a
 *     feature against slice 1024 of the TIFF stack and the preview cannot tell them that on its own;
 *   - and the app wants a **fraction**, because that is the only representation that means the same physical
 *     plane before and after the viewer swaps between the two resolution levels.
 *
 * Everything here is pure so the arithmetic is testable without a GPU: an off-by-one in `sliceTextureZ` does
 * not crash anything, it quietly shows the slice next to the one the slider says.
 */

import type { Domain } from '@h5web/shared/vis-models';

/** Which side of the plane is thrown away. Names are from the point of view of the slice axis. */
export type SliceSide = 'above' | 'below';

/** How the plane turns values into colour: the intensity window, or the whole run. */
export type SliceRange = 'window' | 'full';

export type SourceRange = {
  /** First source slice averaged into this plane, 0-based. */
  first: number;
  /** Last source slice averaged into it, 0-based. May be closer than `first + stride` at the top. */
  last: number;
  /** How many source slices went into it, which is the stride except at that top block. */
  averaged: number;
  /** Total source slices in the run. */
  of: number;
};

/** Round to a plane that exists. Nothing here is allowed to produce an index the texture does not have. */
export function clampSliceIndex(index: number, count: number): number {
  if (!Number.isFinite(index) || count <= 0) return 0;
  return Math.min(Math.round(count) - 1, Math.max(0, Math.round(index)));
}

/**
 * Texture coordinate of the plane through the **centre** of a slice.
 *
 * Slice 0 of `nz` therefore sits at `0.5 / nz`, not at 0: texel centres are at half-integer coordinates, which
 * is the convention `storedAt` in the shader uses for both of its sampling modes. Putting the plane on the
 * voxel's lower edge instead would blend it with its neighbour at `smooth` quality and show a slice that is
 * not the one selected.
 */
export function sliceTextureZ(index: number, count: number): number {
  const planes = Math.max(1, Math.round(count));
  return (clampSliceIndex(index, planes) + 0.5) / planes;
}

/** Position through the volume as a fraction, which is what a level change can carry over. */
export function sliceFraction(index: number, count: number): number {
  return sliceTextureZ(index, count);
}

/** The plane closest to a fraction, in the units of whatever level is now on screen. */
export function sliceIndexFromFraction(fraction: number, count: number): number {
  if (!Number.isFinite(fraction)) return clampSliceIndex(0, count);
  return clampSliceIndex(fraction * Math.max(1, Math.round(count)) - 0.5, count);
}

/**
 * Which source slices became this plane.
 *
 * The writer downsamples by integer **block means** and drops the remainder rather than averaging a short
 * final block: a block averaging fewer voxels than its neighbours would sit slightly out of tonal step with
 * the planes either side of it, and the verifier reports the dropped tail instead of failing on it. For run
 * 40955 (1955 slices, stride 8) that is 244 planes covering 0-1951, with 1952-1954 in no plane at all.
 *
 * So `averaged` is the stride for every plane a real asset has, and the clamp is here for the case where a
 * caller hands over a stride that does not divide the slice count cleanly - which is the same arithmetic, and
 * should not quietly report slices that do not exist.
 */
export function sourceRange(index: number, stride: number, sourceCount: number): SourceRange {
  const step = Math.max(1, Math.round(stride));
  const total = Math.max(0, Math.round(sourceCount));
  const first = clampSliceIndex(index, Math.max(1, Math.ceil(total / step))) * step;
  const last = Math.min(total - 1, first + step - 1);
  return { first, last, averaged: Math.max(0, last - first + 1), of: total };
}

/**
 * One line saying what is on screen, in the units a reviewer thinks in.
 *
 * Slice numbers are 0-based, as they are in the 2D viewer and in `image_000000.tif`; a 1-based label here
 * would put this viewer a slice out of step with the stack it is a picture of.
 */
export function describeSlice(index: number, count: number, stride: number, sourceCount: number): string {
  const planes = Math.max(1, Math.round(count));
  const plane = clampSliceIndex(index, planes);
  if (sourceCount <= 0) return `slice ${plane} / ${planes}`;

  const range = sourceRange(plane, stride, sourceCount);
  if (range.averaged <= 1) return `slice ${plane} / ${planes} - source slice ${range.first} of ${range.of}`;
  return (
    `slice ${plane} / ${planes} - source slices ${range.first}-${range.last} of ${range.of}` +
    ` (block-mean of ${range.averaged})`
  );
}

/**
 * The visible sub-box along the slice axis once the plane has taken one half of it away.
 *
 * In texture coordinates, because that is what the shader's clip uniforms are. `above` is the default: with
 * the camera where `focus()` puts it, on the high-z side, throwing away the near half is what makes the plane
 * a cross-section you look *at* rather than a card you look through.
 */
export function clipForSlice(
  index: number,
  count: number,
  hidden: SliceSide
): { readonly min: number; readonly max: number } {
  const z = sliceTextureZ(index, count);
  return hidden === 'above' ? { min: 0, max: z } : { min: z, max: 1 };
}

/** Sentence for the slider's accessible name, where the abbreviated on-screen one would be ambiguous. */ export function describeSliceControl(
  index: number,
  count: number,
  stride: number,
  sourceCount: number,
  hidden: SliceSide
): string {
  const planes = Math.max(1, Math.round(count));
  const kept = hidden === 'above' ? 'below' : 'above';
  const detail = sourceCount > 0 ? `, ${describeSourcePart(sourceRange(index, stride, sourceCount))}` : '';
  return `Cut plane, slice ${clampSliceIndex(index, planes)} of ${planes - 1}${detail}. Showing material ${kept} it.`;
}

function describeSourcePart(range: SourceRange): string {
  if (range.averaged <= 0) return 'no source slices';
  if (range.averaged === 1) return `source slice ${range.first} of ${range.of}`;
  return `source slices ${range.first} to ${range.last} of ${range.of}, the mean of ${range.averaged}`;
}

/**
 * The value range the plane stretches across.
 *
 * `window` is the intensity window, so the slice and the volume agree about what counts as material - which is
 * the default, and the behaviour someone expects when they have just spent time setting that window.
 *
 * `full` is the whole stored range of the data, because that is the only thing "turn the window off" usefully
 * means here. Not 0..65535: an IMAT run occupies roughly 20000 to 40000 of the 16-bit span, so stretching it
 * across all of it draws a pale smear that looks like a broken viewer rather than an unwindowed slice. The
 * asset's own `min`/`max` are the honest full range, and the window still belongs to the volume either way.
 *
 * It also settles the holes: below the window the plane draws nothing at all, which is right when the window is
 * the point and wrong when the point is seeing the entire slice.
 */
export function sliceDisplayRange(mode: SliceRange, window: Domain, dataDomain: Domain): Domain {
  const source = mode === 'full' ? dataDomain : window;
  const low = Math.min(source[0], source[1]);
  const high = Math.max(source[0], source[1]);
  if (!(high > low)) return window;
  return [low, high];
}
