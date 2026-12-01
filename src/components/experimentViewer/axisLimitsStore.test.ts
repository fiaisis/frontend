import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, test } from 'vitest';

import { AUTO_LIMITS } from './axisLimits';
import { clearAxisLimits, getAxisLimits, limitsScope, setAxisLimits, useAxisLimits } from './axisLimitsStore';

const RED = limitsScope('/ceph/MERLIN000123.nxs', '/entry/S(Q,E)');
const BLUE = limitsScope('/ceph/MERLIN000124.nxs', '/entry/S(Q,E)');

describe('axisLimitsStore', () => {
  beforeEach(() => clearAxisLimits());

  test('remembers the limits of each axis of each plotted signal', () => {
    setAxisLimits(RED, '/entry/H', { min: -5, max: null });
    setAxisLimits(RED, '/entry/E', { min: 0, max: 60 });
    setAxisLimits(BLUE, '/entry/H', { min: null, max: 5 });

    expect(getAxisLimits(RED)).toEqual({
      '/entry/H': { min: -5, max: null },
      '/entry/E': { min: 0, max: 60 },
    });
    expect(getAxisLimits(BLUE)).toEqual({ '/entry/H': { min: null, max: 5 } });
  });

  test('hands an axis back to the data when its limits are cleared', () => {
    setAxisLimits(RED, '/entry/H', { min: -5, max: 5 });
    setAxisLimits(RED, '/entry/H', AUTO_LIMITS);

    expect(getAxisLimits(RED)['/entry/H']).toEqual(AUTO_LIMITS);
  });

  test('re-renders a viewer that is still mounted when the limits change', () => {
    const { result } = renderHook(() => useAxisLimits(RED));

    expect(result.current[0]).toEqual({});

    act(() => setAxisLimits(RED, '/entry/H', { min: 1, max: 2 }));

    expect(result.current[0]).toEqual({ '/entry/H': { min: 1, max: 2 } });
  });

  test('gives a viewer a fresh window when it moves to another signal', () => {
    const { result, rerender } = renderHook(({ scope }) => useAxisLimits(scope), {
      initialProps: { scope: RED },
    });

    act(() => setAxisLimits(RED, '/entry/H', { min: 1, max: 2 }));
    expect(result.current[0]).not.toEqual({});

    rerender({ scope: BLUE });
    expect(result.current[0]).toEqual({});
  });

  test('does not wake a mounted viewer for a limit it already has', () => {
    setAxisLimits(RED, '/entry/H', { min: 1, max: 2 });
    const written = getAxisLimits(RED);

    setAxisLimits(RED, '/entry/H', { min: 1, max: 2 });

    expect(getAxisLimits(RED)).toBe(written); // same object, so the plot is not rebuilt
  });
});
