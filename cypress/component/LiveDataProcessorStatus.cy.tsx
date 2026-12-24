import { Box, Stack, Typography } from '@mui/material';
import { createTheme, ThemeProvider } from '@mui/material/styles';
import { mount } from 'cypress/react';
import React from 'react';
import { MemoryRouter, Route } from 'react-router-dom';

import LiveDataProcessorStatus from '../../src/components/experimentViewer/LiveDataProcessorStatus';
import { getJobTableChromeColors } from '../../src/components/jobs/constants';
import { LiveDataProcessorState } from '../../src/lib/plottingServiceAPI';
import LiveData from '../../src/pages/LiveData';

const makeState = (overrides: Partial<LiveDataProcessorState>): LiveDataProcessorState => ({
  state: 'real_time',
  instrument: 'MERLIN',
  run_name: 'MERLIN00075560',
  run_title: 'Vanadium standard Ei=25meV',
  run_start_timestamp: '2026-11-26 09:54:39',
  run_start_time_ms: 1795686879000,
  updated_at: '2026-11-26T10:15:02+00:00',
  lag_seconds: 0.4,
  event_count: 1245000,
  last_reduction_at: '2026-11-26T10:15:00+00:00',
  detail: null,
  ...overrides,
});

const STATUS_SHOWCASE: Array<{
  heading: string;
  status: LiveDataProcessorState | null;
  isStale: boolean;
  isFileStreamConnected: boolean;
}> = [
  {
    heading: 'Real-time',
    status: makeState({ state: 'real_time', lag_seconds: 0.4 }),
    isStale: false,
    isFileStreamConnected: true,
  },
  {
    heading: 'Catching up',
    status: makeState({ state: 'catching_up', lag_seconds: 42.3 }),
    isStale: false,
    isFileStreamConnected: true,
  },
  {
    heading: 'Reducing',
    status: makeState({ state: 'reducing' }),
    isStale: false,
    isFileStreamConnected: true,
  },
  {
    heading: 'Idle (IBEX waiting / paused)',
    status: makeState({ state: 'idle', lag_seconds: 0.2 }),
    isStale: false,
    isFileStreamConnected: true,
  },
  {
    heading: 'Initializing workspace',
    status: makeState({ state: 'initializing_workspace', event_count: null }),
    isStale: false,
    isFileStreamConnected: true,
  },
  {
    heading: 'Waiting for run',
    status: makeState({ state: 'waiting_for_run', run_name: null, run_title: null, event_count: null }),
    isStale: false,
    isFileStreamConnected: true,
  },
  {
    heading: 'Error',
    status: makeState({ state: 'error', detail: 'Kafka broker connection lost' }),
    isStale: false,
    isFileStreamConnected: false,
  },
  {
    heading: 'Stale heartbeat',
    status: makeState({ state: 'real_time' }),
    isStale: true,
    isFileStreamConnected: true,
  },
];

const mountShowcase = (mode: 'light' | 'dark'): void => {
  const theme = createTheme({ palette: { mode } });
  const chrome = getJobTableChromeColors(mode);

  mount(
    <ThemeProvider theme={theme}>
      <Box
        sx={{
          p: 3,
          minHeight: '100vh',
          backgroundColor: theme.palette.background.default,
          color: chrome.text,
        }}
      >
        <Typography variant="h6" sx={{ mb: 2, fontWeight: 600 }}>
          Live Data Processor States ({mode} mode)
        </Typography>
        <Stack spacing={1.5}>
          {STATUS_SHOWCASE.map((item) => (
            <Box
              key={item.heading}
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 2,
                p: 1.5,
                border: `1px solid ${chrome.border}`,
                backgroundColor: chrome.surface,
              }}
            >
              <Typography variant="body2" sx={{ width: 220, flexShrink: 0, fontWeight: 500 }}>
                {item.heading}
              </Typography>
              <LiveDataProcessorStatus
                status={item.status}
                isStale={item.isStale}
                isFileStreamConnected={item.isFileStreamConnected}
              />
            </Box>
          ))}
        </Stack>
      </Box>
    </ThemeProvider>
  );
};

describe('LiveDataProcessorStatus', () => {
  beforeEach(() => {
    cy.viewport(960, 740);
  });

  it('renders all processor states and tooltip details in light mode', () => {
    mountShowcase('light');
    cy.contains('[role="status"]', 'Real-time').should('be.visible');
    cy.contains('[role="status"]', 'Catching up · 42s').should('be.visible');
    cy.contains('[role="status"]', 'Reducing').should('be.visible');
    cy.contains('[role="status"]', 'Idle').should('be.visible');
    cy.contains('[role="status"]', 'Error').should('be.visible');
    cy.contains('[role="status"]', 'Stale').should('be.visible');
    cy.screenshot('live-data-processor-states-light', { capture: 'viewport' });

    cy.contains('[role="status"]', 'Catching up · 42s').trigger('mouseover');
    cy.contains('Events: 1,245,000').should('be.visible');
    cy.contains('File stream: Connected').should('be.visible');
    cy.screenshot('live-data-processor-states-tooltip', { capture: 'viewport' });
  });

  it('renders all processor states cleanly in dark mode', () => {
    mountShowcase('dark');
    cy.contains('[role="status"]', 'Real-time').should('be.visible');
    cy.contains('[role="status"]', 'Idle').should('be.visible');
    cy.screenshot('live-data-processor-states-dark', { capture: 'viewport' });
  });

  (['light', 'dark'] as const).forEach((mode) => {
    it(`renders a single processor status badge and tooltip in context on the LiveData page (${mode} mode)`, () => {
      cy.viewport(1280, 760);
      const liveState = makeState({
        state: 'real_time',
        lag_seconds: 0.4,
        updated_at: new Date().toISOString(),
      });

      cy.intercept('GET', '**/live-data/instruments', ['MARI', 'MERLIN']).as('getInstruments');
      cy.intercept('GET', '**/live-data/MERLIN/status', liveState).as('getStatus');
      cy.intercept('GET', '**/live/live-data/MERLIN/files', ['MERLIN00075560_live.nxs', 'MERLIN00075560_ei25.nxs']).as(
        'getFiles'
      );

      const theme = createTheme({ palette: { mode } });
      mount(
        <ThemeProvider theme={theme}>
          <Box sx={{ minHeight: '100vh', backgroundColor: theme.palette.background.default }}>
            <MemoryRouter initialEntries={['/live-data/MERLIN']}>
              <Route path="/live-data/:instrumentName?">
                <LiveData />
              </Route>
            </MemoryRouter>
          </Box>
        </ThemeProvider>
      );

      cy.wait('@getStatus');
      cy.contains('[role="status"]', 'Real-time').should('be.visible');
      cy.get('[data-testid="live-data-active-run"]').should('contain', 'MERLIN00075560');
      cy.screenshot(`live-data-page-${mode}`, { capture: 'viewport' });

      cy.contains('[role="status"]', 'Real-time').trigger('mouseover');
      cy.contains('Events: 1,245,000').should('be.visible');
      cy.screenshot(`live-data-page-${mode}-tooltip`, { capture: 'viewport' });
    });
  });
});
