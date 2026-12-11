import { alpha, type Theme } from '@mui/material/styles';
import { type SystemStyleObject } from '@mui/system';

import type { JobTableChromeColors } from '../../jobs/constants';

/**
 * Making @h5web's own controls wear the viewer's chrome.
 *
 * The vendored h5web components are styled with CSS custom properties rather than MUI themes, so matching the
 * stack viewer's flat, square, dark-or-light chrome means setting those variables rather than overriding
 * styles after the fact. `IMATViewer` carries the same recipe for its 2D intensity widget; the 3D window panel
 * uses this copy so the two controls look like one product.
 */
export function h5webControlSx(colors: JobTableChromeColors): SystemStyleObject<Theme> {
  return {
    width: '100%',
    minWidth: 0,
    /*
     * Nothing in this app is `border-box` by default — there is no global reset, which is why `IMATViewer`
     * writes `boxSizing` by hand for the 2D plot. It matters here because these bars are `width: 100%` *and*
     * padded *and* bordered: as content-box the padding and border are added on top of the parent's width, so
     * the control bar came out 22 px wider than the column holding it and the clip cut the right-hand button
     * in half.
     */
    boxSizing: 'border-box',
    color: colors.text,
    '--h5w-toolbar--height': '2.25rem',
    '--h5w-toolbar--bgColor': colors.surface,
    '--h5w-toolbar-label--color': colors.text,
    '--h5w-toolbar-separator--color': colors.border,
    '--h5w-toolbar-popup--bgColor': colors.surface,
    '--h5w-toolbar-input-focus--shadowColor': colors.accent,
    '--h5w-btn-hover--bgColor': colors.hover,
    '--h5w-btn-hover--shadowColor': 'transparent',
    '--h5w-btnRaised--bgColor': colors.header,
    '--h5w-btnRaised--shadowColor': colors.border,
    '--h5w-btnRaised-hover--shadowColor': colors.accent,
    '--h5w-btnPressed--bgColor': alpha(colors.accent, 0.12),
    '--h5w-btnPressed--shadowColor': colors.accent,
    '--h5w-btnPressed-hover--shadowColor': colors.accent,
    '--h5w-domainWidget-popup--bgColor': colors.surface,
    '--h5w-domainControls--colorAlt': colors.text,
    '--h5w-domainControls-boundInput--shadowColor': colors.border,
    '--h5w-domainControls-boundInput-focus--shadowColor': colors.accent,
    '--h5w-domainControls-boundInput-editing--bgColor': colors.header,
    '--h5w-domainControls-boundInput-editing--borderColor': colors.accent,
    '--h5w-domainSlider-track--bgColor': colors.border,
    '--h5w-domainSlider-track--shadowColor': 'transparent',
    '--h5w-domainSlider-dataTrack--bgColor': colors.accent,
    '--h5w-domainSlider-dataTrack--shadowColor': 'transparent',
    '--h5w-domainSlider-thumb--bgColor': colors.accent,
    '--h5w-domainSlider-thumb-auto--bgColor': colors.surface,
    '& button, & button > span': { borderRadius: 0 },
    '& button:focus-visible': { outline: `2px solid ${colors.accent}`, outlineOffset: -2 },
    '& [role="dialog"] > div': { border: `1px solid ${colors.border}`, boxShadow: 'none' },
    '& input[name="bound"]': {
      borderRadius: 0,
      color: colors.text,
      backgroundColor: colors.surface,
      borderColor: colors.border,
    },
    '& button:disabled': { color: alpha(colors.text, 0.42) },
  } as const;
}
