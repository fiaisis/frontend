import { Box, LinearProgress, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import React from 'react';

import { formatBytes, formatFraction, overallProgress, PHASE_HINTS, PHASE_LABELS, PHASE_ORDER } from './loadingModel';

import type { ProgressAccount } from './loadingModel';
import type { VolumePhase } from './types';
import type { JobTableChromeColors } from '../../jobs/constants';

/**
 * The load's progress, phase by phase.
 *
 * One bar is not enough on its own: the parts of this load differ by four orders of magnitude (a few
 * kilobytes of attributes, a 3 MB preview, a 26 MB volume), and a single percentage cannot tell the user
 * whether it is nearly done or has just discovered another file. So the bar comes with the phase list, and
 * each phase says what it is for when the name alone would be confusing - the preview and the volume look
 * like duplicated work otherwise.
 */

export type VolumeLoadingBarProps = {
  account: ProgressAccount;
  chrome: JobTableChromeColors;
};

const VolumeLoadingBar: React.FC<VolumeLoadingBarProps> = ({ account, chrome }) => {
  const overall = overallProgress(account);
  const seen = new Set(Object.values(account.requests).map((request) => request.phase));
  const phaseState = (phase: VolumePhase): 'done' | 'active' | 'pending' => {
    if (overall.activePhase === phase) return 'active';
    if (overall.donePhases.includes(phase)) return 'done';
    // A phase whose requests were all announced but not started is next, not pending-forever.
    return 'pending';
  };

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 1,
        p: 1.5,
        border: `1px solid ${chrome.border}`,
        borderRadius: 0,
        backgroundColor: chrome.surface,
        color: chrome.text,
      }}
    >
      <Box
        role="progressbar"
        aria-label="Loading 3D preview"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={overall.indeterminate ? undefined : Math.round(overall.fraction * 100)}
        sx={{
          '& .MuiLinearProgress-root': { height: 6, borderRadius: 0, backgroundColor: chrome.header },
          '& .MuiLinearProgress-bar': { borderRadius: 0, backgroundColor: chrome.accent },
        }}
      >
        <LinearProgress
          variant={overall.indeterminate ? 'indeterminate' : 'determinate'}
          value={overall.fraction * 100}
        />
      </Box>

      <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
        <Typography variant="body2" sx={{ fontWeight: 700 }}>
          {overall.activePhase ? PHASE_LABELS[overall.activePhase] : 'Almost ready'}
        </Typography>
        <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums', color: alpha(chrome.text, 0.8) }}>
          {overall.indeterminate ? 'measuring…' : formatFraction(overall.loadedBytes, overall.totalBytes)}
        </Typography>
      </Box>

      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 0.25 }}>
        {PHASE_ORDER.map((phase) => {
          const state = phaseState(phase);
          // The lookup step only exists when the run's preview is still being looked for; after that the list
          // is shown in full, including the phases that have not started, so the user can see what is coming.
          if (phase === 'discover' && !seen.has('discover')) return null;
          return (
            <Box
              component="li"
              key={phase}
              sx={{
                display: 'flex',
                alignItems: 'baseline',
                gap: 1,
                fontSize: '0.75rem',
                color: state === 'pending' ? alpha(chrome.text, 0.5) : chrome.text,
                fontWeight: state === 'active' ? 700 : 400,
              }}
            >
              <Box component="span" aria-hidden sx={{ width: 12, flexShrink: 0, textAlign: 'center' }}>
                {state === 'done' ? '✓' : state === 'active' ? '●' : '○'}
              </Box>
              <Box component="span" sx={{ minWidth: 0 }}>
                {PHASE_LABELS[phase]}
                {PHASE_HINTS[phase] ? (
                  <Box component="span" sx={{ ml: 0.75, color: alpha(chrome.text, 0.55) }}>
                    {PHASE_HINTS[phase]}
                  </Box>
                ) : null}
              </Box>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
};

export default VolumeLoadingBar;

/** A short human summary, for titles and live regions. */
export function describeLoad(account: ProgressAccount): string {
  const overall = overallProgress(account);
  const label = overall.activePhase ? PHASE_LABELS[overall.activePhase] : 'ready';
  const bytes = overall.indeterminate
    ? ''
    : `, ${formatBytes(overall.loadedBytes)} of ${formatBytes(overall.totalBytes ?? 0)}`;
  return `${label}${bytes}`;
}
