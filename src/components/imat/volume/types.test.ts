import { describe, expect, it } from 'vitest';

import {
  VOLUME_PATHS,
  VOLUME_PHASE_HINTS,
  VOLUME_PHASE_LABELS,
  VOLUME_PHASE_ORDER,
  VolumeAssetError,
  failureFromStatus,
} from './types';

describe('failureFromStatus', () => {
  it('separates a refusal from an absence, which is the difference the viewer words differently', () => {
    // Plotting service answers 401 without a token, 403 for another experiment's file and 404 for no
    // asset; collapsing those into one state would tell a user their run has no preview when in fact
    // they may not look, and vice versa.
    expect(failureFromStatus(401)).toBe('unauthorized');
    expect(failureFromStatus(403)).toBe('forbidden');
    expect(failureFromStatus(404)).toBe('missing');
  });

  it('reports anything it cannot name as an error', () => {
    // 400 is deliberately not special here: `find_file` answers 400 for "no such file", and that reading
    // belongs to the discovery call which knows what a 400 means for this particular request.
    for (const status of [undefined, 200, 400, 429, 500, 503]) {
      expect(failureFromStatus(status)).toBe('error');
    }
  });
});

describe('VolumeAssetError', () => {
  it('carries the kind alongside the message, so the panel never parses text', () => {
    const error = new VolumeAssetError('forbidden', 'not allowed to see RB999999');

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('VolumeAssetError');
    expect(error.failure).toBe('forbidden');
    expect(error.message).toBe('not allowed to see RB999999');
  });
});

describe('the asset layout the writer produces', () => {
  it('names the datasets autoreduction writes, so a rename is caught here and not in a blank viewer', () => {
    expect(VOLUME_PATHS).toEqual({
      volume: '/entry/data/tomography',
      preview: '/entry/data/tomography_preview',
      histogram: '/entry/histogram',
      histogramCounts: '/entry/histogram/counts',
      histogramEdges: '/entry/histogram/edges',
      provenance: '/entry/provenance',
    });
  });
});

describe('the loading phases the progress bar walks', () => {
  it('starts by looking for the file and ends with the upload the viewer reports itself', () => {
    expect(VOLUME_PHASE_ORDER[0]).toBe('discover');
    expect(VOLUME_PHASE_ORDER[VOLUME_PHASE_ORDER.length - 1]).toBe('upload');
  });

  it('has something to say about every phase, in both directions', () => {
    // The bar renders the phase label for whichever step it is on; a missing or duplicated label shows up
    // as a blank or repeated step, which reads as a stalled download.
    const labels = VOLUME_PHASE_ORDER.map((phase) => VOLUME_PHASE_LABELS[phase]);
    expect(labels.every((label) => label.length > 0)).toBe(true);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('only hints at phases that exist', () => {
    // Hints are optional, so TypeScript cannot catch a typo in one of these keys.
    for (const phase of Object.keys(VOLUME_PHASE_HINTS)) {
      expect(VOLUME_PHASE_ORDER).toContain(phase);
    }
  });
});
