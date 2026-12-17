import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import ImatVolumePanel from './ImatVolumePanel';
import { sliceTextureZ } from './slicePlane';

import type { VolumeAsset, VolumeLevel } from './types';
import type { VolumeViewState } from './useVolumeAsset';
import type { JobTableChromeColors } from '../../jobs/constants';

/**
 * The renderer is replaced with a recorder.
 *
 * jsdom has no WebGL, and that is not what these tests are about anyway. What they pin down is the contract
 * that the whole design rests on: levels are uploaded once and only once, and moving the intensity window is a
 * uniform change - not a re-download, not a re-upload, and not a pass over the voxels. That is exactly the
 * kind of thing that quietly regresses when someone "helpfully" adds a re-render on state change.
 */

const recorder = vi.hoisted(() => {
  type Call = { method: string; args: unknown[] };
  type Level = { shape: [number, number, number] };
  type Calls = Call[];

  const calls: Calls = [];
  const holder: { firstFrame: ((stats: unknown) => void) | null; throwOnSetLevel: Error | null } = {
    firstFrame: null,
    throwOnSetLevel: null,
  };

  class RecordingRenderer {
    readonly host: HTMLElement;

    // A setter, so the test can raise "the first frame has been drawn" from outside the component.
    get onFirstFrame(): ((stats: unknown) => void) | null {
      return holder.firstFrame;
    }

    set onFirstFrame(value: ((stats: unknown) => void) | null) {
      holder.firstFrame = value;
    }

    activeLevelName: 'preview' | 'volume' | null = null;

    private readonly levels = new Map<string, Level>();

    constructor(host: HTMLElement) {
      this.host = host;
      calls.push({ method: 'construct', args: [] });
    }

    private record(method: string, ...args: unknown[]): void {
      calls.push({ method, args });
    }

    setLevel(name: 'preview' | 'volume', level: Level): void {
      this.levels.set(name, level);
      this.record('setLevel', name, level.shape);
      if (holder.throwOnSetLevel) throw holder.throwOnSetLevel;
      // The same rule the real renderer runs: a preview is worth showing the moment it lands, a full level only
      // takes over if nothing is on screen yet. Being more eager here than the renderer is would hide the very
      // ordering this panel is responsible for.
      if (name === 'preview' || this.activeLevelName === null) this.setActiveLevel(name);
    }

    setActiveLevel(name: 'preview' | 'volume'): void {
      this.activeLevelName = name;
      this.record('setActiveLevel', name);
    }

    hasLevel(name: 'preview' | 'volume'): boolean {
      return this.levels.has(name);
    }

    clearLevels(): void {
      this.levels.clear();
      this.record('clearLevels');
    }

    setWindow(domain: unknown, invert: unknown): void {
      this.record('setWindow', domain, invert);
    }

    setRenderSettings(settings: unknown): void {
      this.record('setRenderSettings', settings);
    }

    setVoxelZRatio(ratio: number): void {
      this.record('setVoxelZRatio', ratio);
    }

    setSlicePlane(plane: unknown): void {
      this.record('setSlicePlane', plane);
    }

    focus(): void {
      this.record('focus');
    }

    orbit(): void {
      this.record('orbit');
    }

    zoomBy(): void {
      this.record('zoomBy');
    }

    dispose(): void {
      this.record('dispose');
    }
  }

  return { calls, holder, RecordingRenderer };
});

/**
 * The renderer is replaced with a recorder.
 *
 * jsdom has no WebGL, and that is not what these tests are about anyway. What they pin down is the contract the
 * whole design rests on: levels are uploaded once and only once, and moving the intensity window is a uniform
 * change - not a re-download, not a re-upload, and not a pass over the voxels. That is exactly the kind of
 * thing that quietly regresses when someone helpfully adds a re-render on state change.
 */
vi.mock('./renderer', async () => {
  const actual = await vi.importActual<typeof import('./renderer')>('./renderer');
  return { DEFAULT_RENDER_SETTINGS: actual.DEFAULT_RENDER_SETTINGS, VolumeRenderer: recorder.RecordingRenderer };
});

