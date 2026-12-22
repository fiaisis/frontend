import { describe, expect, test } from 'vitest';

import { getHeatmapVisKey } from './FiaNxHeatmapContainer';
import { type AxisDef } from '../../h5web/packages/app/src/vis-packs/nexus/models';

/** An NX axis scale, as far as the key is concerned: it only cares which dataset the axis is. */
const axisDef = (path: string): AxisDef => ({ dataset: { path } }) as AxisDef;

describe('getHeatmapVisKey', () => {
  test('changes when the axis plotted along y changes, so the view is decided again', () => {
    const withK = getHeatmapVisKey('/S/signal', axisDef('/S/H'), axisDef('/S/K'));
    const withE = getHeatmapVisKey('/S/signal', axisDef('/S/H'), axisDef('/S/E'));

    // `H`/`K` are both `rtu` and `H`/`E` are not, which is exactly the difference that H5Web's
    // captured `keepRatio` suggestion must not be allowed to carry over from one to the other.
    expect(withE).not.toBe(withK);
  });

  test('changes when the axis plotted along x, or the signal, changes', () => {
    const key = getHeatmapVisKey('/S/signal', axisDef('/S/H'), axisDef('/S/K'));

    expect(getHeatmapVisKey('/S/signal', axisDef('/S/L'), axisDef('/S/K'))).not.toBe(key);
    expect(getHeatmapVisKey('/S/aux', axisDef('/S/H'), axisDef('/S/K'))).not.toBe(key);
  });

  test('does not change while only the slice moves, so zooming survives it', () => {
    // The key is built from the axis scales, not from the dimension mapping, whose slice indices
    // change every time a slice slider moves.
    expect(getHeatmapVisKey('/S/signal', axisDef('/S/H'), axisDef('/S/K'))).toBe(
      getHeatmapVisKey('/S/signal', axisDef('/S/H'), axisDef('/S/K'))
    );
  });

  test('copes with a dimension that has no axis scale', () => {
    expect(getHeatmapVisKey('/S/signal', undefined, axisDef('/S/K'))).toContain('/S/signal');
    expect(getHeatmapVisKey('/S/signal', undefined, undefined)).toBe('/S/signal||');
  });
});
