import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { MemoryRouter, Route, useHistory, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import IMATViewer from './IMATViewer';
import { fiaApi, h5Api } from '../lib/api';

import type { Job } from '../lib/types';

const treeJob = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('@h5web/lib', () => ({
  DomainWidget: ({ disabled }: { disabled?: boolean }) => (
    <button type="button" data-testid="domain-widget" disabled={disabled}>
      Colourbar range
    </button>
  ),
  RgbVis: () => <div data-testid="rgb-image" />,
  ScaleType: { Linear: 'linear' },
  Toolbar: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  useSafeDomain: (domain: [number, number]) => [domain],
}));

vi.mock('../components/imat/ImatStackPlot', () => ({
  default: () => <div data-testid="heatmap" />,
}));

vi.mock('../components/imat/ImatStackJobTree', () => ({
  default: ({
    selectedJobId,
    onSelectJob,
    onClear,
  }: {
    selectedJobId: number | null;
    onSelectJob: (job: Job) => void;
    onClear: () => void;
  }) => (
    <aside aria-label="Mock stack tree">
      <span>{`Selected job: ${selectedJobId ?? 'none'}`}</span>
      <button type="button" onClick={() => onSelectJob(treeJob.get() as Job)}>
        Select another stack
      </button>
      <button type="button" onClick={onClear}>
        Clear
      </button>
    </aside>
  ),
}));

vi.mock('../lib/api', () => ({
  fiaApi: { get: vi.fn() },
  h5Api: { get: vi.fn(), head: vi.fn() },
}));

/**
 * The 3D panel is replaced by a readout of the loading state. Its own behaviour is tested where it lives, next
 * to the renderer it drives; here the question is whether the page asks for the right thing at the right time.
 */
vi.mock('../components/imat/volume/ImatVolumePanel', () => ({
  default: ({
    volume,
  }: {
    volume: { availability: string; status: string; hint?: string | null; message?: string | null };
  }) => <div data-testid="volume-panel">{`availability=${volume.availability} status=${volume.status}`}</div>,
}));

const makeJob = (id: number, experimentNumber: number, filename = `IMAT${id}.raw`): Job => ({
  id,
  start: '2026-01-01T10:00:00Z',
  end: '2026-01-01T10:05:00Z',
  state: 'SUCCESSFUL',
  status_message: '',
  runner_image: 'imat:latest',
  type: 'JobType.REDUCTION',
  inputs: {},
  outputs: `/output/run-${id}`,
  stacktrace: '',
  script: { value: 'reduce()' },
  run: {
    experiment_number: experimentNumber,
    filename: `/archive/${filename}`,
    run_start: '2026-01-01T09:00:00Z',
    run_end: '2026-01-01T09:30:00Z',
    title: `Sample ${id}`,
    users: 'User',
    good_frames: 10,
    raw_frames: 10,
    instrument_name: 'IMAT',
  },
});

const LocationDisplay = (): React.ReactElement => {
  const history = useHistory();
  const location = useLocation();
  return (
    <>
      <output data-testid="location">{`${location.pathname}${location.search}`}</output>
      <button type="button" onClick={() => history.goBack()}>
        Back
      </button>
    </>
  );
};

const renderViewer = (path: string): ReturnType<typeof render> =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Route path="/reduction-history/IMAT/stack-viewer">
        <IMATViewer mode="stack" showNav={false} />
        <LocationDisplay />
      </Route>
    </MemoryRouter>
  );

