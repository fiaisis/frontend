import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';

import IntensityWindowPanel from './IntensityWindowPanel';
import { getJobTableChromeColors } from '../../jobs/constants';

import type { VolumeHistogram } from './types';

// Vitest globals are off in this project, so testing-library cannot register its own cleanup.
afterEach(cleanup);

const CHROME = getJobTableChromeColors('dark');
const DATA: [number, number] = [30000, 62000];
const SUGGESTED: [number, number] = [52606, 60445];
const AUTO: [number, number] = [55000, 61000];

const HISTOGRAM: VolumeHistogram = {
  counts: Uint32Array.from([4821932, 913004, 260473, 88451, 19220, 4316]),
  edges: Float32Array.from([30000, 35333, 40666, 46000, 51333, 56666, 62000]),
};

// The h5web domain editor is vendored, drag-driven and measured, none of which jsdom provides. What matters
// here is that its output is treated like any other input, so the stub is a button that proposes a range.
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
}));

type Props = React.ComponentProps<typeof IntensityWindowPanel>;

function setup(overrides: Partial<Props> = {}): {
  onWindowChange: ReturnType<typeof vi.fn>;
  onInvertChange: ReturnType<typeof vi.fn>;
} {
  const onWindowChange = vi.fn();
  const onInvertChange = vi.fn();
  render(
    <IntensityWindowPanel
      histogram={HISTOGRAM}
      dataDomain={DATA}
      suggested={SUGGESTED}
      autoWindow={AUTO}
      autoReason="the sample sits between the medium and the tail"
      voxelFraction={0.031}
      air={59493}
      intensityWindow={SUGGESTED}
      onWindowChange={onWindowChange}
      invert={false}
      onInvertChange={onInvertChange}
      chrome={CHROME}
      {...overrides}
    />
  );
  return { onWindowChange, onInvertChange };
}

const low = (): HTMLInputElement => screen.getByLabelText('Window minimum');
const high = (): HTMLInputElement => screen.getByLabelText('Window maximum');

function typeAndCommit(field: HTMLInputElement, value: string): void {
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
}

describe('IntensityWindowPanel', () => {
  test('shows the current window in both fields, rounded', () => {
    setup();
    expect(low()).toHaveValue(52606);
    expect(high()).toHaveValue(60445);
  });

  test('the typed bound is committed on blur and on Enter', () => {
    const { onWindowChange } = setup();

    typeAndCommit(low(), '40000');
    expect(onWindowChange).toHaveBeenLastCalledWith([40000, 60445]);

    fireEvent.change(high(), { target: { value: '61000' } });
    fireEvent.keyDown(high(), { key: 'Enter' });
    expect(onWindowChange).toHaveBeenLastCalledWith([52606, 61000]);
  });

  test('a typed bound lands on a value the file can hold', () => {
    // The units on show are the integers stored in the asset, so 40000.6 is not a place a window can sit and
    // committing it would leave the field reading a number the file cannot contain.
    const { onWindowChange } = setup();

    typeAndCommit(low(), '40000.6');
    expect(onWindowChange).toHaveBeenLastCalledWith([40001, 60445]);
    expect(low()).toHaveValue(40001);
  });

  test('a bound typed outside the data comes back saying what was actually applied', () => {
    // A field left reading 900000 while the window sat at the top of the data would be a lie, and the window
    // would be the truth. The field is corrected instead.
    const { onWindowChange } = setup();

    typeAndCommit(low(), '10');
    expect(onWindowChange).toHaveBeenLastCalledWith([30000, 60445]);
    expect(low()).toHaveValue(30000);

    typeAndCommit(high(), '900000');
    expect(onWindowChange).toHaveBeenLastCalledWith([52606, 62000]);
    expect(high()).toHaveValue(62000);
  });

  test('crossing the bounds leaves a window the shader can still draw', () => {
    // `clampWindow` orders rather than rejects, and the shader floors the span at one stored level, so typing a
    // minimum above the maximum narrows the window instead of dividing by zero.
    const { onWindowChange } = setup();

    typeAndCommit(low(), '70000');
    const [applied] = onWindowChange.mock.calls.at(-1) as [[number, number]];
    expect(applied[0]).toBeLessThanOrEqual(applied[1]);
    expect(applied).toEqual([60445, 60445]);
    expect(low()).toHaveValue(60445);
  });

  test('the three preset buttons offer the three ranges the panel knows about', () => {
    const { onWindowChange } = setup();

    fireEvent.click(screen.getByRole('button', { name: 'Auto window' }));
    expect(onWindowChange).toHaveBeenLastCalledWith(AUTO);

    fireEvent.click(screen.getByRole('button', { name: 'Reduction' }));
    expect(onWindowChange).toHaveBeenLastCalledWith(SUGGESTED);

    fireEvent.click(screen.getByRole('button', { name: 'Full range' }));
    expect(onWindowChange).toHaveBeenLastCalledWith(DATA);
  });

  test('the h5web editor is clamped like every other way in', () => {
    // Its popup accepts any number a person types, including one off the end of the data; this is the only
    // reason the panel cannot let that through untouched.
    const { onWindowChange } = setup();

    fireEvent.click(screen.getByRole('button', { name: 'Colourbar range' }));
    expect(onWindowChange).toHaveBeenLastCalledWith([30000, 30000]);
  });

  test('invert flips which end is bright, in whichever direction it is asked', () => {
    const { onInvertChange } = setup();

    fireEvent.click(screen.getByRole('button', { name: 'Invert' }));
    expect(onInvertChange).toHaveBeenLastCalledWith(true);
  });

  test('says what share of the volume the window shows, when a histogram can work it out', () => {
    setup();
    expect(screen.getByText(/3\.1 % of voxels in window/)).toBeDefined();
  });

  test('says nothing about shares before a histogram exists', () => {
    // The share comes from the asset's counts; inventing one from the domain would be a made-up number next to
    // a window that is about to change anyway.
    setup({ histogram: null, voxelFraction: null });
    expect(screen.queryByText(/of voxels in window/)).toBeNull();
  });

  test('a disabled panel cannot change the window', () => {
    const { onWindowChange } = setup({ disabled: true });

    fireEvent.click(screen.getByRole('button', { name: 'Full range' }));
    expect(onWindowChange).not.toHaveBeenCalled();
  });
});
