import { useCallback, useSyncExternalStore } from 'react';

import { type AxisLimits, type LimitsByAxis } from './axisLimits';

/**
 * Typed axis limits, kept outside the render tree.
 *
 * They have to survive the viewer being torn down and built again, which happens more often than it
 * looks like it should: the live-data view refetches the file every time the instrument writes to it,
 * and a refetch suspends the visualization while it is in flight, unmounting the container that draws
 * it. Limits held in that container's state therefore vanish a second or two after being typed, which
 * looks exactly like the fields doing nothing. H5Web's colour-scale limits are not affected, because
 * they live in a store of their own rather than in a component — this is the same arrangement, for the
 * same reason.
 *
 * Unlike H5Web's colour limits, these are not written to local storage: they decide what is plotted
 * rather than how it is coloured, so a fresh page starts from the data rather than from a window typed
 * into it yesterday.
 */

/** Limits of one plotted signal's axes, addressed by the dataset path of the axis they belong to. */
type ScopedLimits = Record<string, LimitsByAxis>;

/** Which file and which signal the limits belong to, since both are drawn by the same container. */
export const limitsScope = (filepath: string | undefined, signalPath: string): string =>
  `${filepath ?? ''}|${signalPath}`;

const EMPTY: LimitsByAxis = {};

const limitsByScope: ScopedLimits = {};
const listeners = new Set<() => void>();

function notify(): void {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The limits of one scope, or an empty map when none have been typed. */
export function getAxisLimits(scope: string): LimitsByAxis {
  return limitsByScope[scope] ?? EMPTY;
}

/**
 * Set or clear (with `AUTO_LIMITS`) the limits of one axis scale. Writing the same values again is
 * ignored, so that re-rendering a field does not rebuild the plot.
 */
export function setAxisLimits(scope: string, axisPath: string, limits: AxisLimits): void {
  const current = limitsByScope[scope] ?? EMPTY;
  const existing = current[axisPath];

  if (existing?.min === limits.min && existing?.max === limits.max) {
    return;
  }

  limitsByScope[scope] = { ...current, [axisPath]: limits };
  notify();
}

/** The limits of the plotted signal, and the way to change them. */
export function useAxisLimits(scope: string): [LimitsByAxis, (axisPath: string, limits: AxisLimits) => void] {
  const limits = useSyncExternalStore(subscribe, () => getAxisLimits(scope));

  const setLimits = useCallback(
    (axisPath: string, axisLimits: AxisLimits) => setAxisLimits(scope, axisPath, axisLimits),
    [scope]
  );

  return [limits, setLimits];
}

/** Between tests, so that one case cannot inherit another's window. */
export function clearAxisLimits(): void {
  Object.keys(limitsByScope).forEach((scope) => delete limitsByScope[scope]);
  notify();
}
