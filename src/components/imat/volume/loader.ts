/**
 * Loading an IMAT 3D preview asset into typed arrays.
 *
 * Two serving paths, chosen by size rather than by habit:
 *   - h5grove (`/attr`, `/meta`, `/data?format=bin`) for metadata and the few-kilobyte histogram, because
 *     it is already there, already permission-checked, and already what the NeXus viewer uses;
 *   - the plotting service's `/imat/volume` route for the whole 3D datasets, because it reads and compresses
 *     a dataset once per pod and answers with a real `Content-Length`, which is what makes the progress bar
 *     a fraction instead of a spinner.
 *
 * Order is deliberate: metadata and histogram first (small, and they drive the window panel), then the
 * preview level so something appears, then the full level, then the mesh. The mesh comes last on purpose —
 * waiting for it before drawing the volume would be the worst possible ordering.
 */

import { physicalDomainToStored, physicalToStored, type VoxelScale } from './scale';
import {
  VOLUME_PATHS,
  VolumeAssetError,
  failureFromStatus,
  type VolumeAsset,
  type VolumeHistogram,
  type LevelName,
  type VolumeLevel,
  type VolumeMeta,
  type VolumePhase,
  type VolumeProgress,
} from './types';
import { h5Api } from '../../../lib/api';

import type { Domain } from '@h5web/shared/vis-models';
import type { AxiosResponse } from 'axios';

/** Attribute bag as h5grove's `/attr` returns it: plain JSON values, not descriptors. */
type Attrs = Record<string, unknown>;
type MetaChildren = { children?: { name?: string; shape?: number[] | null }[] };
type Shape3 = [number, number, number];

export type LoadArgs = {
  /** CEPH-relative asset path, from `discoverVolumeAsset`. */
  file: string;
  onProgress?: (progress: VolumeProgress) => void;
  /**
   * Called as each resolution becomes available, before the load as a whole finishes.
   *
   * This is what the two levels are for: the preview is a 3 MB transfer and the full level is a 26 MB one, so
   * handing the small one over as soon as it lands puts a picture on screen roughly ten times sooner than
   * waiting for all of it.
   */
  onLevel?: (name: LevelName, level: VolumeLevel) => void;
  signal?: AbortSignal;
};

const LITTLE_ENDIAN = (() => {
  const buffer = new ArrayBuffer(2);
  new Uint16Array(buffer)[0] = 1;
  return new Uint8Array(buffer)[0] === 1;
})();

/** numpy dtype spellings accepted for each kind of typed array we build from a response. */
const DTYPE_NAMES: Record<'uint16' | 'float32' | 'uint32', string[]> = {
  uint16: ['uint16', 'u2'],
  float32: ['float32', 'f4'],
  uint32: ['uint32', 'u4'],
};

function numberAttr(attrs: Attrs, key: string, context: string): number {
  const value = Number(attrs[key]);
  if (Number.isFinite(value)) return value;
  // int8 flags arrive as numbers over JSON; a missing or non-numeric attribute is a contract break and is
  // reported rather than defaulted, because a wrong window or a silently-false invert is worse than an error.
  throw new VolumeAssetError('error', `${context} is missing a numeric "${key}"`);
}

function optionalNumberAttr(attrs: Attrs, key: string): number | null {
  const value = Number(attrs[key]);
  return Number.isFinite(value) ? value : null;
}

function shapeAttr(attrs: Attrs, key: string, context: string): number[] {
  const value = attrs[key];
  if (Array.isArray(value) && value.length > 0 && value.every((entry) => Number.isFinite(Number(entry)))) {
    return value.map((entry) => Number(entry));
  }
  throw new VolumeAssetError('error', `${context} has no usable "${key}"`);
}

