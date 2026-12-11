import { describe, expect, test } from 'vitest';

import { nextResolutionScale } from './renderer';

/**
 * The adaptive resolution decision, tested on its own because the failure modes are all about behaviour over
 * time rather than about any single frame: falling off a cliff, oscillating, or never coming back.
 */
describe('nextResolutionScale', () => {
  test('gives up resolution while frames are slow', () => {
    expect(nextResolutionScale(400, 1)).toBe(0.8);
    expect(nextResolutionScale(121, 0.8)).toBe(0.6);
    expect(nextResolutionScale(2000, 0.6)).toBe(0.4);
  });

  test('never asks for less than half the canvas', () => {
    // Below this the volume stops being a preview and becomes a suggestion, and the intensity window stops
    // meaning anything. Slow is better than useless.
    for (const current of [0.4, 0.3, 0.1]) {
      expect(nextResolutionScale(900, current)).toBe(0.4);
    }
  });

  test('climbs back in smaller steps than it fell, so it cannot oscillate', () => {
    expect(nextResolutionScale(8, 0.4)).toBe(0.5);
    expect(nextResolutionScale(8, 0.9)).toBe(1);
    expect(nextResolutionScale(8, 1)).toBe(1);
  });

  test('leaves well enough alone', () => {
    // A dead band between the two thresholds: a 60 ms frame is neither worth degrading the picture for nor
    // proof that there is headroom to improve it.
    for (const median of [45, 60, 90, 120]) {
      expect(nextResolutionScale(median, 0.7)).toBe(0.7);
    }
  });

  test('rounds to steps that survive a long session', () => {
    let scale = 1;
    for (let i = 0; i < 40; i += 1) scale = nextResolutionScale(500, scale);
    expect(scale).toBe(0.4);
    for (let i = 0; i < 40; i += 1) scale = nextResolutionScale(5, scale);
    expect(scale).toBe(1);
  });
});
