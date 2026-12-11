import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';

import SliceScrubber from './SliceScrubber';
import { getJobTableChromeColors } from '../../jobs/constants';

// Vitest globals are off in this project, so testing-library cannot register its own cleanup.
afterEach(cleanup);

const CHROME = getJobTableChromeColors('dark');

function setup(
  overrides: Partial<React.ComponentProps<typeof SliceScrubber>> = {}
): Record<`on${string}`, ReturnType<typeof vi.fn>> {
  const callbacks = {
    onEnabledChange: vi.fn(),
    onIndexChange: vi.fn(),
    onHiddenChange: vi.fn(),
    onOpacityChange: vi.fn(),
    onRangeChange: vi.fn(),
  };

  render(
    <SliceScrubber
      chrome={CHROME}
      enabled
      index={3}
      count={24}
      stride={8}
      sourceCount={2048}
      hidden="above"
      opacity={1}
      range="window"
      disabled={false}
      {...callbacks}
      {...overrides}
    />
  );

  return callbacks;
}

describe('SliceScrubber', () => {
  test('says which plane it is on and which side of it survives', () => {
    // The visible caption is deliberately abbreviated and ellipsised at 1080p. The accessible name is the one
    // that has to be unambiguous, because "slice 3 of 23" without the side says nothing about what is hidden.
    setup();
    expect(screen.getByRole('slider', { name: /Cut plane, slice 3 of 23/ })).toBeDefined();
    expect(screen.getByRole('slider', { name: /Showing material below it/ })).toBeDefined();
  });

  test('the switch reports the plane going on and off', () => {
    const { onEnabledChange } = setup();

    fireEvent.click(screen.getByRole('button', { name: 'On' }));
    expect(onEnabledChange).toHaveBeenCalledWith(false);
  });

  test('the keyboard moves the plane one slice at a time', () => {
    const { onIndexChange } = setup();

    fireEvent.keyDown(screen.getByRole('slider', { name: /Cut plane, slice 3 of 23/ }), { key: 'ArrowRight' });
    expect(onIndexChange).toHaveBeenLastCalledWith(4);

    fireEvent.keyDown(screen.getByRole('slider', { name: /Cut plane, slice 3 of 23/ }), { key: 'ArrowLeft' });
    expect(onIndexChange).toHaveBeenLastCalledWith(2);
  });

  test('hide swaps between the two sides', () => {
    const { onHiddenChange } = setup();

    fireEvent.click(screen.getByRole('button', { name: 'Below' }));
    expect(onHiddenChange).toHaveBeenCalledWith('below');
  });

  test('the slice range is its own choice, separate from the volume window', () => {
    // Painting the slice from the full data range is how someone inspects a whole slice without re-windowing
    // the volume, so it must not be implied by the window the volume is using.
    const { onRangeChange } = setup();

    fireEvent.click(screen.getByRole('button', { name: 'Full data' }));
    expect(onRangeChange).toHaveBeenCalledWith('full');
  });

  test('opacity has a keyboard route', () => {
    const { onOpacityChange } = setup();

    fireEvent.keyDown(screen.getByRole('slider', { name: 'Plane opacity' }), { key: 'ArrowLeft' });
    expect(onOpacityChange).toHaveBeenCalledTimes(1);
    expect(Number(onOpacityChange.mock.calls[0][0])).toBeLessThan(1);
  });

  test('a disabled strip answers nothing', () => {
    const callbacks = setup({ disabled: true });

    fireEvent.click(screen.getByRole('button', { name: 'Below' }));
    fireEvent.click(screen.getByRole('button', { name: 'Full data' }));
    expect(callbacks.onHiddenChange).not.toHaveBeenCalled();
    expect(callbacks.onRangeChange).not.toHaveBeenCalled();
  });

  test('a level one plane deep offers no scrubbing', () => {
    // Coarse preview levels can be a single plane along the slice axis, where a plane has nowhere to go. Only
    // the control's own state is asserted: a browser will not give keyboard events to a disabled input, but
    // jsdom will, and asserting the callback here would test jsdom's event model rather than this component.
    setup({ count: 1 });

    const slider = screen.getByRole('slider', { name: /Cut plane/ });
    expect(slider).toBeDisabled();
    expect(slider).toHaveAttribute('aria-valuemax', '0');
  });
});