/** The dataset shapes and attributes a real 3D preview would answer with. */
function serveVolumeAsset(): void {
  vi.mocked(h5Api.head).mockImplementation(async (url) => {
    if (url === '/imat/volume') return { status: 200, headers: { 'content-length': '16' } };
    throw new Error(`Unexpected HEAD: ${url}`);
  });

  const existingGet = vi.mocked(h5Api.get).getMockImplementation();
  vi.mocked(h5Api.get).mockImplementation(async (url: string, config?: unknown) => {
    const params = ((config as { params?: Record<string, string> })?.params ?? {}) as Record<string, string>;
    if (url === '/attr') {
      if (params.path === '/entry/data/tomography') {
        return {
          status: 200,
          data: {
            source_shape: [8, 8, 8],
            downsample: [1, 1, 1],
            scale_offset: 30000,
            scale_factor: 1,
            window_low: 30500,
            window_high: 30900,
            invert_density: 1,
            background: 30700,
            background_fraction: 0.5,
            surface_level: 30900,
            min: 30000,
            max: 31000,
            p01: 30100,
            p50: 30700,
            p99: 30950,
          },
        };
      }
      if (params.path === '/entry/data/tomography_preview') {
        return { status: 200, data: { downsample: [2, 2, 2], scale_offset: 30000, scale_factor: 1 } };
      }
      if (params.path === '/entry/provenance') return { status: 200, data: { reconstructed: 1, run_number: 42 } };
      return { status: 200, data: { level: 30900, step: 4, smoothing_sigma: 1 } };
    }
    if (url === '/meta') {
      return {
        status: 200,
        data: {
          children: [
            { name: 'tomography', shape: [2, 2, 2] },
            { name: 'tomography_preview', shape: [2, 2, 2] },
          ],
        },
      };
    }
    if (url === '/data') {
      const values = params.path.includes('counts') ? new Uint32Array(4) : new Float32Array(5);
      return { status: 200, data: values.buffer };
    }
    if (url === '/imat/volume') {
      const bytes = params.dataset.includes('surface') ? new Float32Array(3) : new Uint16Array(8);
      return {
        status: 200,
        data: bytes.buffer,
        headers: { 'x-volume-dtype': params.dataset.includes('surface') ? '' : 'uint16' },
      };
    }
    if (String(url).startsWith('/find_file/')) {
      // The preview is found by name; the run directory lookup keeps returning the plain directory.
      return params.filename?.endsWith('_3d.nxs')
        ? { status: 200, data: `/data/imat/run-42/${params.filename}` }
        : { status: 200, data: '/data/imat' };
    }
    return existingGet ? existingGet(url, config as never) : Promise.reject(new Error(`Unexpected H5 request: ${url}`));
  });
}

const mockStackResponses = (): void => {
  vi.mocked(h5Api.get).mockImplementation(async (url) => {
    if (String(url).startsWith('/find_file/')) return { data: '/data/imat' };
    if (url === '/imat/list-images') return { data: ['frame-1.tif', 'frame-2.tif'] };
    if (url === '/imat/image') {
      return {
        data: new Uint16Array([1, 2, 3, 4]).buffer,
        headers: {
          'x-image-width': '2',
          'x-image-height': '2',
          'x-original-width': '2',
          'x-original-height': '2',
        },
      };
    }
    throw new Error(`Unexpected H5 request: ${url}`);
  });
};

