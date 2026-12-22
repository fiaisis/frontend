import { beforeEach, describe, expect, test, vi } from 'vitest';

import { discoverVolumeAsset, runNumberFrom, volumeAssetFilename } from './assetFile';
import { VolumeAssetError } from './types';
import { h5Api } from '../../../lib/api';

vi.mock('../../../lib/api', () => ({
  h5Api: { get: vi.fn() },
}));

const get = vi.mocked(h5Api.get);

beforeEach(() => {
  get.mockReset();
});

describe('volumeAssetFilename', () => {
  test('matches the name autoreduction writes', () => {
    // The writer in autoreduction-scripts/IMAT/reduce.py uses IMAT{run:08d}_3d.nxs; a mismatch here means
    // every run looks like it has no preview, so the zero padding is part of the contract.
    expect(volumeAssetFilename(40959)).toBe('IMAT00040959_3d.nxs');
    expect(volumeAssetFilename(1)).toBe('IMAT00000001_3d.nxs');
  });
});

describe('runNumberFrom', () => {
  test('reads the run number out of a run filename', () => {
    expect(runNumberFrom('IMAT00040959')).toBe(40959);
  });

  test('takes the last digit group from a path', () => {
    expect(runNumberFrom('/output/run-40960/IMAT00040960')).toBe(40960);
  });

  test('returns null when there is nothing numeric to use', () => {
    expect(runNumberFrom(undefined)).toBeNull();
    expect(runNumberFrom('IMAT')).toBeNull();
  });
});

describe('discoverVolumeAsset', () => {
  test('asks find_file for the preview by name and returns the path', async () => {
    get.mockResolvedValue({ status: 200, data: 'IMAT/RBNumber/RB2620013/autoreduced/run-40959/IMAT00040959_3d.nxs' });

    const path = await discoverVolumeAsset({ instrument: 'IMAT', experimentNumber: '2620013', runNumber: 40959 });

    expect(path).toBe('IMAT/RBNumber/RB2620013/autoreduced/run-40959/IMAT00040959_3d.nxs');
    expect(get).toHaveBeenCalledWith(
      '/find_file/instrument/IMAT/experiment_number/2620013',
      expect.objectContaining({ params: { filename: 'IMAT00040959_3d.nxs' } })
    );
  });

  test('reports a run with no preview as missing, not as a failure', async () => {
    // find_file answers 400 when the file is simply not there, which is routine for non-reconstructed runs.
    get.mockResolvedValue({ status: 400, data: '' });

    await expect(
      discoverVolumeAsset({ instrument: 'IMAT', experimentNumber: '2620013', runNumber: 40959 })
    ).rejects.toMatchObject({ failure: 'missing' });
  });

  test('passes the abort signal through', async () => {
    const controller = new AbortController();
    get.mockResolvedValue({ status: 200, data: 'x.nxs' });

    await discoverVolumeAsset({ instrument: 'IMAT', experimentNumber: '1', runNumber: 1, signal: controller.signal });

    expect(get).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ signal: controller.signal }));
  });

  test('a permission refusal stays a refusal', async () => {
    get.mockRejectedValue({ response: { status: 403 } });

    const error = await discoverVolumeAsset({ instrument: 'IMAT', experimentNumber: '1', runNumber: 1 }).catch(
      (caught: unknown) => caught
    );
    expect(error).toBeInstanceOf(VolumeAssetError);
    expect((error as VolumeAssetError).failure).toBe('forbidden');
  });

  test('a service failure is reported as an error worth retrying', async () => {
    get.mockRejectedValue(new Error('boom'));

    await expect(
      discoverVolumeAsset({ instrument: 'IMAT', experimentNumber: '1', runNumber: 1 })
    ).rejects.toMatchObject({ failure: 'error' });
  });

  test('a 404 says the same thing as a 400', async () => {
    // Which of the two arrives depends on what is in front of the mount: `find_file` answers 400 for a file
    // that is not there, the volume route answers 404. Both mean the run has no preview.
    get.mockResolvedValue({ status: 404, data: '' });

    await expect(
      discoverVolumeAsset({ instrument: 'IMAT', experimentNumber: '1', runNumber: 1 })
    ).rejects.toMatchObject({ failure: 'missing' });
  });

  test('an expired session stays a session problem', async () => {
    get.mockRejectedValue({ response: { status: 401 } });

    await expect(
      discoverVolumeAsset({ instrument: 'IMAT', experimentNumber: '1', runNumber: 1 })
    ).rejects.toMatchObject({ failure: 'unauthorized' });
  });

  test('a 200 carrying no path is treated as no preview', async () => {
    // Otherwise an empty string goes to the loader as a file name and fails later, further from the cause.
    get.mockResolvedValue({ status: 200, data: '  ' });

    await expect(
      discoverVolumeAsset({ instrument: 'IMAT', experimentNumber: '1', runNumber: 1 })
    ).rejects.toMatchObject({ failure: 'missing' });
  });

  test('trims whitespace the service leaves around the path', async () => {
    get.mockResolvedValue({ status: 200, data: 'IMAT/RBNumber/RB2620013/IMAT00040959_3d.nxs\n' });

    await expect(
      discoverVolumeAsset({ instrument: 'IMAT', experimentNumber: '2620013', runNumber: 40959 })
    ).resolves.toBe('IMAT/RBNumber/RB2620013/IMAT00040959_3d.nxs');
  });

  test('a cancelled lookup is re-thrown as it was, not as a preview failure', async () => {
    // Callers check their own signal before touching state. Wrapping a cancellation in a preview failure
    // would tell a user the preview could not be found because they navigated away.
    const controller = new AbortController();
    const cancelled = new Error('canceled');
    controller.abort();
    get.mockRejectedValue(cancelled);

    await expect(
      discoverVolumeAsset({ instrument: 'IMAT', experimentNumber: '1', runNumber: 1, signal: controller.signal })
    ).rejects.toBe(cancelled);
  });
});