vi.mock('@h5web/lib', () => ({
  DomainWidget: ({
    onCustomDomainChange,
  }: {
    onCustomDomainChange: (domain: [number | null, number | null]) => void;
  }) => (
    <button type="button" onClick={() => onCustomDomainChange([10, 20])}>
      Colourbar range
    </button>
  ),
  Histogram: () => <div data-testid="histogram" />,
  ScaleType: { Linear: 'linear' },
  Toolbar: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  useSafeDomain: (domain: [number, number]) => [domain],
}));

const CHROME: JobTableChromeColors = {
  surface: '#ffffff',
  header: '#f4f6f8',
  border: '#c7ced6',
  text: '#263238',
  accent: '#1565c0',
  accentContrast: '#ffffff',
  hover: '#eef1f4',
};

function makeLevel(shape: [number, number, number]): VolumeLevel {
  return {
    shape,
    data: new Uint16Array(shape[0] * shape[1] * shape[2]),
    bytes: 1024,
    uncompressedBytes: shape[0] * shape[1] * shape[2] * 2,
  };
}

function makeAsset(): VolumeAsset {
  return {
    file: 'IMAT/RBNumber/RB2620013/autoreduced/run-40959/IMAT00040959_3d.nxs',
    meta: {
      shape: [4, 4, 4],
      previewShape: [2, 2, 2],
      sourceShape: [2048, 756, 756],
      downsample: [8, 3, 3],
      previewDownsample: [16, 6, 6],
      // An asset written without rescaling, so the file's units are the reconstruction's and the map is the
      // identity. `meta` holds the file's units throughout - that is what `loader.ts` guarantees and what the
      // panel is written against; `makeRescaledAsset` covers an asset whose units had to be mapped.
      scaleOffset: 0,
      scaleFactor: 1,
      window: [30500, 30900],
      dataDomain: [30000, 31000],
      invert: true,
      background: 30700,
      backgroundFraction: 0.5,
      min: 30000,
      p01: 30100,
      p50: 30700,
      p99: 30950,
      max: 31000,
      voxelSizeUnits: 'unknown',
      algorithm: 'FBP_CUDA',
      filterName: 'ram-lak',
      reconstructed: true,
      runNumber: 40959,
      sourceSlices: 2048,
      projectionsSource: '/imat/RB2620013/Scan_2~1-2/Tomo',
    },
    histogram: { counts: new Uint32Array([1, 2, 3]), edges: new Float32Array([30000, 30500, 31000]) },
    preview: makeLevel([2, 2, 2]),
    volume: makeLevel([4, 4, 4]),
  };
}

/**
 * `IMAT00041012`: an asset that arrived in the reconstruction's units and has been mapped into the file's.
 *
 * Mantid Imaging rescales a reconstruction onto its storage dtype on the way out and records the offset and
 * slope in `image.json`, which the writer copies onto the volume dataset: for this run the reconstruction's
 * units are `-0.010613513 + 3.496932e-07 x file value`. `loader.ts` applies that map once, so the window the
 * panel is handed reads 20984 to 28062 - the numbers off the TIFF slices - rather than -0.0032755507 to
 * -0.00080042216, while the two factors stay in `meta` to be shown.
 */
function makeRescaledAsset(): VolumeAsset {
  const base = makeAsset();
  const min = 0;
  const max = 65535;
  const span = max - min;
  const bin = (value: number): number => Math.min(1023, Math.floor(((value - min) / span) * 1024));
  const counts = new Uint32Array(1024);
  counts[bin(20984)] = 620; // 62 % of the volume is the medium around the sample
  for (let value = 21000; value <= 28000; value += 400) counts[bin(value)] += 18;

  return {
    ...base,
    file: 'IMAT/RBNumber/RB2610582/autoreduced/run-41012/IMAT00041012_3d.nxs',
    meta: {
      ...base.meta,
      scaleOffset: -0.010613513,
      scaleFactor: 3.496932e-7,
      window: [20984, 28062],
      dataDomain: [min, max],
      invert: false,
      background: 20984,
      backgroundFraction: 0.62,
      min,
      p01: 18536,
      p50: 20984,
      p99: 28062,
      max,
      runNumber: 41012,
    },
    histogram: { counts, edges: Float32Array.from({ length: 1025 }, (_, i) => min + (span * i) / 1024) },
  };
}