describe('IMATViewer stack selection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    treeJob.get.mockReturnValue(makeJob(2, 2222));
    mockStackResponses();
  });

  afterEach(() => {
    cleanup();
  });

  test('opens without a selected stack and returns to the generic page when navigating back', async () => {
    const user = userEvent.setup();
    const path = '/reduction-history/IMAT/stack-viewer';
    renderViewer(path);

    expect(screen.getByText('Select a stack to view its images')).toBeInTheDocument();
    const toolbar = screen.getByRole('group', { name: 'Stack viewer controls' });
    expect(toolbar).toBeInTheDocument();
    expect(screen.queryByText('Image 0 of 0')).not.toBeInTheDocument();
    expect(screen.getByRole('slider', { name: 'Stack image' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'fit' })).toBeDisabled();
    expect(screen.getByTestId('domain-widget')).toBeDisabled();
    expect(screen.getByText('Selected job: none')).toBeInTheDocument();
    expect(screen.getByTestId('location').textContent).toBe(path);
    expect(fiaApi.get).not.toHaveBeenCalled();
    expect(h5Api.get).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Select another stack' }));
    expect(await screen.findByTestId('heatmap')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Stack viewer controls' })).toBe(toolbar);
    expect(screen.getByRole('slider', { name: 'Stack image' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'fit' })).toBeEnabled();
    expect(screen.getByTestId('domain-widget')).toBeEnabled();
    expect(screen.queryByText('Select a stack to view its images')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByText('Select a stack to view its images')).toBeInTheDocument();
    expect(screen.getByText('Selected job: none')).toBeInTheDocument();
    expect(screen.getByTestId('location').textContent).toBe(path);
    expect(screen.queryByTestId('heatmap')).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Stack viewer controls' })).toBe(toolbar);
    expect(screen.queryByText('Image 0 of 0')).not.toBeInTheDocument();
    expect(screen.getByRole('slider', { name: 'Stack image' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'fit' })).toBeDisabled();
    expect(screen.getByTestId('domain-widget')).toBeDisabled();
  });

  test('hydrates and canonicalises an older deep-linked job, then clamps its image index', async () => {
    const job = makeJob(1, 1111);
    vi.mocked(fiaApi.get).mockResolvedValue({ data: job });

    renderViewer(
      '/reduction-history/IMAT/stack-viewer?jobId=1&experiment=9999&instrument=BAD&imageIndex=99&viewerSize=small'
    );

    await waitFor(() =>
      expect(fiaApi.get).toHaveBeenCalledWith('/job/1', expect.objectContaining({ signal: expect.anything() }))
    );
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('experiment=1111'));
    expect(screen.getByTestId('location')).not.toHaveTextContent('instrument=');

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('imageIndex=1'));
    expect(await screen.findByText('Image 2 of 2')).toBeInTheDocument();
    expect(await screen.findByTestId('heatmap')).toBeInTheDocument();
  });

  test('keeps the loading indicator visible between listing a stack and displaying its first image', async () => {
    const user = userEvent.setup();
    const renderedText: string[] = [];
    let finishList!: (response: { data: string[] }) => void;
    const listing = new Promise<{ data: string[] }>((resolve) => {
      finishList = resolve;
    });
    let finishImage!: () => void;
    const imageReady = new Promise<void>((resolve) => {
      finishImage = resolve;
    });
    const responds = vi.mocked(h5Api.get).getMockImplementation()!;
    vi.mocked(h5Api.get).mockImplementation(async (url, options) => {
      if (url === '/imat/list-images') return listing;
      if (url === '/imat/image') await imageReady;
      return responds(url, options);
    });
    render(
      <MemoryRouter initialEntries={['/reduction-history/IMAT/stack-viewer']}>
        <React.Profiler id="stack-loading" onRender={() => renderedText.push(document.body.textContent ?? '')}>
          <IMATViewer mode="stack" showNav={false} />
        </React.Profiler>
      </MemoryRouter>
    );

    await user.click(screen.getByRole('button', { name: 'Select another stack' }));
    expect(screen.getByRole('progressbar', { name: 'Loading stack image' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'fit' })).toBeDisabled();

    await act(async () => finishList({ data: ['frame-1.tif'] }));
    expect(screen.getByRole('progressbar', { name: 'Loading stack image' })).toBeVisible();
    await waitFor(() =>
      expect(h5Api.get).toHaveBeenCalledWith('/imat/image', expect.objectContaining({ responseType: 'arraybuffer' }))
    );
    expect(screen.getByRole('progressbar', { name: 'Loading stack image' })).toBeVisible();

    await act(async () => finishImage());
    expect(await screen.findByTestId('heatmap')).toBeVisible();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(renderedText.join('\n')).not.toMatch(/No images found|No image available|Loading stack images/);
  });

  test.each(['empty', 'failed'] as const)(
    'shows the %s list result without leaving a loading indicator',
    async (result) => {
      const user = userEvent.setup();
      const responds = vi.mocked(h5Api.get).getMockImplementation()!;
      vi.mocked(h5Api.get).mockImplementation(async (url, options) => {
        if (url === '/imat/list-images') {
          if (result === 'failed') throw new Error('offline');
          return { data: [] };
        }
        return responds(url, options);
      });
      renderViewer('/reduction-history/IMAT/stack-viewer');
      await user.click(screen.getByRole('button', { name: 'Select another stack' }));

      expect(
        await screen.findByText(
          result === 'empty' ? 'No images found in this job stack.' : 'Failed to list images in stack'
        )
      ).toBeVisible();
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
      for (const name of ['fit', '25%', '50%', '75%', '100%']) {
        expect(screen.getByRole('button', { name })).toBeDisabled();
      }
    }
  );

  test.each(['search', 'output link'])(
    'clears a displayed stack selected through %s and leaves it cleared after reload',
    async (source) => {
      const user = userEvent.setup();
      vi.mocked(fiaApi.get).mockResolvedValue({ data: makeJob(1, 1111) });
      const view = renderViewer(
        `/reduction-history/IMAT/stack-viewer?viewerSize=small${source === 'output link' ? '&jobId=1&imageIndex=1' : ''}`
      );
      if (source === 'search') await user.click(screen.getByRole('button', { name: 'Select another stack' }));
      await screen.findByTestId('heatmap');
      const imageRequests = vi.mocked(h5Api.get).mock.calls.length;
      const jobRequests = vi.mocked(fiaApi.get).mock.calls.length;
      await user.click(screen.getByRole('button', { name: 'Clear' }));
      expect(screen.queryByTestId('heatmap')).not.toBeInTheDocument();
      expect(screen.getByText('Select a stack to view its images')).toBeVisible();
      expect(screen.queryByText('Image 0 of 0')).not.toBeInTheDocument();
      expect(screen.getByRole('slider', { name: 'Stack image' })).toBeDisabled();
      expect(screen.getByTestId('domain-widget')).toBeDisabled();
      const clearedPath = screen.getByTestId('location').textContent!;
      expect(clearedPath).not.toMatch(/jobId=|experiment=|instrument=|imageIndex=/);
      expect(clearedPath).toContain('viewerSize=small');
      view.unmount();
      renderViewer(clearedPath);
      expect(screen.queryByTestId('heatmap')).not.toBeInTheDocument();
      expect(screen.getByText('Selected job: none')).toBeVisible();
      expect(h5Api.get).toHaveBeenCalledTimes(imageRequests);
      expect(fiaApi.get).toHaveBeenCalledTimes(jobRequests);
    }
  );

  test.each(['job', 'directory', 'list', 'image', 'directory failure'])(
    'ignores a pending %s response after Clear',
    async (stage) => {
      const user = userEvent.setup();
      let resolve!: () => void;
      let reject!: (error: Error) => void;
      const pending = new Promise<void>((finish, fail) => {
        resolve = finish;
        reject = fail;
      });
      const responds = vi.mocked(h5Api.get).getMockImplementation()!;
      const shouldWait = (url: string): boolean =>
        stage.startsWith('directory')
          ? url.startsWith('/find_file/')
          : url === (stage === 'list' ? '/imat/list-images' : '/imat/image');
      vi.mocked(fiaApi.get).mockImplementation(async () => {
        if (stage === 'job') await pending;
        return { data: makeJob(1, 1111) };
      });
      vi.mocked(h5Api.get).mockImplementation(async (url, options) => {
        if (stage !== 'job' && shouldWait(String(url))) await pending;
        return responds(url, options);
      });
      renderViewer('/reduction-history/IMAT/stack-viewer?jobId=1');
      await waitFor(() => {
        if (stage === 'job') expect(fiaApi.get).toHaveBeenCalled();
        else expect(vi.mocked(h5Api.get).mock.calls.some(([url]) => shouldWait(String(url)))).toBe(true);
      });
      const imageRequests = vi.mocked(h5Api.get).mock.calls.length;
      await user.click(screen.getByRole('button', { name: 'Clear' }));
      await act(async () => {
        if (stage === 'directory failure') reject(new Error('offline'));
        else resolve();
      });
      expect(screen.getByText('Selected job: none')).toBeVisible();
      expect(screen.queryByTestId('heatmap')).not.toBeInTheDocument();
      expect(screen.queryByText('Image 0 of 0')).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
      expect(screen.getByTestId('location')).not.toHaveTextContent('jobId=');
      expect(h5Api.get).toHaveBeenCalledTimes(imageRequests);
    }
  );

  test('pushes a selected job to the URL, resets the image, and preserves viewer size', async () => {
    const user = userEvent.setup();
    renderViewer('/reduction-history/IMAT/stack-viewer?viewerSize=large&imageIndex=4');

    await user.click(screen.getByRole('button', { name: 'Select another stack' }));

    await waitFor(() => {
      const location = screen.getByTestId('location');
      expect(location).toHaveTextContent('jobId=2');
      expect(location).toHaveTextContent('experiment=2222');
      expect(location).not.toHaveTextContent('instrument=');
      expect(location).toHaveTextContent('viewerSize=large');
      expect(location).not.toHaveTextContent('imageIndex=');
    });
    expect(screen.getByText('Selected job: 2')).toBeInTheDocument();
  });

  test('ignores stale directory responses when users switch jobs quickly', async () => {
    const user = userEvent.setup();
    const firstJob = makeJob(1, 1111);
    const secondJob = makeJob(2, 2222);
    let resolveFirstDirectory: ((value: { data: string }) => void) | undefined;
    const firstDirectoryResponse = new Promise<{ data: string }>((resolve) => {
      resolveFirstDirectory = resolve;
    });

    vi.mocked(h5Api.get).mockImplementation(async (url, options) => {
      const requestUrl = String(url);
      if (requestUrl.includes('experiment_number/1111')) return firstDirectoryResponse;
      if (requestUrl.includes('experiment_number/2222')) return { data: '/data/new' };
      if (url === '/imat/list-images') return { data: ['new-frame.tif'] };
      if (url === '/imat/image') {
        return {
          data: new Uint16Array([1, 2, 3, 4]).buffer,
          headers: {
            'x-image-width': '2',
            'x-image-height': '2',
            'x-original-width': '2',
            'x-original-height': '2',
          },
        };
      }
      throw new Error(`Unexpected H5 request: ${url} ${JSON.stringify(options)}`);
    });

    treeJob.get.mockReturnValue(firstJob);
    renderViewer('/reduction-history/IMAT/stack-viewer');
    await user.click(screen.getByRole('button', { name: 'Select another stack' }));
    await waitFor(() =>
      expect(h5Api.get).toHaveBeenCalledWith(
        expect.stringContaining('experiment_number/1111'),
        expect.objectContaining({ signal: expect.anything() })
      )
    );

    treeJob.get.mockReturnValue(secondJob);
    await user.click(screen.getByRole('button', { name: 'Select another stack' }));
    expect(await screen.findByText('new-frame.tif')).toBeInTheDocument();

    resolveFirstDirectory?.({ data: '/data/old' });
    await waitFor(() => {
      // `vi.mocked` gives the axios config the generic's default of unknown, and the repo does not typecheck
      // test files in CI, so the shape this assertion cares about is stated rather than inferred.
      const listedPaths = vi
        .mocked(h5Api.get)
        .mock.calls.filter(([url]) => url === '/imat/list-images')
        .map(([, options]) => (options as { params: { path: string } } | undefined)?.params.path);
      expect(listedPaths).toEqual(['/data/new/run-2']);
    });
  });

  test('rehydrates the URL-selected job when navigating back', async () => {
    const user = userEvent.setup();
    const firstJob = makeJob(1, 1111);
    const secondJob = makeJob(2, 2222);
    vi.mocked(fiaApi.get).mockImplementation(async (url) => ({
      data: String(url) === '/job/1' ? firstJob : secondJob,
    }));
    treeJob.get.mockReturnValue(secondJob);

    renderViewer('/reduction-history/IMAT/stack-viewer?jobId=1&experiment=1111&instrument=IMAT');
    expect(await screen.findByText('Selected job: 1')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Select another stack' }));
    expect(await screen.findByText('Selected job: 2')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByText('Selected job: 1')).toBeInTheDocument();
    await waitFor(() => {
      const firstJobRequests = vi.mocked(fiaApi.get).mock.calls.filter(([url]) => url === '/job/1');
      expect(firstJobRequests).toHaveLength(2);
    });
  });

  test('rejects a deep link to a non-IMAT or unsuccessful job without loading stack data', async () => {
    const unavailableJob = makeJob(3, 3333);
    unavailableJob.state = 'ERROR';
    vi.mocked(fiaApi.get).mockResolvedValue({ data: unavailableJob });

    renderViewer('/reduction-history/IMAT/stack-viewer?jobId=3');

    expect(await screen.findByText('This job is not an available successful IMAT stack.')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Stack viewer controls' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'fit' })).toBeDisabled();
    expect(h5Api.get).not.toHaveBeenCalled();
    expect(screen.getByTestId('location').textContent).toBe('/reduction-history/IMAT/stack-viewer?jobId=3');
  });
});

