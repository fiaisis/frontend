/**
 * Turning per-request byte progress into a bar that tells the truth.
 *
 * The plan's requirement is that the loading bar covers the whole pipeline, because its parts are wildly
 * different sizes and a spinner says nothing useful next to a 30-second load. The model is deliberately keyed
 * by *request* rather than by phase, because a phase can be several requests - a second and third resolution
 * level would both arrive in the `volume` phase - and a phase-keyed model would overwrite one request's total
 * with the next one's.
 *
 * Three rules:
 *
 *   - only known byte counts enter the fraction. `/imat/volume` always sets `Content-Length`, so every bulk
 *     transfer is measurable; the JSON metadata calls are not, and are shown as labels instead of being
 *     smuggled in as invented constants.
 *   - sizes are announced before they are downloaded. The loader sends `HEAD` for each dataset first (the
 *     route supports it), so the denominator is roughly complete at t=0 rather than growing mid-download,
 *     which is what makes a single overall bar meaningful. An announcement is just a progress event with
 *     `loaded: 0` and a total.
 *   - finished bytes are banked and never re-spent, and the displayed fraction never retreats. A bar that
 *     goes backwards reads as a bug whatever the arithmetic says.
 */

import { VOLUME_PHASE_HINTS, VOLUME_PHASE_LABELS, VOLUME_PHASE_ORDER } from './types';

import type { VolumePhase, VolumeProgress } from './types';

export type RequestAccount = {
  phase: VolumePhase;
  /** Bytes of finished requests. */
  completed: number;
  /** Bytes of the request in flight. */
  inflight: number;
  /** Its total, or null when nothing announced a size - then the bytes count but do not divide. */
  total: number | null;
  /** Bytes that arrived without a known total. */
  unknown: number;
  /** Its last event has been seen, so it is no longer in flight. */
  finished: boolean;
};

export type ProgressAccount = {
  requests: Record<string, RequestAccount>;
  /** High-water mark of the expected byte count. */
  expected: number;
  /** High-water mark of the displayed fraction. */
  shown: number;
};

export const PHASE_ORDER = VOLUME_PHASE_ORDER;
export const PHASE_LABELS = VOLUME_PHASE_LABELS;
export const PHASE_HINTS = VOLUME_PHASE_HINTS;

export function emptyAccount(): ProgressAccount {
  return { requests: {}, expected: 0, shown: 0 };
}

function expectedOf(requests: Record<string, RequestAccount>): number {
  return Object.values(requests).reduce((sum, entry) => sum + entry.completed + (entry.total ?? 0), 0);
}

function shownOf(requests: Record<string, RequestAccount>, expected: number, previous: number): number {
  if (expected <= 0) return previous;
  const counted = Object.values(requests).reduce(
    (sum, entry) => sum + entry.completed + entry.inflight - entry.unknown,
    0
  );
  return Math.max(previous, Math.min(1, Math.max(0, counted / expected)));
}

/**
 * Fold one progress event into the account, returning a new account.
 *
 * `loaded >= total` marks the end of a request: its bytes are banked and the next one starts fresh.
 */
export function applyProgress(account: ProgressAccount, event: VolumeProgress): ProgressAccount {
  const existing = account.requests[event.key];
  const entry: RequestAccount = {
    phase: event.phase,
    completed: existing?.completed ?? 0,
    inflight: existing?.inflight ?? 0,
    total: existing?.total ?? null,
    unknown: existing?.unknown ?? 0,
    finished: existing?.finished ?? false,
  };

  if (event.total === null || event.total === undefined) {
    entry.unknown += Math.max(0, event.loaded - entry.inflight);
    entry.inflight = event.loaded;
  } else if (event.loaded >= event.total) {
    entry.completed += event.total;
    entry.inflight = 0;
    entry.total = null;
  } else {
    entry.inflight = event.loaded;
    entry.total = Math.max(entry.total ?? 0, event.total);
  }

  if (event.done) entry.finished = true;

  const requests = { ...account.requests, [event.key]: entry };
  const expected = Math.max(account.expected, expectedOf(requests));
  return { requests, expected, shown: shownOf(requests, expected, account.shown) };
}

/** The `upload` phase is driven by the renderer, not by HTTP: see `VolumeFrameStats.uploadMs`. */
export function applyUpload(account: ProgressAccount, uploadedBytes: number, totalBytes: number): ProgressAccount {
  return applyProgress(account, {
    key: 'upload',
    phase: 'upload',
    loaded: uploadedBytes >= totalBytes ? totalBytes : uploadedBytes,
    total: totalBytes,
  });
}

export type OverallProgress = {
  /** 0..1 from known byte counts only. */
  fraction: number;
  /** Nothing measurable yet, so draw an indeterminate bar rather than a lie. */
  indeterminate: boolean;
  /** Bytes received, including ones with no known total. */
  loadedBytes: number;
  /** Expected bytes, or null while the size is still unknown. */
  totalBytes: number | null;
  /** Phases that have finished, in load order. */
  donePhases: VolumePhase[];
  /** The phase to label the bar with, or null when everything measured has finished. */
  activePhase: VolumePhase | null;
};

export function overallProgress(account: ProgressAccount): OverallProgress {
  let loadedBytes = 0;
  const done = new Set<VolumePhase>();
  const active = new Set<VolumePhase>();

  Object.values(account.requests).forEach((entry) => {
    loadedBytes += entry.completed + entry.inflight;
    if (entry.finished || (entry.total === null && entry.completed > 0)) done.add(entry.phase);
    if (!entry.finished && (entry.inflight > 0 || entry.total !== null)) active.add(entry.phase);
  });

  const total = account.expected;
  const firstActive = PHASE_ORDER.find((phase) => active.has(phase)) ?? null;

  return {
    fraction: account.shown,
    indeterminate: total <= 0,
    loadedBytes,
    totalBytes: total > 0 ? total : null,
    donePhases: PHASE_ORDER.filter((phase) => done.has(phase) && !active.has(phase)),
    activePhase: firstActive,
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** exponent;
  const digits = value >= 100 || exponent === 0 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[exponent]}`;
}

export function formatFraction(loaded: number, total: number | null): string {
  return total === null ? formatBytes(loaded) : `${formatBytes(loaded)} of ${formatBytes(total)}`;
}
