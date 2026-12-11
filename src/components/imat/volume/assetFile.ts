/**
 * Finding a run's 3D preview asset.
 *
 * Discovery goes through the same `find_file` route the NeXus viewer uses, rather than being
 * reconstructed from job outputs: the plotting service resolves the path under `CEPH_DIR` and applies the
 * experiment permission checks, and it searches subdirectories, so `run-40960/` does not have to be
 * spelled out here. It answers 400 when the file simply is not there, which the viewer shows as "this run
 * has no 3D preview" - the writer only produces assets for reconstructed runs, and older reductions have
 * none at all.
 */

import { VolumeAssetError, failureFromStatus, type VolumeFailure } from './types';
import { h5Api } from '../../../lib/api';

/**
 * What a `find_file` status means for a preview lookup.
 *
 * `find_file` answers 400 when it simply has no such file, which for this call is the ordinary answer for a
 * non-reconstructed run — not a fault and not a refusal. Everything else keeps its usual meaning.
 */
function discoveryFailure(status: number | undefined): VolumeFailure {
  if (status === 400) return 'missing';
  return failureFromStatus(status);
}

/** How autoreduction names the asset: `IMAT00040959_3d.nxs`. Keep in step with reduce.py. */
export function volumeAssetFilename(runNumber: number): string {
  return `IMAT${String(runNumber).padStart(8, '0')}_3d.nxs`;
}

/**
 * Run number from a job's `run.filename` (`IMAT00040959` -> 40959).
 *
 * The last group of digits, because filenames look like `IMAT00040959` and the run number is the part
 * that survives; null when there is nothing numeric to use.
 */
export function runNumberFrom(filename?: string | null): number | null {
  const groups = (filename ?? '').match(/\d+/g);
  if (!groups || groups.length === 0) return null;
  const value = Number(groups[groups.length - 1]);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export type DiscoverArgs = {
  instrument: string;
  experimentNumber: string | number;
  runNumber: number;
  signal?: AbortSignal;
};

/**
 * Resolve the CEPH-relative path of a run's preview asset.
 *
 * @returns the path to pass to h5grove and `/imat/volume` as `file`
 * @throws VolumeAssetError with `missing` when the run has no asset, and `forbidden`/`unauthorized` when
 *         the user may not see the experiment. A cancelled request re-throws nothing: callers check their
 *         own abort signal.
 */
export async function discoverVolumeAsset({
  instrument,
  experimentNumber,
  runNumber,
  signal,
}: DiscoverArgs): Promise<string> {
  const filename = volumeAssetFilename(runNumber);
  try {
    const response = await h5Api.get<string>(
      `/find_file/instrument/${instrument}/experiment_number/${experimentNumber}`,
      {
        params: { filename },
        signal,
        // A missing preview is the common case for non-reconstructed runs; handle the status rather than
        // letting axios turn an ordinary "no such file" into an exception.
        validateStatus: (status) => status === 200 || status === 400 || status === 404,
      }
    );

    if (response.status !== 200) {
      throw new VolumeAssetError(discoveryFailure(response.status), `No 3D preview for run ${runNumber}`);
    }

    const path = typeof response.data === 'string' ? response.data : String(response.data ?? '');
    if (!path.trim()) {
      throw new VolumeAssetError('missing', `No 3D preview for run ${runNumber}`);
    }
    return path.trim();
  } catch (error) {
    if (error instanceof VolumeAssetError) throw error;
    if (signal?.aborted) throw error;
    const status = (error as { response?: { status?: number } })?.response?.status;
    throw new VolumeAssetError(discoveryFailure(status), `Could not look up the 3D preview for run ${runNumber}`);
  }
}