describe('IMATViewer 2D | 3D toggle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    treeJob.get.mockReturnValue(makeJob(42, 4242, 'IMAT00000042.raw'));
    mockStackResponses();
    serveVolumeAsset();
  });

  afterEach(() => {
    cleanup();
  });

  // Whichever viewer the saved preference or the URL chose is what should appear once a run is selected.
  const selectStack = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
    await user.click(screen.getByRole('button', { name: 'Select another stack' }));
    expect(await screen.findByTestId(/heatmap|volume-panel/)).toBeInTheDocument();
  };

  test('starts in 2D and asks the volume route for nothing, even though a preview exists', async () => {
    const user = userEvent.setup();
    renderViewer('/reduction-history/IMAT/stack-viewer?jobId=2&experiment=2222');
    await selectStack(user);

    expect(screen.getByRole('button', { name: '2D' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '3D' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByTestId('volume-panel')).not.toBeInTheDocument();

    // Looking up the preview is fine; fetching voxels while the user is in 2D is not.
    await waitFor(() =>
      expect(
        vi.mocked(h5Api.get).mock.calls.some(([url]) => typeof url === 'string' && url.startsWith('/find_file/'))
      ).toBe(true)
    );
    expect(vi.mocked(h5Api.get).mock.calls.filter(([url]) => url === '/imat/volume')).toHaveLength(0);
    expect(vi.mocked(h5Api.head).mock.calls.filter(([url]) => url === '/imat/volume')).toHaveLength(0);
  });

  test('switching to 3D loads the preview through the volume route and records the choice', async () => {
    const user = userEvent.setup();
    renderViewer('/reduction-history/IMAT/stack-viewer?jobId=2&experiment=2222');
    await selectStack(user);

    await user.click(screen.getByRole('button', { name: '3D' }));

    const panel = await screen.findByTestId('volume-panel');
    await waitFor(() => expect(panel.textContent).toContain('status=ready'));

    const asked = vi.mocked(h5Api.get).mock.calls.filter(([url]) => url === '/imat/volume');
    expect(asked.length).toBeGreaterThan(0);
    asked.forEach(([, config]) => {
      const params = (config as { params: Record<string, string> }).params;
      // The permission middleware identifies the experiment from `file`, so the RB segment has to survive.
      expect(params.file).toContain('IMAT00000042_3d.nxs');
    });

    expect(window.localStorage.getItem('fia.imat.viewerMode')).toBe('3d');
  });

  test('switching back to 2D restores the selected image size and updates the URL', async () => {
    const user = userEvent.setup();
    renderViewer('/reduction-history/IMAT/stack-viewer?jobId=2&experiment=2222');
    await selectStack(user);

    await user.click(screen.getByRole('button', { name: '75%' }));
    await user.click(screen.getByRole('button', { name: '3D' }));
    await screen.findByTestId('volume-panel');
    expect(screen.queryByRole('group', { name: 'viewer size' })).not.toBeInTheDocument();
    expect(screen.queryByText('Image 1 of 2')).not.toBeInTheDocument();
    expect(screen.queryByTestId('domain-widget')).not.toBeInTheDocument();
    expect(screen.queryByRole('slider', { name: 'Stack image' })).not.toBeInTheDocument();

    // The toggle at the top is the only way out of the volume, so it has to carry the way back as well as the
    // way in - including clearing `view=3d`, which is what makes a shared URL honest.
    await user.click(screen.getByRole('button', { name: '2D' }));

    expect(screen.queryByTestId('volume-panel')).not.toBeInTheDocument();
    expect(screen.getByTestId('heatmap')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '75%' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Image 1 of 2')).toBeVisible();
    expect(screen.getByTestId('domain-widget')).toBeEnabled();
    expect(screen.getByTestId('location')).toHaveTextContent('viewerSize=large');
    expect(screen.getByTestId('location').textContent).not.toContain('view=3d');
  });

  test('a run with no preview says so rather than showing an empty viewer', async () => {
    const user = userEvent.setup();
    vi.mocked(h5Api.get).mockImplementation(async (url: string, config?: unknown) => {
      const params = ((config as { params?: Record<string, string> })?.params ?? {}) as Record<string, string>;
      if (String(url).startsWith('/find_file/')) {
        // find_file answers 400 when the file does not exist, which is the normal answer for an old run.
        return params.filename?.endsWith('_3d.nxs') ? { status: 400, data: '' } : { status: 200, data: '/data/imat' };
      }
      if (url === '/imat/list-images') return { status: 200, data: ['frame-1.tif'] };
      if (url === '/imat/image') {
        return {
          status: 200,
          data: new Uint16Array([1, 2, 3, 4]).buffer,
          headers: { 'x-image-width': '2', 'x-image-height': '2', 'x-original-width': '2', 'x-original-height': '2' },
        };
      }
      throw new Error(`Unexpected H5 request: ${url}`);
    });

    renderViewer('/reduction-history/IMAT/stack-viewer?jobId=2&experiment=2222');
    await selectStack(user);

    await user.click(screen.getByRole('button', { name: '3D' }));

    const panel = await screen.findByTestId('volume-panel');
    expect(panel.textContent).toContain('availability=missing');
    expect(vi.mocked(h5Api.head).mock.calls.filter(([url]) => url === '/imat/volume')).toHaveLength(0);
  });

  test('a shared link that asks for 3D is honoured', async () => {
    const user = userEvent.setup();
    renderViewer('/reduction-history/IMAT/stack-viewer?jobId=2&experiment=2222&view=3d');
    await selectStack(user);

    expect(await screen.findByTestId('volume-panel')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '3D' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('the saved preference survives a new visit that does not mention a view', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem('fia.imat.viewerMode', '3d');
    renderViewer('/reduction-history/IMAT/stack-viewer?jobId=2&experiment=2222');
    await selectStack(user);

    await waitFor(() => expect(screen.getByRole('button', { name: '3D' })).toHaveAttribute('aria-pressed', 'true'));
  });
});
