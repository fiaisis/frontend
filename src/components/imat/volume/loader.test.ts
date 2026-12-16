import { beforeEach, describe, expect, test, vi } from 'vitest';

import { loadVolumeAsset, parseVolumeMeta } from './loader';
import { VOLUME_PATHS, VolumeAssetError } from './types';
import { h5Api } from '../../../lib/api';

vi.mock('../../../lib/api', () => ({
  h5Api: { get: vi.fn(), head: vi.fn() },
}));

const get = vi.mocked(h5Api.get);
const head = vi.mocked(h5Api.head);
const ASSET = 'IMAT/RBNumber/RB2620013/autoreduced/run-40959/IMAT00040959_3d.nxs';

/**
 * A rescaled asset's attributes. They are written in the reconstruction's units, which is what the scale pair
 * is for: here the reconstruction's value is `1000 + 0.5 x file value`, so a window of 11000 to 21000 in the
 * reconstruction is 20000 to 40000 in the file, and the assertions below are written in the file's units.
 */
const VOLUME_ATTRS: Record<string, unknown> = {
  source_shape: [2048, 756, 756],
  downsample: [8, 3, 3],
  scale_offset: 1000,
  scale_factor: 0.5,
  window_low: 11000,
  window_high: 21000,
  invert_density: 1,
  background: 11000,
  background_fraction: 0.515,
  min: 1000,
  max: 33767.5,
  p01: 10500,
  p50: 11000,
  p99: 21500,
  voxel_size_units: 'unknown',
};

const PREVIEW_ATTRS: Record<string, unknown> = { downsample: [16, 6, 6], scale_offset: 30013, scale_factor: 0.487 };
const PROVENANCE_ATTRS: Record<string, unknown> = {
  reconstructed: 1,
  run_number: 40959,
  source_slices: 2048,
  recon_algorithm: 'FBP_CUDA',
  recon_filter_name: 'ram-lak',
  // A job is booked against the newest run in its detection window, so the projections can belong to another
  // scan than the run this preview is filed under. Read through rather than inferred from the run's title.
  projections_source: '/imat/RB2620013/Scan_2~1-2/Tomo',
};
const DATA_META = {
  children: [
    { name: 'tomography', shape: [2, 2, 2] },
    { name: 'tomography_preview', shape: [2, 2, 2] },
    // Assets written before the isosurface was dropped still carry this group on the mount. The loader has to
    // walk past it, so it stays in the fixture.
    { name: 'surface', shape: null },
  ],
};

/** An axios-shaped failure: the loader reads `error.response.status`. */
function httpError(status: number): Error {
  return Object.assign(new Error(`Request failed with status ${status}`), { response: { status } });
}

/** Eight stored voxels, so byte order and element order are both visible in the assertions. */
const VOLUME_VALUES = [10, 20, 30, 40, 50, 60, 70, 80];

function buffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function uint16Buffer(values: number[]): ArrayBuffer {
  const view = new Uint16Array(values);
  return buffer(new Uint8Array(view.buffer));
}

type MockOptions = {
  volumeDtype?: string;
  volumeAttrs?: Record<string, unknown>;
  failVolumeWith?: number;
  progressBytes?: number[];
  /** Overrides the full level's shape, to check what the loader refuses to hand on. */
  volumeShape?: number[] | null;
};

/** axios hands the mock the request config; these two fields are all the loader uses. */
type MockConfig = {
  params?: Record<string, string>;
  onDownloadProgress?: (event: { loaded: number; total?: number }) => void;
};
const paramsOf = (config: unknown): Record<string, string> => (config as MockConfig | undefined)?.params ?? {};
const onProgressOf = (config: unknown): ((event: { loaded: number; total?: number }) => void) | undefined =>
  (config as MockConfig | undefined)?.onDownloadProgress;

