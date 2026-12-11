import { Box, Slider, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import React from 'react';

import { describeSlice, describeSliceControl } from './slicePlane';

import type { SliceRange, SliceSide } from './slicePlane';
import type { JobTableChromeColors } from '../../jobs/constants';
import type { SxProps } from '@mui/material/styles';

type SliceScrubberProps = {
  chrome: JobTableChromeColors;
  enabled: boolean;
  /** 0-based plane within the level on screen. */
  index: number;
  /** Planes in the level on screen: 256 for a 2048-slice run at full preview, 128 at quick. */
  count: number;
  /** Slice-axis downsample of that level, for naming the source slices. */
  stride: number;
  /** Slices in the run, or 0 when the asset does not say. */
  sourceCount: number;
  hidden: SliceSide;
  opacity: number;
  /** Whether the slice is stretched across the intensity window or across the whole run. */
  range: SliceRange;
  onEnabledChange: (enabled: boolean) => void;
  onIndexChange: (index: number) => void;
  onHiddenChange: (hidden: SliceSide) => void;
  onOpacityChange: (opacity: number) => void;
  onRangeChange: (range: SliceRange) => void;
  disabled: boolean;
};

/** Caption style shared with the control bar: an unnamed group of buttons is not a control people find. */
const Caption: React.FC<{ label: string; chrome: JobTableChromeColors }> = ({ label, chrome }) => (
  <Typography
    variant="caption"
    sx={{
      color: alpha(chrome.text, 0.6),
      textTransform: 'uppercase',
      letterSpacing: '0.06em',
      whiteSpace: 'nowrap',
    }}
  >
    {label}
  </Typography>
);

const buttonSx = (chrome: JobTableChromeColors): SxProps => ({
  borderRadius: 0,
  borderColor: chrome.border,
  color: chrome.text,
  textTransform: 'none' as const,
  fontSize: '0.75rem',
  px: 1.25,
  '&.Mui-selected': {
    color: chrome.accent,
    backgroundColor: alpha(chrome.accent, 0.12),
    boxShadow: `inset 0 -2px 0 ${chrome.accent}`,
    fontWeight: 700,
  },
  '&.Mui-disabled': { color: alpha(chrome.text, 0.42) },
});

/**
 * The cut plane, in a strip under the canvas.
 *
 * Under the picture rather than in the docked column because the slider wants width: 256 planes in a 400 px
 * column is 1.5 px per slice, where the drag stops being a way to move through a sample and becomes a way to
 * lose the one you had. The number is deliberately the plainest thing on the strip — the plane is a position,
 * and a reviewer quoting a feature needs to be able to say which one.
 *
 * The plane is stated in preview planes, not source slices, because those are the positions that exist; the
 * source slices behind each one are spelled out in the small line above the rail. Beside the rail that string
 * was the widest thing in the strip and the controls wrapped to two lines on a 1080p screen.
 */
const SliceScrubber: React.FC<SliceScrubberProps> = ({
  chrome,
  enabled,
  index,
  count,
  stride,
  sourceCount,
  hidden,
  opacity,
  range,
  onEnabledChange,
  onIndexChange,
  onHiddenChange,
  onOpacityChange,
  onRangeChange,
  disabled,
}) => {
  const planes = Math.max(1, count);
  const stuck = disabled || planes < 2;

  return (
    <Box
      role="group"
      aria-label="Cut plane"
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 1.25,
        px: 1.25,
        py: 0.25,
        borderTop: `1px solid ${chrome.border}`,
        backgroundColor: chrome.surface,
        color: chrome.text,
      }}
    >
      <Caption label="Cut plane" chrome={chrome} />
      <ToggleButton value="slice" selected={enabled} onChange={() => onEnabledChange(!enabled)} sx={buttonSx(chrome)}>
        {enabled ? 'On' : 'Off'}
      </ToggleButton>

      <Box sx={{ flex: '1 1 140px', minWidth: 130, mx: 0.5 }}>
        {/*
          The plane's position, in a small line above its rail. As a column beside the rail it was the widest
          thing in the strip and pushed the opacity slider onto a second line at 1080p; above the rail it costs
          no width and sits where the eye already is while dragging. Tabular figures so the line does not twitch
          as the numbers change, and it ellipsises instead of wrapping so the rail itself never moves - the whole
          string stays available on hover and in the slider's accessible name.
        */}
        <Typography
          variant="caption"
          title={describeSlice(index, planes, stride, sourceCount)}
          sx={{
            display: 'block',
            fontSize: '0.625rem',
            lineHeight: 1.2,
            mb: -0.5,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            color: alpha(chrome.text, 0.75),
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {describeSlice(index, planes, stride, sourceCount)}
        </Typography>
        <Slider
          aria-label={describeSliceControl(index, planes, stride, sourceCount, hidden)}
          size="small"
          min={0}
          max={planes - 1}
          step={1}
          value={index}
          disabled={stuck}
          onChange={(_event, value) => onIndexChange(value as number)}
          sx={{ color: chrome.accent }}
        />
      </Box>

      <Caption label="Hide" chrome={chrome} />
      <ToggleButtonGroup
        size="small"
        exclusive
        value={hidden}
        disabled={stuck}
        aria-label="Which side of the plane to hide"
        onChange={(_event, next) => next && onHiddenChange(next)}
      >
        <ToggleButton value="above" sx={buttonSx(chrome)}>
          Above
        </ToggleButton>
        <ToggleButton value="below" sx={buttonSx(chrome)}>
          Below
        </ToggleButton>
      </ToggleButtonGroup>

      <Caption label="Slice range" chrome={chrome} />
      <Tooltip
        title={
          'Window paints the slice through the intensity window, so it and the volume agree about what counts ' +
          'as material. Full data stretches it across the whole run instead, and leaves the volume and its ' +
          'window exactly as they are.'
        }
      >
        <ToggleButtonGroup
          size="small"
          exclusive
          value={range}
          disabled={stuck}
          aria-label="Value range the slice is drawn from"
          onChange={(_event, next) => next && onRangeChange(next)}
        >
          <ToggleButton value="window" sx={buttonSx(chrome)}>
            Window
          </ToggleButton>
          <ToggleButton value="full" sx={buttonSx(chrome)}>
            Full data
          </ToggleButton>
        </ToggleButtonGroup>
      </Tooltip>

      <Tooltip title="Fade the plane to see the volume behind it. Fully transparent still cuts the volume in half.">
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, width: 178 }}>
          <Caption label="Plane" chrome={chrome} />
          <Slider
            aria-label="Plane opacity"
            size="small"
            min={0}
            max={1}
            step={0.05}
            value={opacity}
            disabled={stuck}
            valueLabelDisplay="off"
            onChange={(_event, value) => onOpacityChange(value as number)}
            sx={{ color: chrome.accent }}
          />
          <Typography
            variant="caption"
            sx={{ color: alpha(chrome.text, 0.75), width: 34, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}
          >
            {Math.round(opacity * 100)}%
          </Typography>
        </Box>
      </Tooltip>
    </Box>
  );
};

export default SliceScrubber;
