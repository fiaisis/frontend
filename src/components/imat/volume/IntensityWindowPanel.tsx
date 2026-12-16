import '@h5web/lib/styles.css';

import { DomainWidget, ScaleType, Toolbar } from '@h5web/lib';
import { Box, Button, TextField, ToggleButton, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import React from 'react';

import { h5webControlSx } from './h5webControls';
import { clampWindow } from './intensityModel';
import { boundToText, domainFraction, windowDecimals } from './scale';
import VoxelHistogram from './VoxelHistogram';

import type { VolumeHistogram } from './types';
import type { JobTableChromeColors } from '../../jobs/constants';
import type { Domain } from '@h5web/shared/vis-models';

/**
 * The intensity window, which is the control that decides whether an IMAT tomogram looks like anything.
 *
 * FBP reconstructions put most of their voxels in a narrow band with a long tail, so the difference between a
 * useful window and the full range is the difference between seeing the sample and seeing grey. That is why
 * this is the primary control rather than an option buried in a menu, and why it is bigger than the 2D slice
 * viewer's equivalent: the histogram is drawn from the counts reduction stored in the asset, so the shape is
 * visible without the browser histogramming sixteen million voxels.
 *
 * Two ways to drive it, deliberately:
 *   - the h5web slider and its edit popup, which is what pointer users expect and matches the 2D viewer;
 *   - plain number fields, because h5web's slider thumbs are mouse-only, and a keyboard user needs to be able
 *     to set the window at all.
 *
 * Everything here is in the file's own units - the same numbers the 2D slice viewer prints - so a value read
 * off a TIFF can be typed straight into these fields. `loader.ts` converts the asset's attributes on the way in
 * and nothing converts on the way out; the renderer is handed these same numbers.
 */

/**
 * What the spin arrows on the two fields move by: a two-hundredth of the data range.
 *
 * The floor used to be `1`, which is nothing at all on an asset whose whole volume spans 0.007 - one press
 * travelled further than the data is wide, clamped back to the edge it started from, and the arrows appeared
 * dead. `any` is not used because browsers then fall back to a step of 1 anyway.
 */
const spinStep = (span: number): number => (span > 0 ? Number((span / 200).toPrecision(2)) : 1);

/**
 * A typed bound, snapped to a value the file can hold.
 *
 * The units on show are integers stored in the asset, so `20984.4` is not a place a window can sit: keeping the
 * fraction would leave the field reading a number the file cannot contain, disagreeing with itself on the next
 * render. Safe to assume because `loader.ts` refuses a volume whose voxels are not 16-bit integers - if that
 * ever changes, this is the line that has to change with it.
 */
const wholeFileUnit = (value: number): number => Math.round(value);

export type IntensityWindowPanelProps = {
  /** Voxel counts in the asset, edges in the file's own units, so the axis and the window agree. */
  histogram: VolumeHistogram | null;
  /** Full data range, in the file's own units. */
  dataDomain: Domain;
  /** The window reduction suggested for this volume. */
  suggested: Domain;
  /** A window fitted to the sample from the histogram, and how it was arrived at. */
  autoWindow: Domain;
  autoReason: string;
  /** Share of voxels inside the current window, when a histogram exists to work it out from. */
  voxelFraction: number | null;
  /** The value the reduction called the surrounding medium, marked on the histogram. */
  air: number | null;
  intensityWindow: Domain;
  onWindowChange: (domain: Domain) => void;
  invert: boolean;
  onInvertChange: (invert: boolean) => void;
  chrome: JobTableChromeColors;
  disabled?: boolean;
};

const IntensityWindowPanel: React.FC<IntensityWindowPanelProps> = ({
  histogram,
  dataDomain,
  suggested,
  autoWindow,
  autoReason,
  voxelFraction,
  air,
  intensityWindow,
  onWindowChange,
  invert,
  onInvertChange,
  chrome,
  disabled = false,
}) => {
  // Editing a bound should not fight the keyboard: hold the text being typed, commit on blur or Enter. The
  // text follows the domain whenever the domain actually changes, which is what these two constants are for.
  //
  // The precision comes from the data range, and it matters. These two lines used to say `String(Math.round(...))`,
  // which is harmless while an asset counts neutrons in the thousands and destroys one that does not: on
  // `IMAT00041014`, whose window runs -0.111247 to -0.107998, both fields displayed `0`, and offering that text
  // back committed a bound of zero, which `clampWindow` accepted by pinning it to the top of the data and
  // swapping the bounds. The window then sat on the brightest 11 % of the volume and looked like a broken viewer.
  const decimals = windowDecimals(dataDomain);
  const lowValue = boundToText(intensityWindow[0], decimals);
  const highValue = boundToText(intensityWindow[1], decimals);
  const [lowText, setLowText] = React.useState<string>(lowValue);
  const [highText, setHighText] = React.useState<string>(highValue);
  React.useEffect(() => setLowText(lowValue), [lowValue]);
  React.useEffect(() => setHighText(highValue), [highValue]);

  // One way out of this component, and it clamps. See `clampWindow` for why that has to be here rather than
  // left to each control: the histogram markers, the domain editor and the two fields do not agree on how far
  // they are allowed to go, and only the fields were checking.
  const applyWindow = React.useCallback(
    (low: number, high: number) => onWindowChange(clampWindow([low, high], dataDomain)),
    [onWindowChange, dataDomain]
  );

  const commitLow = (): void => {
    const parsed = wholeFileUnit(Number(lowText));
    // Say what was applied, not what was typed: if the typed value clamps to the bound that is already set,
    // the state does not change, no effect runs, and a field reading 900000 would stay reading 900000 while
    // the window quietly sat at the top of the data.
    const next = Number.isFinite(parsed)
      ? clampWindow([parsed, intensityWindow[1]], dataDomain)[0]
      : intensityWindow[0];
    setLowText(boundToText(next, decimals));
    applyWindow(next, intensityWindow[1]);
  };

  const commitHigh = (): void => {
    const parsed = wholeFileUnit(Number(highText));
    const next = Number.isFinite(parsed)
      ? clampWindow([intensityWindow[0], parsed], dataDomain)[1]
      : intensityWindow[1];
    setHighText(boundToText(next, decimals));
    applyWindow(intensityWindow[0], next);
  };

  const span = dataDomain[1] - dataDomain[0];
  const lowPercent = domainFraction(intensityWindow[0], dataDomain) * 100;
  const highPercent = domainFraction(intensityWindow[1], dataDomain) * 100;
  const widthPercent = Math.max(0, highPercent - lowPercent);
  const shareText =
    voxelFraction === null
      ? null
      : `${(voxelFraction * 100).toFixed(voxelFraction > 0.001 && voxelFraction < 0.01 ? 2 : 1)} % of voxels in window`;

  const fieldSx = {
    '& .MuiOutlinedInput-root': {
      height: 30,
      borderRadius: 0,
      fontSize: '0.8125rem',
      color: chrome.text,
      backgroundColor: chrome.surface,
      '& fieldset': { borderColor: chrome.border },
      '&:hover fieldset': { borderColor: chrome.accent },
    },
    '& .MuiInputLabel-root': { color: alpha(chrome.text, 0.7), fontSize: '0.8125rem' },
  } as const;

  return (
    <Box
      component="section"
      aria-label="Intensity window"
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 1,
        p: 1.25,
        border: `1px solid ${chrome.border}`,
        borderRadius: 0,
        backgroundColor: chrome.surface,
        color: chrome.text,
        minWidth: 0,
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 1 }}>
        <Typography variant="overline" sx={{ fontWeight: 700, letterSpacing: '0.06em' }}>
          Intensity window
        </Typography>
        <Typography variant="caption" sx={{ color: alpha(chrome.text, 0.75), fontVariantNumeric: 'tabular-nums' }}>
          {widthPercent.toFixed(widthPercent < 1 ? 2 : 1)} % of range
        </Typography>
      </Box>

      <Box
        sx={{
          border: `1px solid ${chrome.border}`,
          backgroundColor: alpha(chrome.header, 0.35),
          p: 0.5,
        }}
      >
        {histogram ? (
          <VoxelHistogram
            histogram={histogram}
            dataDomain={dataDomain}
            intensityWindow={intensityWindow}
            air={air}
            onEdgeChange={(edge, value) =>
              applyWindow(edge === 'low' ? value : intensityWindow[0], edge === 'high' ? value : intensityWindow[1])
            }
            chrome={chrome}
            disabled={disabled}
          />
        ) : (
          <Box
            sx={{
              height: 84,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              px: 1,
              textAlign: 'center',
            }}
          >
            <Typography variant="caption" sx={{ color: alpha(chrome.text, 0.6) }}>
              This asset has no histogram, so the window has no shape to show. Move it with the fields below.
            </Typography>
          </Box>
        )}
      </Box>

      <Box sx={h5webControlSx(chrome)}>
        <Toolbar>
          <DomainWidget
            dataDomain={dataDomain}
            customDomain={[
              intensityWindow[0] === dataDomain[0] ? null : intensityWindow[0],
              intensityWindow[1] === dataDomain[1] ? null : intensityWindow[1],
            ]}
            scaleType={ScaleType.Linear}
            disabled={disabled}
            onCustomDomainChange={(domain) => applyWindow(domain[0] ?? dataDomain[0], domain[1] ?? dataDomain[1])}
          />
        </Toolbar>
      </Box>

      <Box sx={{ display: 'flex', gap: 1 }}>
        <TextField
          label="Low"
          size="small"
          type="number"
          inputMode="decimal"
          disabled={disabled}
          value={lowText}
          onChange={(event) => setLowText(event.target.value)}
          onBlur={commitLow}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commitLow();
          }}
          sx={{ ...fieldSx, flex: '1 1 0', minWidth: 0 }}
          slotProps={{ htmlInput: { 'aria-label': 'Window minimum', step: spinStep(span) } }}
        />
        <TextField
          label="High"
          size="small"
          type="number"
          inputMode="decimal"
          disabled={disabled}
          value={highText}
          onChange={(event) => setHighText(event.target.value)}
          onBlur={commitHigh}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commitHigh();
          }}
          sx={{ ...fieldSx, flex: '1 1 0', minWidth: 0 }}
          slotProps={{ htmlInput: { 'aria-label': 'Window maximum', step: spinStep(span) } }}
        />
      </Box>

      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        <Tooltip title={`From the histogram: ${autoReason}.`} placement="top">
          <span style={{ flex: '1 1 auto' }}>
            <Button
              size="small"
              variant="outlined"
              disabled={disabled}
              onClick={() => applyWindow(autoWindow[0], autoWindow[1])}
              sx={{
                borderRadius: 0,
                borderColor: chrome.accent,
                color: chrome.accent,
                whiteSpace: 'nowrap',
                '&:hover': { borderColor: chrome.accent },
              }}
            >
              Auto window
            </Button>
          </span>
        </Tooltip>
        <Tooltip title="The window the reduction chose for this volume, range and all" placement="top">
          <span style={{ flex: '1 1 auto' }}>
            <Button
              size="small"
              variant="outlined"
              disabled={disabled}
              onClick={() => applyWindow(suggested[0], suggested[1])}
              sx={{
                borderRadius: 0,
                borderColor: chrome.border,
                color: chrome.text,
                whiteSpace: 'nowrap',
                '&:hover': { borderColor: chrome.accent, color: chrome.accent },
              }}
            >
              Reduction
            </Button>
          </span>
        </Tooltip>
        <Tooltip title="Show every value, including the long tail">
          <span style={{ flex: '1 1 auto' }}>
            <Button
              size="small"
              variant="outlined"
              disabled={disabled}
              onClick={() => onWindowChange([dataDomain[0], dataDomain[1]])}
              sx={{
                borderRadius: 0,
                borderColor: chrome.border,
                color: chrome.text,
                whiteSpace: 'nowrap',
                '&:hover': { borderColor: chrome.accent, color: chrome.accent },
              }}
            >
              Full range
            </Button>
          </span>
        </Tooltip>
        <Tooltip title="Flip which end of the window is bright">
          <ToggleButton
            value="invert"
            size="small"
            aria-label="Invert"
            selected={invert}
            disabled={disabled}
            onChange={() => onInvertChange(!invert)}
            sx={{
              borderRadius: 0,
              borderColor: chrome.border,
              color: chrome.text,
              textTransform: 'none',
              '&.Mui-selected': {
                color: chrome.accent,
                backgroundColor: alpha(chrome.accent, 0.12),
                '&:hover': { backgroundColor: alpha(chrome.accent, 0.18) },
              },
            }}
          >
            Invert
          </ToggleButton>
        </Tooltip>
      </Box>

      <Typography variant="caption" sx={{ color: alpha(chrome.text, 0.7), fontVariantNumeric: 'tabular-nums' }}>
        {intensityWindow[0].toFixed(decimals)} ({lowPercent.toFixed(1)} %) to {intensityWindow[1].toFixed(decimals)} (
        {highPercent.toFixed(1)} %)
        {shareText ? ` · ${shareText}` : ''}
      </Typography>
    </Box>
  );
};

export default IntensityWindowPanel;