function stringAttr(attrs: Attrs, key: string): string | null {
  const value = attrs[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

type NumericKind = 'uint16' | 'float32' | 'uint32';
type TypedArrayFor<K extends NumericKind> = K extends 'uint16'
  ? Uint16Array
  : K extends 'float32'
    ? Float32Array
    : Uint32Array;

function swapBytes(view: Uint16Array | Uint32Array, bytes: number): void {
  const raw = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  for (let i = 0; i < raw.length; i += bytes) {
    for (let lo = 0, hi = bytes - 1; lo < hi; lo += 1, hi -= 1) {
      const swap = raw[i + lo] as number;
      raw[i + lo] = raw[i + hi] as number;
      raw[i + hi] = swap;
    }
  }
}

/**
 * Convert fetched bytes to a typed array, refusing to guess about the dtype.
 *
 * The writer stores 16-bit volumes and 32-bit mesh data; a mismatch means the asset and the viewer
 * disagree about what is in the file, and silently reinterpreting the bytes would render a plausible
 * artefact instead of an error. Big-endian platforms are byte-swapped rather than assumed away.
 */
function toTypedArray<K extends NumericKind>(
  buffer: ArrayBuffer,
  kind: K,
  reportedDtype?: string | null
): TypedArrayFor<K> {
  const dtype = (reportedDtype ?? '').toLowerCase();
  if (dtype && !DTYPE_NAMES[kind].some((name) => dtype.includes(name))) {
    throw new VolumeAssetError('error', `expected a ${kind} dataset, the service reported ${reportedDtype}`);
  }
  const stride = kind === 'uint16' ? 2 : 4;
  if (buffer.byteLength % stride !== 0) {
    throw new VolumeAssetError('error', `truncated ${kind} payload (${buffer.byteLength} bytes)`);
  }
  const view: Uint16Array | Uint32Array | Float32Array =
    kind === 'float32'
      ? new Float32Array(buffer)
      : kind === 'uint32'
        ? new Uint32Array(buffer)
        : new Uint16Array(buffer);
  if (!LITTLE_ENDIAN && kind !== 'float32') swapBytes(view as Uint16Array | Uint32Array, stride);
  return view as TypedArrayFor<K>;
}

function assertNotCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
}

/**
 * Turn an HTTP failure into the kind the viewer can explain.
 *
 * Without this, a 403 from the volume route would look identical to a dropped connection, and the difference
 * between "you may not see this" and "try again" is the whole point of the state machine.
 */
async function explain<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    if (error instanceof VolumeAssetError) throw error;
    if ((error as Error)?.name === 'AbortError' || (error as Error)?.name === 'CanceledError') throw error;
    const status = (error as { response?: { status?: number } })?.response?.status;
    throw new VolumeAssetError(
      failureFromStatus(status),
      `The 3D preview request failed${status ? ` (${status})` : ''}`
    );
  }
}

async function getAttrs(file: string, path: string, signal?: AbortSignal): Promise<Attrs> {
  const response = await h5Api.get<Attrs>('/attr', { params: { file, path }, signal });
  return (response.data ?? {}) as Attrs;
}

async function getMetaChildren(file: string, path: string, signal?: AbortSignal): Promise<MetaChildren> {
  const response = await h5Api.get<MetaChildren>('/meta', { params: { file, path }, signal });
  return (response.data ?? {}) as MetaChildren;
}

async function getSmallBin(
  file: string,
  path: string,
  kind: 'float32' | 'uint32',
  signal?: AbortSignal
): Promise<Float32Array | Uint32Array> {
  const response = await h5Api.get<ArrayBuffer>('/data', {
    params: { file, path, format: 'bin' },
    responseType: 'arraybuffer',
    signal,
  });
  return toTypedArray(response.data, kind);
}

/** `response.headers` is an AxiosHeaders at runtime and a plain object in tests; accept both. */
function responseHeader(response: AxiosResponse<ArrayBuffer>, name: string): string | null {
  const headers = response.headers as unknown as { get?: (key: string) => string | undefined } & Record<string, string>;
  const viaGet = typeof headers?.get === 'function' ? headers.get(name) : undefined;
  if (viaGet) return viaGet;
  const key = Object.keys(headers ?? {}).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  return key ? (headers[key] as string) : null;
}

/** The datasets that make up the bulk of an asset, in the order they are downloaded. */
const BULK_DATASETS: { dataset: string; phase: VolumePhase; optional: boolean }[] = [
  { dataset: VOLUME_PATHS.preview, phase: 'preview', optional: false },
  { dataset: VOLUME_PATHS.volume, phase: 'volume', optional: false },
];

export type DeclaredSizes = {
  /** Wire size of each dataset that is actually there. */
  sizes: Map<string, number>;
  /** Datasets the service refused or could not find. */
  unavailable: string[];
};

/**
 * Ask how big each dataset is before downloading any of them.
 *
 * `/imat/volume` answers `HEAD` with a real `Content-Length` and no body, so five small requests buy a
 * progress bar whose denominator is right from the first byte instead of growing mid-download; they also
 * reveal whether the optional mesh exists, which saves asking for it three times and being refused.
 */
