import { Box, Chip, CircularProgress, Tooltip, Typography } from '@mui/material';
import { alpha, Theme, useTheme } from '@mui/material/styles';
import React from 'react';

import { LiveDataProcessorState } from '../../lib/plottingServiceAPI';
import { getJobTableChromeColors, JOB_TABLE_TOOLBAR_CONTROL_HEIGHT } from '../jobs/constants';

export interface LiveDataProcessorStatusProps {
  status: LiveDataProcessorState | null;
  isStale: boolean;
  isFileStreamConnected: boolean;
}

type StatusTone = 'success' | 'info' | 'warning' | 'error' | 'neutral';

interface StatusPresentation {
  label: string;
  tone: StatusTone;
  showSpinner?: boolean;
}

const formatLag = (lagSeconds: number | null): string | null => {
  if (lagSeconds === null || Number.isNaN(lagSeconds)) {
    return null;
  }
  if (lagSeconds < 60) {
    return `${Math.round(lagSeconds)}s`;
  }
  const minutes = Math.floor(lagSeconds / 60);
  const seconds = Math.round(lagSeconds % 60);
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
};

const getStatusPresentation = (
  status: LiveDataProcessorState | null,
  isStale: boolean,
  isFileStreamConnected: boolean
): StatusPresentation => {
  if (!status) {
    return {
      label: isFileStreamConnected ? 'Connected' : 'Disconnected',
      tone: isFileStreamConnected ? 'success' : 'error',
    };
  }

  if (isStale) {
    return { label: 'Stale', tone: 'warning' };
  }

  switch (status.state) {
    case 'real_time':
      return { label: 'Real-time', tone: 'success' };
    case 'catching_up': {
      const lag = formatLag(status.lag_seconds);
      return { label: lag ? `Catching up · ${lag}` : 'Catching up', tone: 'info' };
    }
    case 'reducing':
      return { label: 'Reducing', tone: 'info', showSpinner: true };
    case 'initializing_workspace':
      return { label: 'Initializing', tone: 'info', showSpinner: true };
    case 'idle':
      return { label: 'Idle', tone: 'neutral' };
    case 'waiting_for_run':
      return { label: 'Waiting for run', tone: 'warning' };
    case 'shutting_down':
      return { label: 'Shutting down', tone: 'warning' };
    case 'error':
      return { label: 'Error', tone: 'error' };
    default:
      return { label: status.state, tone: 'neutral' };
  }
};

const getToneColor = (tone: StatusTone, theme: Theme, fallbackText: string): string => {
  const isDark = theme.palette.mode === 'dark';
  switch (tone) {
    case 'success':
      return isDark ? theme.palette.success.light : theme.palette.success.dark;
    case 'info':
      return isDark ? theme.palette.info.light : theme.palette.info.dark;
    case 'warning':
      return isDark ? theme.palette.warning.light : theme.palette.warning.dark;
    case 'error':
      return isDark ? theme.palette.error.light : theme.palette.error.dark;
    case 'neutral':
    default:
      return alpha(fallbackText, 0.78);
  }
};

const formatTimestamp = (iso: string | null): string | null => {
  if (!iso) {
    return null;
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
};

const LiveDataProcessorStatus: React.FC<LiveDataProcessorStatusProps> = ({
  status,
  isStale,
  isFileStreamConnected,
}): JSX.Element => {
  const theme = useTheme();
  const chrome = getJobTableChromeColors(theme.palette.mode);
  const presentation = getStatusPresentation(status, isStale, isFileStreamConnected);
  const toneColor = getToneColor(presentation.tone, theme, chrome.text);

  const tooltipLines: string[] = [];
  if (status) {
    tooltipLines.push(`Processor state: ${status.state}${isStale ? ' (stale)' : ''}`);
    if (status.run_name) {
      tooltipLines.push(`Run: ${status.run_name}`);
    }
    if (status.run_title) {
      tooltipLines.push(`Title: ${status.run_title}`);
    }
    if (status.run_start_timestamp) {
      tooltipLines.push(`Started: ${status.run_start_timestamp} UTC`);
    }
    if (status.event_count !== null) {
      tooltipLines.push(`Events: ${status.event_count.toLocaleString()}`);
    }
    if (status.lag_seconds !== null) {
      tooltipLines.push(`Lag: ${status.lag_seconds.toFixed(1)}s`);
    }
    const lastReduction = formatTimestamp(status.last_reduction_at);
    if (lastReduction) {
      tooltipLines.push(`Last reduction: ${lastReduction}`);
    }
    if (status.detail) {
      tooltipLines.push(`Detail: ${status.detail}`);
    }
  }
  tooltipLines.push(`File stream: ${isFileStreamConnected ? 'Connected' : 'Disconnected'}`);

  const tooltipContent = (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25, py: 0.25 }}>
      {tooltipLines.map((line) => (
        <Typography key={line} variant="caption" sx={{ display: 'block', lineHeight: 1.4 }}>
          {line}
        </Typography>
      ))}
    </Box>
  );

  return (
    <Tooltip title={tooltipContent} arrow placement="bottom-start">
      <Box
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 1,
          minWidth: 0,
          maxWidth: '100%',
        }}
      >
        <Chip
          label={presentation.label}
          size="small"
          variant="outlined"
          role="status"
          icon={
            presentation.showSpinner ? (
              <CircularProgress size={12} thickness={5} sx={{ color: `${toneColor} !important`, ml: 1 }} />
            ) : undefined
          }
          sx={{
            flex: '0 0 auto',
            minWidth: 112,
            minHeight: JOB_TABLE_TOOLBAR_CONTROL_HEIGHT,
            borderRadius: 0,
            borderColor: alpha(toneColor, 0.5),
            backgroundColor: alpha(toneColor, 0.08),
            color: toneColor,
            fontWeight: 500,
            '& .MuiChip-label': { px: 1.5 },
          }}
        />
        {status?.run_name && (
          <Box
            data-testid="live-data-active-run"
            sx={{
              display: 'inline-flex',
              alignItems: 'baseline',
              gap: 0.75,
              minWidth: 0,
              maxWidth: { xs: 200, sm: 340, md: 440 },
              px: 1,
              minHeight: JOB_TABLE_TOOLBAR_CONTROL_HEIGHT,
              border: `1px solid ${chrome.border}`,
              backgroundColor: chrome.surface,
              boxSizing: 'border-box',
              overflow: 'hidden',
            }}
          >
            <Typography
              variant="body2"
              component="span"
              sx={{
                fontWeight: 600,
                color: chrome.text,
                whiteSpace: 'nowrap',
                flexShrink: 0,
                lineHeight: `${JOB_TABLE_TOOLBAR_CONTROL_HEIGHT - 2}px`,
              }}
            >
              {status.run_name}
            </Typography>
            {status.run_title && (
              <Typography
                variant="body2"
                component="span"
                sx={{
                  color: alpha(chrome.text, 0.75),
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  minWidth: 0,
                  lineHeight: `${JOB_TABLE_TOOLBAR_CONTROL_HEIGHT - 2}px`,
                }}
              >
                {status.run_title}
              </Typography>
            )}
          </Box>
        )}
      </Box>
    </Tooltip>
  );
};

export default LiveDataProcessorStatus;