function mockResponses(options: MockOptions = {}): void {
  get.mockImplementation(async (url: string, config?: unknown) => {
    const params = paramsOf(config);

    if (url === '/attr') {
      if (params.path === VOLUME_PATHS.volume) return { data: options.volumeAttrs ?? VOLUME_ATTRS };
      if (params.path === VOLUME_PATHS.preview) return { data: PREVIEW_ATTRS };
      if (params.path === VOLUME_PATHS.provenance) return { data: PROVENANCE_ATTRS };
      return { data: {} };
    }

    if (url === '/meta') {
      if (options.volumeShape === undefined) return { data: DATA_META };
      return {
        data: {
          children: DATA_META.children.map((child) =>
            child.name === 'tomography' ? { ...child, shape: options.volumeShape } : child
          ),
        },
      };
    }

    if (url === '/data') {
      if (params.path === VOLUME_PATHS.histogramCounts) {
        const counts = new Uint32Array([7, 3]);
        return { data: buffer(new Uint8Array(counts.buffer)) };
      }
      const edges = new Float32Array([1000, 17383.75, 33767.5]);
      return { data: buffer(new Uint8Array(edges.buffer)) };
    }

    if (url === '/imat/volume') {
      // Recorded so the test can assert what was requested and in what order.
      calls.push(params.dataset as string);
      (options.progressBytes ?? []).forEach((loaded) =>
        onProgressOf(config)?.({ loaded, total: VOLUME_VALUES.length * 2 })
      );
      if (params.dataset === VOLUME_PATHS.volume && options.failVolumeWith) {
        throw httpError(options.failVolumeWith);
      }
      return {
        data: uint16Buffer(VOLUME_VALUES),
        headers: {
          'x-volume-dtype': options.volumeDtype ?? 'uint16',
          'x-volume-bytes': String(VOLUME_VALUES.length * 2),
        },
      };
    }

    throw new Error(`unexpected request: ${url}`);
  });
}

let calls: string[];
let phases: string[];

/** The loader asks for sizes with HEAD before it downloads; sizes are per dataset. */
function mockHead(options: { without?: string[]; noLength?: boolean } = {}): void {
  head.mockImplementation(async (url: string, config?: unknown) => {
    const dataset = paramsOf(config).dataset as string;
    calls.push(dataset);
    if (options.without?.includes(dataset)) throw httpError(404);
    return { status: 200, headers: options.noLength ? {} : { 'content-length': '16' } };
  });
}

beforeEach(() => {
  get.mockReset();
  head.mockReset();
  calls = [];
  phases = [];
});