function makeState(overrides: Partial<VolumeViewState> = {}): VolumeViewState {
  const asset = makeAsset();
  return {
    availability: 'available',
    availabilityHint: null,
    assetPath: asset.file,
    status: 'ready',
    asset,
    levels: [
      { name: 'preview', level: asset.preview },
      { name: 'volume', level: asset.volume },
    ],
    progress: null,
    failure: null,
    message: null,
    jobId: 97146,
    retry: vi.fn(),
    ...overrides,
  };
}

/** Stand in for the renderer's first successful frame, which is what puts the bar out of the way. */
function drawFirstFrame(): void {
  act(() => {
    recorder.holder.firstFrame?.({
      uploadMs: 12,
      firstDrawMs: 30,
      drawMs: 4,
      resolutionScale: 1,
      voxels: 64,
      triangles: 1,
      textureBytes: 128,
      textureFormat: 'R16UI uint16, interpolated in the shader',
    });
  });
}

const methodCalls = (method: string): unknown[][] =>
  recorder.calls.filter((call) => call.method === method).map((call) => call.args);

beforeEach(() => {
  recorder.calls.length = 0;
  recorder.holder.firstFrame = null;
  recorder.holder.throwOnSetLevel = null;
});

afterEach(() => {
  cleanup();
});

describe('ImatVolumePanel', () => {
  test('a preview on its own is drawn, and framed, while the full level is still coming', () => {
    // The staged download exists to produce exactly this state. It is also where a bug once left the canvas
    // black: if the preview is uploaded but never activated, there is nothing to look at for the length of a
    // 26 MB download, and the panel looks broken rather than busy.
    const asset = makeAsset();
    render(
      <ImatVolumePanel
        volume={makeState({ levels: [{ name: 'preview', level: asset.preview }] })}
        chrome={CHROME}
        runLabel="IMAT00040959"
      />
    );

    expect(methodCalls('setLevel').map(([name]) => name)).toEqual(['preview']);
    expect(methodCalls('setActiveLevel').map(([name]) => name)).toEqual(['preview']);
    expect(methodCalls('focus')).toHaveLength(1);
    // Still loading, so the bar keeps its place; the picture behind it is the coarse one.
    expect(screen.getByRole('progressbar', { name: 'Loading 3D preview' })).toBeDefined();
  });

  test('the full level replaces the preview without moving the camera', () => {
    // Nothing self-activates a full level once something is on screen, so this activation is the panel's own
    // decision - and framing has to stay where it was. Reframing when the sharper level lands would yank the
    // view away from wherever the user had gone while studying the coarse one.
    const asset = makeAsset();
    const previewOnly = (
      <ImatVolumePanel
        volume={makeState({ levels: [{ name: 'preview', level: asset.preview }] })}
        chrome={CHROME}
        runLabel="IMAT00040959"
      />
    );

    const { rerender } = render(previewOnly);
    recorder.calls.length = 0;

    rerender(<ImatVolumePanel volume={makeState()} chrome={CHROME} runLabel="IMAT00040959" />);

    expect(methodCalls('setLevel').map(([name]) => name)).toEqual(['volume']);
    expect(methodCalls('setActiveLevel').map(([name]) => name)).toEqual(['volume']);
    expect(methodCalls('focus')).toHaveLength(0);
  });

  test('uploads the preview, then the full level, then frames the volume once', () => {
    render(<ImatVolumePanel volume={makeState()} chrome={CHROME} runLabel="IMAT00040959" />);

    expect(methodCalls('setLevel').map(([name]) => name)).toEqual(['preview', 'volume']);
    expect(methodCalls('focus')).toHaveLength(1);
  });

  // The panel now opens on a window fitted from the histogram, so these tests read the window back off its
  // own fields rather than assuming it is still `meta.window`.
  const windowInFields = (): [number, number] => [
    Number((screen.getByLabelText('Window minimum') as HTMLInputElement).value),
    Number((screen.getByLabelText('Window maximum') as HTMLInputElement).value),
  ];

  test('hands the shader the numbers it shows, with nothing converted on the way', () => {
    render(<ImatVolumePanel volume={makeState()} chrome={CHROME} runLabel="IMAT00040959" />);

    const [low, high] = windowInFields();
    const [domain, invert] = methodCalls('setWindow').at(-1) as [[number, number], boolean];
    // The one guarantee worth pinning: the number a user reads or types is the number the shader is given.
    // Every unit change happens in `loader.ts`, so a conversion here would be a second one, and a second one
    // shows a picture rather than an error.
    expect(domain).toEqual([low, high]);
    expect(domain[0]).toBeLessThan(domain[1]);
    expect(invert).toBe(true);
  });

  test('moving the window changes a uniform and nothing else', async () => {
    const user = userEvent.setup();
    render(<ImatVolumePanel volume={makeState()} chrome={CHROME} runLabel="IMAT00040959" />);

    const uploadsBefore = methodCalls('setLevel').length;
    const windowsBefore = methodCalls('setWindow').length;
    const [low] = windowInFields();

    await user.clear(screen.getByLabelText('Window maximum'));
    await user.type(screen.getByLabelText('Window maximum'), '30800');
    await user.tab();

    await waitFor(() => expect(methodCalls('setWindow').length).toBeGreaterThan(windowsBefore));
    expect(methodCalls('setLevel')).toHaveLength(uploadsBefore);
    expect(methodCalls('setWindow').at(-1)?.[0]).toEqual([low, 30800]);
  });

  test('a bound typed outside the data is pulled back to the edge of it', async () => {
    const user = userEvent.setup();
    render(<ImatVolumePanel volume={makeState()} chrome={CHROME} runLabel="IMAT00040959" />);

    await user.clear(screen.getByLabelText('Window maximum'));
    await user.type(screen.getByLabelText('Window maximum'), '900000');
    await user.tab();

    // Everything leaves this panel through one clamping path: a window outside the volume maps every voxel
    // to one end of the ramp, so the sample simply disappears and the markers leave the axis.
    const [, high] = windowInFields();
    expect(high).toBeLessThanOrEqual(31000);
    expect((methodCalls('setWindow').at(-1)?.[0] as [number, number])[1]).toBeLessThanOrEqual(31000);
  });

  test('invert is a switch on the top row, not a latch', async () => {
    render(<ImatVolumePanel volume={makeState()} chrome={CHROME} runLabel="IMAT00040959" />);

    // The switch sits beside the Colour buttons on the top row, because which end of the window reads as bright
    // is a rendering choice like the palette rather than part of the window; the window itself stays in the
    // panel, which the last assertion checks. What the two clicks pin is the type: MUI gives a ToggleButton's
    // onChange its own `value` rather than a pressed flag, so a handler that forwards the argument stores the
    // string 'invert', which is truthy forever and only ever shows up as a React warning. The real
    // reconstruction was inverted, so switching it back has to be possible.
    const toolbar = screen.getByRole('region', { name: '3D viewer controls' });
    const button = within(toolbar).getByRole('button', { name: 'Invert' });
    // Straight after the palette, so the two decisions about how the volume reads as colour sit together.
    const colour = within(toolbar).getByRole('group', { name: 'Colour' });
    expect(colour.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      within(screen.getByRole('region', { name: 'Intensity window' })).queryByRole('button', { name: 'Invert' })
    ).toBeNull();

    fireEvent.click(button);
    const afterFirst = methodCalls('setWindow').at(-1)?.[1];
    fireEvent.click(button);
    const afterSecond = methodCalls('setWindow').at(-1)?.[1];

    expect(afterFirst).toBe(false);
    expect(afterSecond).toBe(true);
  });

  test('says which projections the volume was made from, because it need not be this run', () => {
    render(<ImatVolumePanel volume={makeState()} chrome={CHROME} runLabel="IMAT00040955" />);

    // Run detection books the job against the newest run in the window, so a Flat_After run can hold a
    // reconstruction of the tomographic series whose normalisation it changed. The strip has to say so.
    expect(screen.getByText('Scan_2~1-2/Tomo')).toBeInTheDocument();
  });

  test('plots a rescaled reconstruction along the axis the asset describes, not along the storage units', () => {
    // A rescaled reconstruction arrives with its window, medium value and histogram edges between -0.011 and
    // +0.014, and a scale factor of 3.5e-7 beside them. `loader.ts` maps all of that into the file's own units
    // once; running it through the map a second time here is right once and wrong twice - on
    // `IMAT00041012` it squeezed 1024 bins spanning 65535 file units into an interval 0.023 wide, so the whole
    // distribution drew on one pixel of its own axis and nothing about the histogram could be trusted. Bar
    // positions are the observable: spread means the edges were taken as given, one column means converted.
    const asset = makeRescaledAsset();
    const { container } = render(
      <ImatVolumePanel
        volume={makeState({ asset, levels: [{ name: 'volume', level: asset.volume }] })}
        chrome={CHROME}
        runLabel="IMAT00041047"
      />
    );

    const bars = Array.from(container.querySelectorAll('[data-testid="voxel-histogram"] rect'))
      // The window band and the edge markers are rects too; the bars are the narrow ones.
      .filter((rect) => Number(rect.getAttribute('width')) < 8)
      .map((rect) => Math.round(Number(rect.getAttribute('x'))));

    expect(bars.length).toBeGreaterThan(0);
    expect(new Set(bars).size).toBeGreaterThan(5);
  });

  test('renders the intensity histogram the reduction stored, rather than measuring the voxels', () => {
    render(<ImatVolumePanel volume={makeState()} chrome={CHROME} runLabel="IMAT00040959" />);

    const plot = screen.getByTestId('voxel-histogram');
    expect(plot).toBeInTheDocument();
    // Logarithmic, because a volume's medium bin is orders of magnitude taller than the sample and a linear
    // axis draws one needle through the top of the plot and nothing else.
    expect(plot.getAttribute('aria-label')).toMatch(/logarithmic/i);
    expect(screen.getByRole('region', { name: 'Intensity window' })).toBeInTheDocument();
  });

  test('shows the phase bar until the first frame has been drawn, then gets out of the way', () => {
    const { rerender } = render(
      <ImatVolumePanel volume={makeState({ status: 'loading' })} chrome={CHROME} runLabel="IMAT00040959" />
    );

    expect(screen.getByRole('progressbar', { name: 'Loading 3D preview' })).toBeInTheDocument();

    drawFirstFrame();

    rerender(<ImatVolumePanel volume={makeState()} chrome={CHROME} runLabel="IMAT00040959" />);

    expect(screen.queryByRole('progressbar', { name: 'Loading 3D preview' })).not.toBeInTheDocument();
    expect(screen.getByText(/12 ms/)).toBeInTheDocument();
  });

  test('a run with no preview explains itself instead of showing a black box', () => {
    render(
      <ImatVolumePanel
        volume={makeState({
          status: 'idle',
          asset: null,
          levels: [],
          availability: 'missing',
          availabilityHint: 'This run has no 3D preview. Previews are made for reconstructed runs.',
        })}
        chrome={CHROME}
        runLabel="IMAT00040960"
      />
    );

    expect(screen.getByText('This run has no 3D preview')).toBeInTheDocument();
    expect(screen.getByText(/Previews are made for reconstructed runs/)).toBeInTheDocument();
    expect(methodCalls('setLevel')).toHaveLength(0);
  });

  test('a failed load offers to try again', async () => {
    const user = userEvent.setup();
    const retry = vi.fn();
    render(
      <ImatVolumePanel
        volume={makeState({ status: 'error', asset: null, levels: [], failure: 'error', message: 'boom', retry })}
        chrome={CHROME}
        runLabel="IMAT00040959"
      />
    );

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
  });

  test('the camera is reachable from the keyboard', async () => {
    const user = userEvent.setup();
    render(<ImatVolumePanel volume={makeState()} chrome={CHROME} runLabel="IMAT00040959" />);
    drawFirstFrame();

    await user.click(screen.getByRole('button', { name: 'Rotate left' }));
    await user.click(screen.getByRole('button', { name: 'Zoom in' }));

    expect(methodCalls('orbit').length).toBeGreaterThan(0);
    expect(methodCalls('zoomBy').length).toBeGreaterThan(0);
  });

  test('render settings changes reach the renderer', async () => {
    const user = userEvent.setup();
    render(<ImatVolumePanel volume={makeState()} chrome={CHROME} runLabel="IMAT00040959" />);

    await user.click(screen.getByRole('button', { name: 'Grey' }));

    const settings = methodCalls('setRenderSettings').at(-1)?.[0] as { colormap: number };
    expect(settings.colormap).toBe(0);
  });

  test('offers no choice of what to show, because there is only the volume', () => {
    render(<ImatVolumePanel volume={makeState()} chrome={CHROME} runLabel="IMAT00040959" />);

    // Isosurfaces have gone; a `Both / Volume / Surface` group that offered the same picture twice would be
    // worse than no group, so the control is asserted absent rather than merely untested.
    expect(screen.queryByRole('button', { name: 'Surface' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'What to show' })).toBeNull();
  });

  describe('cut plane', () => {
    const panel = (): void => {
      render(<ImatVolumePanel volume={makeState()} chrome={CHROME} runLabel="IMAT00040959" />);
    };

    type Plane = { index: number; count: number; hidden: string; opacity: number; window: number[] };
    const lastPlane = (): Plane => methodCalls('setSlicePlane').at(-1)?.[0] as Plane;
    /** What the volume was last asked to window by - stored units, the same scale the plane gets. */
    const lastVolumeWindow = (): number[] => methodCalls('setWindow').at(-1)?.[0] as number[];

    test('is off until asked for, because opening the 3D view should not hide half of the run', async () => {
      const user = userEvent.setup();
      panel();

      // Off until asked: however many times the panel settles while mounting, none of them may cut the volume.
      const calls = methodCalls('setSlicePlane');
      expect(calls.length).toBeGreaterThan(0);
      expect(calls.every((call) => call[0] === null)).toBe(true);

      // The button reads as its state, so the thing to click while it is off is labelled "Off".
      await user.click(screen.getByRole('button', { name: 'Off' }));

      // Half way through four planes is plane 2, with the near half hidden - the cross-section view.
      expect(lastPlane()).toMatchObject({ index: 2, count: 4, hidden: 'above', opacity: 1 });
    });

    test('the slider moves it, and says which source slices the plane stands for', async () => {
      const user = userEvent.setup();
      panel();
      await user.click(screen.getByRole('button', { name: 'Off' }));

      // The preview plane is not a source slice, and a label that let someone forget that would have them
      // quoting the wrong number for the feature they are describing.
      expect(screen.getByText('slice 2 / 4 - source slices 16-23 of 2048 (block-mean of 8)')).toBeTruthy();

      const thumb = screen.getByRole('slider', { name: /Cut plane, slice 2 of 3/ });
      thumb.focus();
      await user.keyboard('{ArrowRight}');

      expect(lastPlane()).toMatchObject({ index: 3, count: 4, hidden: 'above', opacity: 1 });
      expect(screen.getByText('slice 3 / 4 - source slices 24-31 of 2048 (block-mean of 8)')).toBeTruthy();
    });

    test('flipping the hidden side and fading the plane are both just another call', async () => {
      const user = userEvent.setup();
      panel();
      await user.click(screen.getByRole('button', { name: 'Off' }));

      await user.click(screen.getByRole('button', { name: 'Below' }));
      expect(lastPlane()).toMatchObject({ index: 2, count: 4, hidden: 'below', opacity: 1 });

      const opacity = screen.getByRole('slider', { name: 'Plane opacity' });
      opacity.focus();
      await user.keyboard('{ArrowLeft}');

      const settings = lastPlane();
      expect(settings.hidden).toBe('below');
      expect(settings.opacity).toBeCloseTo(0.95, 10);
      expect(screen.getByText('95%')).toBeTruthy();
    });

    test('the slice can drop the intensity window without the volume losing it', async () => {
      const user = userEvent.setup();
      panel();
      await user.click(screen.getByRole('button', { name: 'Off' }));

      // By default the plane is painted through the same window as the volume, so the two cannot disagree
      // about what counts as material.
      expect(lastPlane().window).toEqual(lastVolumeWindow());

      const volumeWindow = lastVolumeWindow();
      await user.click(screen.getByRole('button', { name: 'Full data' }));

      // The whole range of the run - the fixture spans 30000..31000 - while the volume keeps the window
      // someone set to look at it. That is the whole point of the option: seeing all of a slice should not
      // cost the window.
      expect(lastPlane().window).toEqual([30000, 31000]);
      expect(lastVolumeWindow()).toEqual(volumeWindow);

      await user.click(screen.getByRole('button', { name: 'Window' }));
      expect(lastPlane().window).toEqual(volumeWindow);
    });

    test('changing resolution keeps the place in the model, not the plane number', async () => {
      const user = userEvent.setup();
      panel();
      await user.click(screen.getByRole('button', { name: 'Off' }));

      await user.click(screen.getByRole('button', { name: 'Quick' }));

      const plane = methodCalls('setSlicePlane').at(-1)?.[0] as { index: number; count: number };
      expect(plane.count).toBe(2);
      // The same half-way point, snapped to the nearest plane quick has - and stated as such to the user.
      expect(sliceTextureZ(plane.index, plane.count)).toBeCloseTo(0.75, 10);
      expect(screen.getByText('slice 1 / 2 - source slices 16-31 of 2048 (block-mean of 16)')).toBeTruthy();
    });

    test('turning it off hands the whole volume back', async () => {
      const user = userEvent.setup();
      panel();
      await user.click(screen.getByRole('button', { name: 'Off' }));

      await user.click(screen.getByRole('button', { name: 'On' }));

      expect(methodCalls('setSlicePlane').at(-1)).toEqual([null]);
    });
  });

  test('low quality gives up interpolation as well as ray steps', async () => {
    const user = userEvent.setup();
    render(<ImatVolumePanel volume={makeState()} chrome={CHROME} runLabel="IMAT00040959" />);

    await user.click(screen.getByRole('button', { name: 'Low' }));

    const settings = methodCalls('setRenderSettings').at(-1)?.[0] as { smooth: boolean; steps: number };
    // An integer texture is interpolated by us rather than by hardware, so "low" has to stop doing it.
    expect(settings.smooth).toBe(false);
    expect(settings.steps).toBeLessThan(256);
  });

  test('a refused texture offers a way out instead of a dead canvas', async () => {
    const user = userEvent.setup();
    recorder.holder.throwOnSetLevel = new Error('the graphics driver refused the volume texture (GL error 1281)');
    render(<ImatVolumePanel volume={makeState()} chrome={CHROME} runLabel="IMAT00040959" />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('refused the volume texture');
    expect(screen.queryByRole('progressbar')).toBeNull();

    recorder.holder.throwOnSetLevel = null;
    const uploadsBefore = methodCalls('setLevel').length;
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    // Another context, not another download.
    expect(methodCalls('construct').length).toBe(2);
    expect(methodCalls('setLevel').length).toBeGreaterThan(uploadsBefore);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('unmounting releases the graphics resources', () => {
    const { unmount } = render(<ImatVolumePanel volume={makeState()} chrome={CHROME} runLabel="IMAT00040959" />);

    unmount();

    expect(methodCalls('dispose').length).toBeGreaterThan(0);
  });
});
