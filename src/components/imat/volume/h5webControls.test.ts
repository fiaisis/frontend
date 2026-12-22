import { describe, expect, test } from 'vitest';

import { h5webControlSx } from './h5webControls';
import { getJobTableChromeColors } from '../../jobs/constants';

/** The style object is MUI's, so reading one property back needs a loose view of it. */
function styles(mode: 'light' | 'dark'): Record<string, unknown> {
  return h5webControlSx(getJobTableChromeColors(mode)) as unknown as Record<string, unknown>;
}

describe('h5webControlSx', () => {
  test('paints h5web its own colours rather than the library defaults', () => {
    // The vendored controls read CSS custom properties, not the MUI theme, so this mapping is the only thing
    // that makes the 3D window panel and the 2D intensity widget look like one product.
    const sx = styles('dark');
    expect(sx['--h5w-toolbar--bgColor']).toBe('#1f252b');
    expect(sx['--h5w-domainSlider-thumb--bgColor']).toBe('#90caf9');
    expect(sx['--h5w-domainSlider-dataTrack--bgColor']).toBe('#90caf9');
  });

  test('follows the theme instead of hard-coding a dark one', () => {
    const light = styles('light');
    const dark = styles('dark');
    expect(light['--h5w-toolbar--bgColor']).not.toBe(dark['--h5w-toolbar--bgColor']);
    expect(light.color).toBe(getJobTableChromeColors('light').text);
  });

  test('keeps the control inside the column that holds it', () => {
    // These bars are `width: 100%`, padded and bordered, and this app has no global `border-box` reset. As
    // content-box the padding and border land on top of the parent's width, which once made the bar 22 px
    // wider than its column and cut the right-hand button in half.
    const sx = styles('dark');
    expect(sx.boxSizing).toBe('border-box');
    expect(sx.width).toBe('100%');
    expect(sx['& button, & button > span']).toEqual({ borderRadius: 0 });
  });

  test('leaves a visible focus ring, since the themed one is not enough', () => {
    const sx = styles('dark');
    expect(sx['& button:focus-visible']).toMatchObject({ outline: '2px solid #90caf9' });
  });
});