async function declareSizes(
  file: string,
  onProgress?: (progress: VolumeProgress) => void,
  signal?: AbortSignal
): Promise<DeclaredSizes> {
  const sizes = new Map<string, number>();
  const unavailable: string[] = [];

  const results = await Promise.all(
    BULK_DATASETS.map(async ({ dataset, phase, optional }) => {
      try {
        const response = await h5Api.head('/imat/volume', { params: { file, dataset }, signal });
        const length = Number(response.headers?.['content-length']);
        const total = Number.isFinite(length) && length > 0 ? length : null;
        if (total !== null) onProgress?.({ key: dataset, phase, loaded: 0, total });
        return { dataset, optional, total, refused: false };
      } catch (error) {
        if ((error as Error)?.name === 'AbortError' || (error as Error)?.name === 'CanceledError') throw error;
        return { dataset, optional, total: null, refused: true };
      }
    })
  );

  for (const { dataset, total, refused } of results) {
    if (refused) {
      unavailable.push(dataset);
      continue;
    }
    if (total !== null) sizes.set(dataset, total);
  }

  const missingMandatory = BULK_DATASETS.filter((entry) => !entry.optional && !sizes.has(entry.dataset)).map(
    (entry) => entry.dataset
  );
  if (missingMandatory.length > 0) {
    throw new VolumeAssetError('missing', `The 3D preview has no ${missingMandatory.join(' or ')}`);
  }

  return { sizes, unavailable };
}

/**
 * One whole dataset through `/imat/volume`, with byte progress.
 *
 * `file` is the parameter the plotting service's permission middleware reads to work out which experiment
 * is being asked for, so it has to stay called `file` and keep its `…/RB<id>/…` segment.
 */
async function getVolumeBlob(
  file: string,
  dataset: string,
  phase: VolumePhase,
  onProgress?: (progress: VolumeProgress) => void,
  signal?: AbortSignal
): Promise<AxiosResponse<ArrayBuffer>> {
  // Progress is counted in *transferred* bytes. The response is gzipped, so `response.data.byteLength` is
  // larger than the wire size and using it here would make the bar jump at the end of every request.
  let wireTotal: number | null = null;
  let wireLoaded = 0;

  const response = await h5Api.get<ArrayBuffer>('/imat/volume', {
    params: { file, dataset },
    responseType: 'arraybuffer',
    signal,
    onDownloadProgress: (event) => {
      if (event.total && event.total > 0) wireTotal = event.total;
      wireLoaded = event.loaded;
      onProgress?.({ key: dataset, phase, loaded: event.loaded, total: wireTotal });
    },
  });

  // Finish the request at its own full length: `total === loaded` is how the progress model recognises that
  // this part is done and starts the next one. Without a Content-Length the total stays unknown, and the
  // viewer shows an indeterminate bar rather than inventing one.
  onProgress?.({ key: dataset, phase, loaded: wireTotal ?? wireLoaded, total: wireTotal });
  return response;
}

function shapeFrom(meta: MetaChildren, name: string, dataset: string): Shape3 {
  const shape = (meta.children ?? []).find((entry) => entry.name === name)?.shape ?? null;
  if (!shape || shape.length !== 3 || shape.some((extent) => !Number.isFinite(extent) || extent < 1)) {
    throw new VolumeAssetError('error', `3D preview has no usable shape for ${dataset}`);
  }
  return [shape[0] as number, shape[1] as number, shape[2] as number];
}

/**
 * Turn the asset's attributes into the window, scale and provenance the viewer needs.
 *
 * Kept separate from the network work so the contract with `reduce.py` is testable on its own: renaming an
 * attribute there must fail here, in a message that names the attribute.
 *
 * This is also the one and only place the asset's units are converted. The attributes arrive in the
 * reconstruction's units and every one of them leaves here in the file's own units, which is what the 2D slice
 * viewer shows; nothing downstream converts again. `scale.ts` explains why a second conversion is invisible
 * rather than loud.
 */
export function parseVolumeMeta(
  volume: Attrs,
  preview: Attrs,
  provenance: Attrs,
  shapes: { volume: Shape3; preview: Shape3 }
): VolumeMeta {
  const context = 'the 3D preview volume';
  const offset = numberAttr(volume, 'scale_offset', context);
  const factor = numberAttr(volume, 'scale_factor', context);
  const scale: VoxelScale = { offset, factor };
  const min = physicalToStored(numberAttr(volume, 'min', context), scale);
  const max = physicalToStored(numberAttr(volume, 'max', context), scale);

  return {
    shape: shapes.volume,
    previewShape: shapes.preview,
    sourceShape: shapeAttr(volume, 'source_shape', context),
    downsample: shapeAttr(volume, 'downsample', context),
    previewDownsample: shapeAttr(preview, 'downsample', 'the 3D preview level'),
    scaleOffset: offset,
    scaleFactor: factor,
    window: physicalDomainToStored(
      [numberAttr(volume, 'window_low', context), numberAttr(volume, 'window_high', context)] as Domain,
      scale
    ),
    dataDomain: [min, max] as Domain,
    // int8 in the file, because HDF5 has no boolean and h5py writes Python bools as an enum.
    invert: numberAttr(volume, 'invert_density', context) !== 0,
    background: physicalToStored(numberAttr(volume, 'background', context), scale),
    backgroundFraction: numberAttr(volume, 'background_fraction', context),
    min,
    p01: physicalToStored(numberAttr(volume, 'p01', context), scale),
    p50: physicalToStored(numberAttr(volume, 'p50', context), scale),
    p99: physicalToStored(numberAttr(volume, 'p99', context), scale),
    max,
    voxelSizeUnits: stringAttr(volume, 'voxel_size_units') ?? 'unknown',
    algorithm: stringAttr(provenance, 'recon_algorithm'),
    filterName: stringAttr(provenance, 'recon_filter_name'),
    reconstructed: numberAttr(provenance, 'reconstructed', 'the 3D preview provenance') !== 0,
    runNumber: optionalNumberAttr(provenance, 'run_number'),
    sourceSlices: optionalNumberAttr(provenance, 'source_slices'),
    // The run a preview is filed under is not always the scan it reconstructed: a job is booked against the
    // newest run in the detection window, so a Flat_After can re-reconstruct the tomographic series beside it.
    projectionsSource: stringAttr(provenance, 'projections_source'),
  };
}

