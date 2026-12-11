import { describe, expect, test } from 'vitest';

import { MAX_RAY_STEPS, VOLUME_FRAGMENT_SHADER, VOLUME_VERTEX_SHADER } from './volumeShaders';

/**
 * Static checks on the GLSL.
 *
 * jsdom has no WebGL, so nothing here compiles the shaders; the browser pass does that by rendering. What is
 * worth catching in a second is the class of mistake a compiler would report instantly but that costs a round
 * trip through a person's eyes instead: a uniform referenced in `main` that was never declared (a silent zero,
 * which reads as "the cut plane does nothing"), or a template placeholder that stopped being interpolated.
 */

/** Comments are prose, not code: `uFoo` in a comment is not a reference to a uniform. */
function code(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

function declaredUniforms(source: string): string[] {
  return (code(source).match(/uniform\s+\w+\s+u\w+\s*;/g) ?? []).map((line) =>
    line
      .replace(/^uniform\s+\w+\s+/, '')
      .replace(';', '')
      .trim()
  );
}

describe('volume shaders', () => {
  test('every uniform the fragment shader reads is one it declares', () => {
    const declared = declaredUniforms(VOLUME_FRAGMENT_SHADER);
    const read = code(VOLUME_FRAGMENT_SHADER).match(/\bu[A-Z]\w*/g) ?? [];

    expect(declared.length).toBeGreaterThan(10);
    expect(read.filter((name) => !declared.includes(name))).toEqual([]);
  });

  test('the cut plane arrives as uniforms, because it is drawn inside the march', () => {
    // Not a second mesh and not a second texture: see the header of this file for why it could not be either.
    const declared = declaredUniforms(VOLUME_FRAGMENT_SHADER);
    expect(declared).toEqual(expect.arrayContaining(['uSliceEnabled', 'uSliceZ', 'uSliceOpacity']));
    expect(VOLUME_VERTEX_SHADER).not.toContain('uSlice');
  });

  test('the ray-step cap is interpolated into the loop bound, which GLSL ES requires', () => {
    // A loop bound has to be a compile-time constant, so quality is a capped loop with an early break; if the
    // placeholder ever stops interpolating, the shader stops compiling, and the canvas goes black.
    expect(VOLUME_FRAGMENT_SHADER).toContain(`for (float i = 0.0; i < ${MAX_RAY_STEPS}.0; i += 1.0)`);
    expect(VOLUME_FRAGMENT_SHADER).not.toContain('MAX_RAY_STEPS}');
  });

  test('the sources are plain GLSL, since three.js prepends the version line', () => {
    expect(VOLUME_FRAGMENT_SHADER.trimStart().startsWith('precision')).toBe(true);
    expect(VOLUME_VERTEX_SHADER).toContain('gl_Position');
  });
});