describe('loadVolumeAsset', () => {
  test('refuses a level that is not three-dimensional', async () => {
    // The shader indexes three extents, and the volume route refuses these datasets as well. Checking here
    // too is what turns the failure into a message naming the dataset rather than a renderer that reads
    // past the end of a buffer.
    for (const shape of [[756, 756], [2, 2, 2, 2], [2, 0, 2], null]) {
      mockResponses({ volumeShape: shape });
      mockHead();

      const error = await loadVolumeAsset({ file: ASSET }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(VolumeAssetError);
      expect((error as VolumeAssetError).failure).toBe('error');
      expect((error as VolumeAssetError).message).toMatch(/tomography/);
    }
  });
  test('returns typed levels, the stored window and provenance', async () => {
    mockResponses();
    mockHead();

    const asset = await loadVolumeAsset({ file: ASSET });

    expect(asset.file).toBe(ASSET);
    expect(Array.from(asset.preview.data)).toEqual(VOLUME_VALUES);
    expect(asset.preview.shape).toEqual([2, 2, 2]);
    expect(asset.preview.data).toBeInstanceOf(Uint16Array);
    expect(asset.volume.uncompressedBytes).toBe(VOLUME_VALUES.length * 2);
    expect(asset.meta.invert).toBe(true); // int8 1 in the file, read as "not zero"
    expect(asset.meta.window).toEqual([20000, 40000]);
    expect(asset.meta.dataDomain).toEqual([0, 65535]);
    expect(asset.meta.downsample).toEqual([8, 3, 3]);
    expect(asset.meta.previewDownsample).toEqual([16, 6, 6]);
    expect(asset.meta.algorithm).toBe('FBP_CUDA');
    expect(asset.meta.filterName).toBe('ram-lak');
    expect(asset.meta.projectionsSource).toBe('/imat/RB2620013/Scan_2~1-2/Tomo');
    expect(asset.meta.sourceSlices).toBe(2048);
    expect(Array.from(asset.histogram.counts)).toEqual([7, 3]);
    expect(asset.histogram.counts).toBeInstanceOf(Uint32Array);
    expect(Array.from(asset.histogram.edges)).toEqual([0, 32767.5, 65535]);
  });

  test('asks for the small level before the big one', async () => {
    mockResponses();
    mockHead();

    await loadVolumeAsset({ file: ASSET, onProgress: (p) => phases.push(p.phase) });

    expect(calls.indexOf(VOLUME_PATHS.preview)).toBeLessThan(calls.indexOf(VOLUME_PATHS.volume));
    // Each level is announced with a HEAD before it is fetched, so the pairs are (HEAD, GET) in load order.
    expect(calls).toEqual([VOLUME_PATHS.preview, VOLUME_PATHS.volume, VOLUME_PATHS.preview, VOLUME_PATHS.volume]);
    // Progress must reach the "loading preview" phase before the full volume, which is what the bar says.
    expect(phases.indexOf('preview')).toBeLessThan(phases.indexOf('volume'));
    expect(phases[phases.length - 1]).toBe('volume');
  });

  test('sends the asset path as `file`, which is what the service permission middleware reads', async () => {
    mockResponses();
    mockHead();

    await loadVolumeAsset({ file: ASSET });

    const volumeRequests = get.mock.calls.filter(([url]) => url === '/imat/volume');
    expect(volumeRequests.length).toBeGreaterThan(0);
    volumeRequests.forEach(([, config]) => {
      expect((config as { params: Record<string, string> }).params.file).toBe(ASSET);
      // The RB segment has to survive, or the request cannot be attributed to an experiment.
      expect((config as { params: Record<string, string> }).params.file).toContain('/RB2620013/');
    });
  });

  test('reports byte progress against the compressed length', async () => {
    mockResponses({ progressBytes: [4, 12] });
    mockHead();
    const seen: { phase: string; loaded: number; total: number | null }[] = [];

    await loadVolumeAsset({
      file: ASSET,
      onProgress: (p) => seen.push({ phase: p.phase, loaded: p.loaded, total: p.total }),
    });

    // The bar is a fraction, not a spinner: partial progress, then the phase finishing at its own length.
    const previewEvents = seen.filter((event) => event.phase === 'preview');
    // The first event is the HEAD announcement, which is how the total is known before the first byte.
    expect(previewEvents.map((event) => [event.loaded, event.total])).toEqual([
      [0, 16],
      [4, 16],
      [12, 16],
      [16, 16],
    ]);
    expect(seen[0]).toMatchObject({ phase: 'metadata' });
    expect(seen[seen.length - 1]).toMatchObject({ phase: 'volume' });
  });

  test('walks past the mesh an older asset still carries', async () => {
    mockResponses();
    mockHead();

    const asset = await loadVolumeAsset({ file: ASSET });

    // Isosurfaces have left the format, but assets written while it had them are on the mount, and a viewer
    // that insisted on the newest layout would refuse to open any of them.
    expect(Array.from(asset.volume.data)).toEqual(VOLUME_VALUES);
    expect(
      get.mock.calls.filter(
        ([url, config]) =>
          url === '/imat/volume' && (config as { params: { dataset: string } }).params.dataset.includes('surface')
      )
    ).toHaveLength(0);
  });

  test('a refused volume is reported as forbidden, not as a broken connection', async () => {
    mockResponses({ failVolumeWith: 403 });
    mockHead();

    const error = await loadVolumeAsset({ file: ASSET }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(VolumeAssetError);
    expect((error as VolumeAssetError).failure).toBe('forbidden');
  });

  test('refuses to reinterpret a dataset that is not 16-bit', async () => {
    mockResponses({ volumeDtype: 'float32' });
    mockHead();

    await expect(loadVolumeAsset({ file: ASSET })).rejects.toThrow(/float32/);
  });

  test('names the attribute when the asset does not match the expected format', async () => {
    const broken = { ...VOLUME_ATTRS } as Record<string, unknown>;
    delete broken.window_low;
    mockResponses({ volumeAttrs: broken });
    mockHead();

    await expect(loadVolumeAsset({ file: ASSET })).rejects.toThrow(/window_low/);
  });

  test('does nothing when the signal is already aborted', async () => {
    mockResponses();
    mockHead();
    const controller = new AbortController();
    controller.abort();

    await expect(loadVolumeAsset({ file: ASSET, signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(get).not.toHaveBeenCalled();
  });

  test('asks for sizes before it downloads, so the bar knows the total up front', async () => {
    mockResponses();
    mockHead();

    await loadVolumeAsset({ file: ASSET });

    expect(head).toHaveBeenCalledTimes(2);
    // Sizes arrive before the first byte of voxel data.
    const firstHead = head.mock.invocationCallOrder[0];
    const firstGet = get.mock.calls.findIndex(([url]) => url === '/imat/volume');
    expect(firstGet).toBeGreaterThan(-1);
    expect(get.mock.invocationCallOrder[firstGet]).toBeGreaterThan(firstHead);
  });

  test('a missing level is reported as a missing preview, not as a network failure', async () => {
    mockResponses();
    mockHead({ without: [VOLUME_PATHS.volume] });

    await expect(loadVolumeAsset({ file: ASSET })).rejects.toMatchObject({ failure: 'missing' });
  });
});

describe('parseVolumeMeta', () => {
  test('treats a zero invert flag as false, and any other number as true', () => {
    const shapes = { volume: [2, 2, 2] as [number, number, number], preview: [2, 2, 2] as [number, number, number] };
    const parse = (invert: number): boolean =>
      parseVolumeMeta({ ...VOLUME_ATTRS, invert_density: invert }, PREVIEW_ATTRS, PROVENANCE_ATTRS, shapes).invert;

    expect(parse(0)).toBe(false);
    expect(parse(1)).toBe(true);
    expect(parse(-1)).toBe(true);
  });

  test('reports the voxel scale as unknown rather than inventing microns', () => {
    const shapes = { volume: [2, 2, 2] as [number, number, number], preview: [2, 2, 2] as [number, number, number] };
    const meta = parseVolumeMeta(VOLUME_ATTRS, PREVIEW_ATTRS, PROVENANCE_ATTRS, shapes);

    expect(meta.voxelSizeUnits).toBe('unknown');
    expect(meta.reconstructed).toBe(true);
  });

  test('converts every intensity it shows into the file’s own units, and keeps the map that did it', () => {
    // Reduction measures the reconstruction, so the attributes arrive in its units; what a user compares with a
    // TIFF slice is the file's. One conversion, here: a second one anywhere downstream shows a picture rather
    // than an error, which is how a histogram once ended up one pixel wide.
    const shapes = { volume: [2, 2, 2] as [number, number, number], preview: [2, 2, 2] as [number, number, number] };
    const meta = parseVolumeMeta(VOLUME_ATTRS, PREVIEW_ATTRS, PROVENANCE_ATTRS, shapes);

    expect(meta.window).toEqual([20000, 40000]);
    expect(meta.dataDomain).toEqual([0, 65535]);
    expect(meta.min).toBe(0);
    expect(meta.p01).toBe(19000);
    expect(meta.p50).toBe(20000);
    expect(meta.p99).toBe(41000);
    expect(meta.max).toBe(65535);
    expect(meta.background).toBe(20000);

    // The pair is the map, not a measurement, so it is passed through untouched: the information list shows it
    // so that a reconstruction unit can still be recovered from a number on screen.
    expect(meta.scaleOffset).toBe(1000);
    expect(meta.scaleFactor).toBe(0.5);
  });

  test('leaves the numbers alone when the asset carries no usable map', () => {
    // An asset written without rescaling says so with offset 0 and factor 1, and its attributes are already
    // the file's values. A factor of zero cannot divide, and inventing a range would be worse than admitting
    // that the file's units are its own.
    const shapes = { volume: [2, 2, 2] as [number, number, number], preview: [2, 2, 2] as [number, number, number] };
    const attrs = (offset: number, factor: number): Record<string, unknown> => ({
      ...VOLUME_ATTRS,
      scale_offset: offset,
      scale_factor: factor,
    });

    for (const [offset, factor] of [
      [0, 1],
      [1000, 0],
    ]) {
      const meta = parseVolumeMeta(attrs(offset, factor), PREVIEW_ATTRS, PROVENANCE_ATTRS, shapes);
      expect(meta.window).toEqual([11000, 21000]);
      expect(meta.dataDomain).toEqual([1000, 33767.5]);
      expect(meta.background).toBe(11000);
    }
  });
});