/**
 * Load an asset: metadata and histogram first, then the preview level, then the full level, then the mesh.
 *
 * @throws VolumeAssetError for anything the viewer should explain, and AbortError when `signal` fires.
 */
export async function loadVolumeAsset({ file, onProgress, onLevel, signal }: LoadArgs): Promise<VolumeAsset> {
  assertNotCancelled(signal);

  onProgress?.({ key: 'metadata', phase: 'metadata', loaded: 0, total: null });
  const [volumeAttrs, previewAttrs, provenance, dataMeta] = await explain(async () =>
    Promise.all([
      getAttrs(file, VOLUME_PATHS.volume, signal),
      getAttrs(file, VOLUME_PATHS.preview, signal),
      getAttrs(file, VOLUME_PATHS.provenance, signal),
      getMetaChildren(file, '/entry/data', signal),
    ])
  );
  assertNotCancelled(signal);
  onProgress?.({ key: 'metadata', phase: 'metadata', loaded: 1, total: null, done: true });

  const shapes = {
    volume: shapeFrom(dataMeta, 'tomography', VOLUME_PATHS.volume),
    preview: shapeFrom(dataMeta, 'tomography_preview', VOLUME_PATHS.preview),
  };
  const meta = parseVolumeMeta(volumeAttrs, previewAttrs, provenance, shapes);
  const scale: VoxelScale = { offset: meta.scaleOffset, factor: meta.scaleFactor };

  onProgress?.({ key: 'histogram', phase: 'histogram', loaded: 0, total: null });
  const [counts, edges] = await explain(async () =>
    Promise.all([
      getSmallBin(file, VOLUME_PATHS.histogramCounts, 'uint32', signal),
      getSmallBin(file, VOLUME_PATHS.histogramEdges, 'float32', signal),
    ])
  );
  assertNotCancelled(signal);
  onProgress?.({ key: 'histogram', phase: 'histogram', loaded: 1, total: null, done: true });
  // The edges arrive measured in the reconstruction's units - the asset's `edges` dataset runs from `min` to
  // `max` rather than over the integer range - so they are mapped here, with the counts left alone. A linear
  // map keeps the bins in order and their heights meaningful; the axis simply reads in file units too.
  const histogram: VolumeHistogram = {
    counts: counts as Uint32Array,
    edges: Float32Array.from(edges as Float32Array, (edge) => physicalToStored(edge, scale)),
  };

  // The announcement is the point of this call, not its return value: it puts every dataset's wire size into
  // the progress account before a single voxel byte is asked for, which is what lets the bar be a fraction
  // rather than a spinner.
  await explain(() => declareSizes(file, onProgress, signal));

  const previewResponse = await explain(() => getVolumeBlob(file, VOLUME_PATHS.preview, 'preview', onProgress, signal));
  const preview: VolumeLevel = {
    shape: shapes.preview,
    data: toTypedArray(previewResponse.data, 'uint16', responseHeader(previewResponse, 'x-volume-dtype')),
    bytes: previewResponse.data.byteLength,
    uncompressedBytes: Number(responseHeader(previewResponse, 'x-volume-bytes')) || previewResponse.data.byteLength,
  };
  onLevel?.('preview', preview);

  const volumeResponse = await explain(() => getVolumeBlob(file, VOLUME_PATHS.volume, 'volume', onProgress, signal));
  const volume: VolumeLevel = {
    shape: shapes.volume,
    data: toTypedArray(volumeResponse.data, 'uint16', responseHeader(volumeResponse, 'x-volume-dtype')),
    bytes: volumeResponse.data.byteLength,
    uncompressedBytes: Number(responseHeader(volumeResponse, 'x-volume-bytes')) || volumeResponse.data.byteLength,
  };
  onLevel?.('volume', volume);

  assertNotCancelled(signal);

  return { file, meta, histogram, preview, volume };
}
