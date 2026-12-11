/**
 * Loading state for a run's 3D preview, as a small explicit machine.
 *
 * Two steps rather than one, because the user interface needs to know about the asset before it wants its
 * 26 MB:
 *   - **availability**: one `find_file` request when a job is selected, which is what lets the `3D` toggle
 *     say *why* it is unavailable instead of looking broken. The stack viewer already lists this run's 2048
 *     slices, so this is not the expensive part of the page.
 *   - **load**: the full asset, only while the 3D view is actually showing. Leaving the view aborts it.
 *
 * Every state is deliberately named, because the messages differ and the difference is the point: a run
 * with no preview, a run the user may not see, and a service that is unhappy are three different answers.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { discoverVolumeAsset, runNumberFrom, volumeAssetFilename } from './assetFile';
import { loadVolumeAsset } from './loader';
import {
  VolumeAssetError,
  type LevelName,
  type VolumeAsset,
  type VolumeFailure,
  type VolumeLevel,
  type VolumeProgress,
} from './types';

import type { Job } from '../../../lib/types';

export type VolumeAvailability =
  /** Nothing asked yet: no job selected, or not an IMAT job. */
  | 'unknown'
  /** The asset exists, and this user may read it. */
  | 'available'
  /** No asset: not a reconstructed run, or reduced before the preview existed. */
  | 'missing'
  /** The user may not see this experiment. */
  | 'forbidden'
  /** Lookup failed in a way worth retrying. */
  | 'error';

export type VolumeStatus = 'idle' | 'loading' | 'ready' | 'missing' | 'forbidden' | 'unauthorized' | 'error';

export type VolumeViewState = {
  availability: VolumeAvailability;
  /** Why the toggle is unavailable, for its tooltip. */
  availabilityHint: string | null;
  assetPath: string | null;
  status: VolumeStatus;
  asset: VolumeAsset | null;
  /**
   * Resolutions that have arrived, oldest first. The 3D view uploads these as they land, so the preview is on
   * screen while the full level is still downloading.
   */
  levels: { name: LevelName; level: VolumeLevel }[];
  progress: VolumeProgress | null;
  failure: VolumeFailure | null;
  message: string | null;
  /** Job id the state belongs to, so a stale response can never paint the current run. */
  jobId: number | null;
  retry: () => void;
};

const MISSING_HINT =
  'This run has no 3D preview. Previews are made for reconstructed runs, and for runs ' +
  'reduced since the preview was added.';
const FORBIDDEN_HINT = 'You do not have access to this experiment.';

function describe(error: unknown, fallback: string): { failure: VolumeFailure; message: string } {
  if (error instanceof VolumeAssetError) {
    return { failure: error.failure, message: error.message };
  }
  return { failure: 'error', message: error instanceof Error ? `${fallback} (${error.message})` : fallback };
}

export function useVolumeAsset({ job, active }: { job: Job | null; active: boolean }): VolumeViewState {
  const [availability, setAvailability] = useState<VolumeAvailability>('unknown');
  const [availabilityHint, setAvailabilityHint] = useState<string | null>(null);
  const [assetPath, setAssetPath] = useState<string | null>(null);
  const [status, setStatus] = useState<VolumeStatus>('idle');
  const [asset, setAsset] = useState<VolumeAsset | null>(null);
  const [levels, setLevels] = useState<{ name: LevelName; level: VolumeLevel }[]>([]);
  const [progress, setProgress] = useState<VolumeProgress | null>(null);
  const [failure, setFailure] = useState<VolumeFailure | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  const jobId = job?.id ?? null;
  const instrument = job?.run?.instrument_name ?? null;
  const experimentNumber = job?.run?.experiment_number ?? null;
  const runNumber = useMemo(() => runNumberFrom(job?.run?.filename), [job?.run?.filename]);

  const key = useMemo(
    () =>
      jobId !== null && instrument && experimentNumber && runNumber
        ? `${instrument}:${experimentNumber}:${runNumber}`
        : null,
    [jobId, instrument, experimentNumber, runNumber]
  );

  // Ask whether the preview exists, whenever a different run is selected.
  useEffect(() => {
    setAvailability('unknown');
    setAvailabilityHint(null);
    setAssetPath(null);
    if (!key || !instrument || experimentNumber === null || experimentNumber === undefined || !runNumber) {
      return undefined;
    }

    const controller = new AbortController();
    let settled = false;
    setAvailability('unknown');

    discoverVolumeAsset({ instrument, experimentNumber, runNumber, signal: controller.signal })
      .then((path) => {
        if (settled || controller.signal.aborted) return;
        setAssetPath(path);
        setAvailability('available');
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || settled) return;
        const { failure: kind, message: text } = describe(error, `Could not look up ${volumeAssetFilename(runNumber)}`);
        if (kind === 'missing') {
          setAvailability('missing');
          setAvailabilityHint(MISSING_HINT);
        } else if (kind === 'forbidden' || kind === 'unauthorized') {
          setAvailability('forbidden');
          setAvailabilityHint(FORBIDDEN_HINT);
        } else {
          setAvailability('error');
          setAvailabilityHint(text);
        }
      });

    return () => {
      settled = true;
      controller.abort();
    };
  }, [key, instrument, experimentNumber, runNumber, attempt]);

  // Fetch the bytes only while the 3D view is on screen.
  useEffect(() => {
    if (!active || availability !== 'available' || !assetPath) {
      return undefined;
    }

    const controller = new AbortController();
    setStatus('loading');
    setProgress(null);
    setFailure(null);
    setMessage(null);
    setLevels([]);

    loadVolumeAsset({
      file: assetPath,
      signal: controller.signal,
      onProgress: (next) => {
        if (!controller.signal.aborted) setProgress(next);
      },
      onLevel: (name, level) => {
        if (!controller.signal.aborted)
          setLevels((current) => [...current.filter((entry) => entry.name !== name), { name, level }]);
      },
    })
      .then((loaded) => {
        if (controller.signal.aborted) return;
        setAsset(loaded);
        setStatus('ready');
        setProgress(null);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || (error as Error)?.name === 'AbortError') return;
        setAsset(null);
        const { failure: kind, message: text } = describe(error, 'The 3D preview could not be loaded');
        setFailure(kind);
        setMessage(text);
        setStatus(
          kind === 'forbidden' || kind === 'unauthorized' ? 'forbidden' : kind === 'missing' ? 'missing' : 'error'
        );
      });

    return () => controller.abort();
    // `attempt` is the retry trigger; the load also follows `active` so that switching to 2D cancels it.
  }, [active, availability, assetPath, attempt]);

  // Leaving the view, or changing run, drops the previous asset rather than showing it under the new run.
  const previousKey = useRef<string | null>(key);
  useEffect(() => {
    if (previousKey.current !== key) {
      previousKey.current = key;
      setAsset(null);
      setLevels([]);
      setStatus('idle');
      setProgress(null);
      setFailure(null);
      setMessage(null);
    }
  }, [key]);

  // A load that was aborted by switching back to 2D is not an error state waiting to be re-shown.
  useEffect(() => {
    if (!active) {
      setProgress(null);
      if (status === 'loading') setStatus(asset ? 'ready' : 'idle');
    }
  }, [active, status, asset]);

  return {
    availability,
    availabilityHint,
    assetPath,
    status,
    asset,
    levels,
    progress,
    failure,
    message,
    jobId,
    retry,
  };
}
