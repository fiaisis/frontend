import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';

import VoxelHistogram from './VoxelHistogram';
import { getJobTableChromeColors } from '../../jobs/constants';

import type { VolumeHistogram } from './types';

// Vitest globals are off in this project, so testing-library cannot register its own cleanup.
afterEach(cleanup);

const CHROME = getJobTableChromeColors('dark');
const DATA: [number, number] = [30000, 62000];
const WINDOW: [number, number] = [52606, 60445];

/** The shape a reconstruction actually has: most voxels are the medium, the sample is a shoulder, the tail is thin. */
const HISTOGRAM: VolumeHistogram = {
  counts: Uint32Array.from([4821932, 913004, 260473, 88451, 19220, 4316]),
  edges: Float32Array.from([30000, 35333, 40666, 46000, 51333, 56666, 62000]),
};

type Props = React.ComponentProps<typeof VoxelHistogram>;

function setup(overrides: Partial<Props> = {}): { onEdgeChange: ReturnType<typeof vi.fn>; svg: HTMLElement } {
  const onEdgeChange = vi.fn();
  render(
    <VoxelHistogram
      histogram={HISTOGRAM}
      dataDomain={DATA}
      intensityWindow={WINDOW}
      air={59493}
      onEdgeChange={onEdgeChange}
      chrome={CHROME}
      {...overrides}
    />
  );
  return { onEdgeChange, svg: screen.getByTestId('voxel-histogram') };
}

/**
 * A pointer event, dispatched the only way jsdom delivers one with its position attached: jsdom has no
 * `PointerEvent`, and `fireEvent.pointerDown` builds one of those, so `clientX` arrives undefined and every
 * value downstream is NaN.
 */
function pointer(target: Element, type: 'pointerdown' | 'pointermove' | 'pointerup', clientX: number): void {
  fireEvent(target, new MouseEvent(type, { clientX, bubbles: true, cancelable: true }));
}

/** jsdom measures every element as zero by zero, which would make every pointer land on the same value. */
function measure(svg: HTMLElement, width: number): void {
  svg.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width, height: 60, right: width, bottom: 60, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
}

describe('VoxelHistogram', () => {
  test('says in words what it is showing, including where the window sits', () => {
    // The plot is an image to a screen reader, so the sentence is the only way a non-visual user learns the
    // distribution is log-scaled or where the window currently is.
    const { svg } = setup();
    expect(svg.getAttribute('aria-label')).toMatch(/logarithmic scale; window 52606 to 60445/);
    expect(svg.getAttribute('aria-label')).toContain('6,107,396 voxels');
    expect(svg.getAttribute('aria-label')).toContain('tallest bin 4,821,932');
  });

  test('draws the window as a band at its place in the data', () => {
    const { svg } = setup();
    const band = Array.from(svg.querySelectorAll('rect')).find((r) => r.getAttribute('opacity') === '0.12');
    expect(band).toBeDefined();

    const x = Number(band?.getAttribute('x'));
    const width = Number(band?.getAttribute('width'));
    const plot = Number(svg.getAttribute('viewBox')?.split(' ')[2]);
    expect(x).toBeGreaterThan(0.5 * plot);
    expect(x + width).toBeLessThan(plot);
    expect(width).toBeGreaterThan(0.1 * plot);
  });

  test('dragging at the left moves the low bound, and reports a value in the data', () => {
    const { onEdgeChange, svg } = setup();
    measure(svg, 200);

    pointer(svg, 'pointerdown', 8);
    expect(onEdgeChange).toHaveBeenCalledTimes(1);

    const [edge, value] = onEdgeChange.mock.calls[0] as ['low' | 'high', number];
    expect(edge).toBe('low');
    expect(value).toBeGreaterThanOrEqual(DATA[0]);
    expect(value).toBeLessThan(WINDOW[0]);
  });

  test('a pointer picks whichever edge it is nearer', () => {
    const { onEdgeChange, svg } = setup();
    measure(svg, 200);

    pointer(svg, 'pointerdown', 192);
    const [edge, value] = onEdgeChange.mock.calls[0] as ['low' | 'high', number];
    expect(edge).toBe('high');
    expect(value).toBeGreaterThan(WINDOW[1]);
    expect(value).toBeLessThanOrEqual(DATA[1]);
  });

  test('moving after the press keeps dragging the edge it chose', () => {
    const { onEdgeChange, svg } = setup();
    measure(svg, 200);

    pointer(svg, 'pointerdown', 8);
    onEdgeChange.mockClear();
    pointer(svg, 'pointermove', 60);
    expect(onEdgeChange).toHaveBeenCalledWith('low', expect.any(Number));
  });

  test('a disabled histogram does not answer the pointer', () => {
    // The panel disables the plot while a level is downloading; a drag that landed mid-download would move the
    // window out from under someone watching the picture change.
    const { onEdgeChange, svg } = setup({ disabled: true });
    measure(svg, 200);

    pointer(svg, 'pointerdown', 8);
    pointer(svg, 'pointermove', 60);
    expect(onEdgeChange).not.toHaveBeenCalled();
  });
});
