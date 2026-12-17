/**
 * Shapes for the IMAT 3D preview asset written by autoreduction (`IMAT<run>_3d.nxs`).
 *
 * The asset is NeXus/HDF5, read through two serving paths: h5grove for metadata and small arrays, and
 * the plotting service's `/imat/volume` route for whole 3D datasets. Attribute names here match the
 * writer in autoreduction-scripts/IMAT/reduce.py; keep the two in step - a renamed attribute should fail
 * loudly in `parseVolumeMeta` rather than silently defaulting.
 */

import type { Domain } from '@h5web/shared/vis-models';

/** Datasets and groups inside the asset, as one place to change them. */
export const VOLUME_PATHS = {
  volume: '/entry/data/tomography',
  preview: '/entry/data/tomography_preview',
  histogram: '/entry/histogram',
  histogramCounts: '/entry/histogram/counts',
  histogramEdges: '/entry/histogram/edges',
  provenance: '/entry/provenance',
} as const;

/**
 * Network phases of loading an asset, in the order they happen.
 *
 * `upload` is not a network phase: the viewer reports it itself, after a level's bytes have arrived, so
 * that a slow texture upload is visible rather than looking like a stalled download.
 */
export type VolumePhase = 'discover' | 'metadata' | 'histogram' | 'preview' | 'volume' | 'upload';

/** Load order, which the progress display walks in both directions. */
export const VOLUME_PHASE_ORDER: VolumePhase[] = ['discover', 'metadata', 'histogram', 'preview', 'volume', 'upload'];

export const VOLUME_PHASE_LABELS: Record<VolumePhase, string> = {
  discover: 'Looking for the 3D preview',
  metadata: 'Reading preview details',
  histogram: 'Reading the intensity histogram',
  preview: 'Downloading the fast preview',
  volume: 'Downloading the full preview',
  upload: 'Preparing for display',
};

/** Worth saying out loud about phases that otherwise look like duplicated work. */
export const VOLUME_PHASE_HINTS: Partial<Record<VolumePhase, string>> = {
  preview: 'Low resolution, shown first so something appears',
  volume: 'Higher resolution, replaces the preview when it arrives',
};

export type VolumeProgress = {
  phase: VolumePhase;
  /**
   * Which request this belongs to - a dataset path, or a name for a non-byte phase. A phase can be several
   * requests (the mesh is three datasets), so progress is accounted per request, not per phase.
   */
  key: string;
  /** Bytes received, or 0 for an announcement of a size that has not started downloading yet. */
  loaded: number;
  /** `Content-Length` when one is known, otherwise null (an indeterminate request). */
  total: number | null;
  /**
   * Set once on the last event of a request. For byte transfers this is implied by `loaded >= total`; for the
   * metadata calls, which have no size to report, it is the only way to say the request is over without
   * pretending to know how big it was.
   */
  done?: boolean;
};

export type VolumeFailure =
  /** Not logged in, or the token was rejected. */
  | 'unauthorized'
  /** The user may not see this experiment, or the request could not be attributed to one. */
  | 'forbidden'
  /** This run has no 3D preview - ordinary for non-reconstructed runs and for old reductions. */
  | 'missing'
  /** Anything else: worth reporting, and worth retrying. */
  | 'error';

export class VolumeAssetError extends Error {
  readonly failure: VolumeFailure;

  constructor(failure: VolumeFailure, message: string) {
    super(message);
    this.name = 'VolumeAssetError';
    this.failure = failure;
  }
}

/**
 * Map an HTTP status onto the failure kinds the viewer has words for. Where a status means something
 * particular to one caller - `find_file` answers 400 for "no such file" - that reading stays with the caller.
 */
export function failureFromStatus(status: number | undefined): VolumeFailure {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'missing';
  return 'error';
}

export type VolumeMeta = {
  /** [nz, ny, nx] of the full level, in voxels. */
  shape: number[];
  /** [nz, ny, nx] of the preview level. */
  previewShape: number[];
  /** Voxel count of the source reconstruction, before the preview was downsampled. */
  sourceShape: number[];
  /** Per-axis integer strides used to reach the full level, for the "this is a preview" label. */
  downsample: number[];
  /** Per-axis integer strides used to reach the preview level. */
  previewDownsample: number[];
  /**
   * The map out of the file's own units: `reconstruction = scaleOffset + scaleFactor x file value`. Both are
   * shown in the run information list, because they are the only way back to the reconstruction's numbers.
   */
  scaleOffset: number;
  scaleFactor: number;
  /**
   * The writer's suggested window, already flipped for transmission-like data where needed. In the file's own
   * units, like every intensity the viewer holds: `loader.ts` converts on the way in and nothing does it again.
   */
  window: Domain;
  /** Data range of the asset, and the window's hard limit. File units. */
  dataDomain: Domain;
  /** True when bright stored values mean thin sample, so the viewer shades it the other way round. */
  invert: boolean;
  /** The value the reduction called the surrounding medium, in file units. */
  background: number;
  backgroundFraction: number;
  /** Percentiles over the asset, file units, for anything that wants a distribution rather than a range. */
  min: number;
  p01: number;
  p50: number;
  p99: number;
  max: number;
  voxelSizeUnits: string;
  /** Provenance, for the metadata strip: reconstruction algorithm and filter, among others. */
  algorithm: string | null;
  filterName: string | null;
  reconstructed: boolean;
  runNumber: number | null;
  sourceSlices: number | null;
  /**
   * Directory the projections were read from, when the asset says. It can name a different scan than the run
   * this preview is filed under, which is how a `Flat_After` job ends up holding a reconstruction of the
   * tomographic series whose normalisation it changed.
   */
  projectionsSource: string | null;
};

export type VolumeHistogram = {
  /** Bin edges, length `counts.length + 1`, in the file's own units - mapped in `loader.ts`. */
  edges: Float32Array;
  counts: Uint32Array;
};

/** Which of the two stored resolutions is on screen. */
export type LevelName = 'preview' | 'volume';

export type VolumeLevel = {
  shape: [number, number, number];
  /** Stored 16-bit values, C-ordered with x fastest - upload this to the GPU unchanged. */
  data: Uint16Array;
  /** Compressed bytes on the wire, which is what the progress bar counts. */
  bytes: number;
  /**
   * Uncompressed bytes, from `X-Volume-Bytes`. This is the figure worth quoting for the texture upload and
   * the GPU memory the level will occupy; the wire size is smaller because the transfer is gzipped.
   */
  uncompressedBytes: number;
};

export type VolumeAsset = {
  /** CEPH-relative path of the asset, for the metadata strip and for repeat requests. */
  file: string;
  meta: VolumeMeta;
  histogram: VolumeHistogram;
  /** The small level (<=128 per side) that gets something on screen first. */
  preview: VolumeLevel;
  /** The larger level, which replaces the preview once it arrives. */
  volume: VolumeLevel;
};
