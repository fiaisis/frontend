import { Box } from '@mui/material';
import { mount } from 'cypress/react';
import React from 'react';

import { clearAxisLimits } from '../../src/components/experimentViewer/axisLimitsStore';
import Viewer2D from '../../src/components/experimentViewer/Viewer2D';

/**
 * Duc's MERLIN `S(Q,E)` file, shrunk to a handful of bins: a 4D NeXus signal over `E` (meV) and
 * `L`/`K`/`H` (rtu), which is what the NX heatmap plots with x = H and y = K by default. The scales
 * are the ones in `cypress/fixtures/nx-*.f32`; the signal itself is `1..5` repeating — non-zero
 * everywhere, so every plotted pixel is a colour rather than the white background of the plot.
 *
 * The bug these tests guard: with `H`/`K` (both rtu) H5Web keeps an equal aspect ratio, which is
 * sensible, but it captured that suggestion when the dataset was opened and kept applying it after the
 * y axis was switched to `E` (meV). One meV per rtu is not a thing, so the heat map collapsed into a
 * narrow strip and the x axis stretched far past the data — which is what `Keep ratio` and the typed
 * axis limits below are about.
 */
const E = [0, 30, 60]; // meV, the centres of the three energy bins
const E_EDGES = [-15, 15, 45, 75]; // ... and the four edges that bound them, as NeXus writes them
const L = [0.5, 1.5, 2.5];
const K = [-2, -1, 0, 1];
const H = [-10, -5, 0, 5, 10];

/** Scale handed to H5Web for each axis: `E` as edges, the rest as one value per bin. */
const AXIS_VALUES: Record<string, number[]> = { E: E_EDGES, L, K, H };
/** Bins along each axis, which is not the same as how many numbers describe it. */
const BINS: Record<string, number> = { E: E.length, L: L.length, K: K.length, H: H.length };

const FLOAT_TYPE = { class: 1, size: 4, order: 0 };

const stringType = (size: number): Record<string, unknown> => ({
  class: 3,
  dtype: `|S${size}`,
  size,
  cset: 0,
  strpad: 0,
  vlen: false,
});

const stringAttr = (name: string, size = 16): Record<string, unknown> => ({
  name,
  shape: [],
  type: stringType(size),
});

const axisMeta = (name: string): Record<string, unknown> => ({
  name,
  kind: 'dataset',
  shape: [AXIS_VALUES[name].length],
  type: FLOAT_TYPE,
  chunks: null,
  filters: null,
  attributes: [stringAttr('long_name'), stringAttr('short_name'), stringAttr('units')],
});

const signalMeta = (): Record<string, unknown> => ({
  name: 'S',
  kind: 'dataset',
  shape: [BINS.E, BINS.L, BINS.K, BINS.H],
  type: FLOAT_TYPE,
  chunks: null,
  filters: null,
  attributes: [stringAttr('long_name'), stringAttr('units')],
});

const META: Record<string, unknown> = {
  '/': {
    name: '',
    kind: 'group',
    attributes: [
      stringAttr('NX_class', 8),
      stringAttr('signal', 2),
      { name: 'axes', shape: [4], type: stringType(16) },
    ],
    children: [axisMeta('E'), axisMeta('L'), axisMeta('K'), axisMeta('H'), signalMeta()],
  },
  '/S': signalMeta(),
  ...Object.fromEntries(Object.keys(AXIS_VALUES).map((name) => [`/${name}`, axisMeta(name)])),
};

const ATTRS: Record<string, unknown> = {
  '/': { NX_class: 'NXdata', signal: 'S', axes: ['E', 'L', 'K', 'H'] },
  '/S': { long_name: 'S(Q,E)', units: 'a.u.' },
  '/E': { long_name: 'Energy transfer', short_name: 'E', units: 'meV' },
  '/L': { long_name: 'L', short_name: 'L', units: 'rtu' },
  '/K': { long_name: 'K', short_name: 'K', units: 'rtu' },
  '/H': { long_name: 'H', short_name: 'H', units: 'rtu' },
};

/**
 * H5Web asks for one `:,:,i,j` slice of the 4D signal, so it reads the first 20 values of
 * `nx-signal.f32` — the slice at the default position of the E and L sliders. The `null` encoding makes
 * Cypress reply with the raw bytes instead of the text of the file.
 */
const FIXTURES: Record<string, string> = {
  '/S': 'nx-signal.f32,null',
  '/E': 'nx-e.f32,null',
  '/L': 'nx-l.f32,null',
  '/K': 'nx-k.f32,null',
  '/H': 'nx-h.f32,null',
};

const mountNxHeatmap = (): void => {
  cy.intercept('GET', '**/plottingapi/meta*', (req) => {
    const path = new URL(req.url).searchParams.get('path') ?? '/';
    req.reply({ body: META[path] ?? META['/'] });
  });

  cy.intercept('GET', '**/plottingapi/attr*', (req) => {
    const path = new URL(req.url).searchParams.get('path') ?? '/';
    req.reply({ body: ATTRS[path] ?? {} });
  });

  cy.intercept('GET', '**/plottingapi/data*', (req) => {
    const path = new URL(req.url).searchParams.get('path') ?? '/S';
    req.reply({
      headers: { 'content-type': 'application/octet-stream' },
      fixture: FIXTURES[path] ?? FIXTURES['/S'],
    });
  });

  // The viewer fills its container, and H5Web's plots only lay out once that box has a size.
  mount(
    <Box sx={{ position: 'fixed', top: 0, right: 0, bottom: 0, left: 0 }}>
      <Viewer2D filepath="/mdhisto.nxs" />
    </Box>
  );

  cy.contains('button', 'NX Heatmap').click({ timeout: 60000 });
  // Wait for H5Web to draw the plot before anything measures it.
  expectAxisLabels('x', () => undefined, 60000);
};

const ratioButton = (): Cypress.Chainable<JQuery<HTMLElement>> => cy.contains('button', 'Keep ratio');

const setAxis = (axis: 'x' | 'y', name: string): void => {
  cy.get(`[role="radiogroup"][aria-label="Dimension as ${axis} axis"]`).contains('[role="radio"]', name).click();
};

/**
 * The tick labels of one axis, with H5Web's typographic minus signs folded to plain ones so the
 * expectations below read like the numbers they are. The axis is picked out by geometry — the tick
 * labels of the x axis all sit on the same line at the bottom of the plot — because the toolbar's
 * histogram and the y axis contribute numbers to the same SVG.
 *
 * Retried, because the plot redraws asynchronously after a dataset, an axis or a limit changes.
 */
const expectAxisLabels = (axis: 'x' | 'y', check: (labels: number[]) => void, timeout = 10000): void => {
  cy.get('body', { timeout }).should(($body) => {
    // The colour bar carries numbers too, on the same rows and columns as the axes, so the ticks are
    // picked out by being outside the canvas on the side the axis is drawn: left of it for y, below
    // it for x.
    const canvas = $body.find('canvas')[0]?.getBoundingClientRect();

    const ticks = Array.from($body.find('svg text'))
      .map((el) => ({ text: (el.textContent ?? '').replace(/\u2212/g, '-').trim(), rect: el.getBoundingClientRect() }))
      .filter((tick) => /^-?[\d.]+$/.test(tick.text))
      .filter((tick) =>
        !canvas
          ? true // eslint-disable-line no-nested-ternary
          : axis === 'y'
            ? tick.rect.right <= canvas.left + 1
            : tick.rect.top >= canvas.bottom - 1
      );

    expect(ticks.length, 'axis tick labels').to.be.greaterThan(0);

    const key = axis === 'x' ? 'top' : 'left';
    const rows = new Map<number, typeof ticks>();
    ticks.forEach((tick) => {
      // A sub-pixel tick position must not split a row, but ticks a pixel apart must stay separate.
      const position = Math.round(tick.rect[key] * 2) / 2;
      rows.set(position, [...(rows.get(position) ?? []), tick]);
    });

    const ticksOfRow = [...rows.values()].reduce((best, row) => (row.length > best.length ? row : best), []);
    expect(ticksOfRow.length, `labels along the ${axis} axis`).to.be.greaterThan(2);

    check(ticksOfRow.map((tick) => Number(tick.text)));
  });
};

/** The furthest tick from zero, which is how far the plotted window reaches. */
const reach = (labels: number[]): number => Math.max(...labels.map(Math.abs));

/**
 * Fraction of the canvas width the heat map itself covers, measured along its middle row: anything that
 * is not the white background is plotted data. This is the symptom as Duc saw it — a strip down the
 * middle of the plot rather than a heat map that fills it.
 */
const expectPlottedWidth = (minimum: number): void => {
  cy.get('canvas', { timeout: 20000 }).should(($canvas) => {
    const canvas = $canvas[0];
    expect(canvas.width, 'canvas width').to.be.greaterThan(400); // the plot has laid out

    const copy = canvas.ownerDocument.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;

    const ctx = copy.getContext('2d')!;
    ctx.drawImage(canvas, 0, 0);
    const { data } = ctx.getImageData(0, Math.floor(copy.height / 2), copy.width, 1);

    const columns: number[] = [];
    for (let x = 0; x < copy.width; x += 1) {
      const [r, g, b, a] = data.subarray(x * 4, x * 4 + 4);
      if (a > 100 && !(r > 240 && g > 240 && b > 240)) {
        columns.push(x);
      }
    }

    expect(columns.length, 'plotted pixels along the middle of the heat map').to.be.greaterThan(1);
    expect((columns[columns.length - 1] - columns[0]) / copy.width, 'plotted width').to.be.greaterThan(minimum);
  });
};

const openLimits = (): void => {
  cy.contains('button', 'Limits').click();
};

const typeLimit = (bound: 'lower' | 'upper', axisLabel: string, value: string): void => {
  const field = `[aria-label="${bound} ${axisLabel} limit"]`;
  cy.get(field).clear();
  cy.get(field).type(value);
};

describe('Axis limits and rescaling in the NeXus heatmap', () => {
  beforeEach(() => {
    cy.viewport(1400, 900);
    cy.clearLocalStorage();
    clearAxisLimits(); // typed limits live outside the render tree, so they outlive a mount

    // The first mount of the run pulls the whole H5Web graph through Vite's dev server, which takes
    // far longer than a page load would in the deployed app.
    Cypress.config('defaultCommandTimeout', 20000);
    Cypress.config('requestTimeout', 20000);
    Cypress.config('responseTimeout', 60000);
  });

  it('keeps the equal aspect ratio only while both axes share units', () => {
    mountNxHeatmap();

    // H (rtu) against K (rtu): one rtu per rtu is a sensible aspect, so the ratio is kept.
    ratioButton().should('have.attr', 'aria-pressed', 'true');
    expectPlottedWidth(0.7);

    setAxis('y', 'E');

    // Energy transfer is in meV, so equal meV-to-rtu scaling means nothing: the ratio must not be
    // carried over from the K view, which is what left H plotted over tens of rtu either side of the
    // handful of bins the data actually covers.
    ratioButton().should('have.attr', 'aria-pressed', 'false');
    expectPlottedWidth(0.7);

    setAxis('y', 'K');
    ratioButton().should('have.attr', 'aria-pressed', 'true');
  });

  it('sits with the other controls, immediately left of the intensity widget', () => {
    mountNxHeatmap();

    cy.contains('button', 'Limits')
      .should('exist')
      .then(($limits) => {
        const limits = $limits[0];
        const { left, right } = limits.getBoundingClientRect();
        const group = limits.closest('[class*="_controls_"]');

        expect(group, 'the limits sit inside the group of controls H5Web right-aligns').to.not.equal(null);

        const tabs = document.querySelector('[role="tablist"]');
        const tabsGap = tabs ? left - tabs.getBoundingClientRect().right : Number.POSITIVE_INFINITY;
        const neighbourGap = Math.min(
          ...Array.from((group as HTMLElement).children)
            .filter((elem) => !elem.contains(limits))
            .map((elem) => elem.getBoundingClientRect().left - right)
            .filter((gap) => gap > -1)
        );

        expect(neighbourGap, 'distance to the control beside it').to.be.lessThan(tabsGap);
      });
  });

  it('crops the plotted window to typed axis limits', () => {
    mountNxHeatmap();
    setAxis('y', 'E'); // a ratio-free view, so the axes follow the data exactly

    let beforeCropping: number[] = [];
    expectAxisLabels('x', (labels) => {
      expect(labels, 'the H axis before cropping').to.include(-10);
      expect(labels, 'the H axis before cropping').to.include(10);
      beforeCropping = labels;
    });

    openLimits();
    typeLimit('lower', 'H (rtu)', '-5');
    typeLimit('upper', 'H (rtu)', '5');

    // The menu says what it did, so a limit that changes nothing cannot pass for one that worked.
    cy.contains('3 of 5 px, -5 to 5');

    cy.contains('button', 'Limits').click(); // close the menu again

    // H5Web's visible domain can reach past the data it is given (the empty margins of a ratio-locked
    // plot belong to the axis), so this checks that the ends of the H scale have gone and that the
    // window has closed in, rather than that the axis stops exactly at the limits.
    expectAxisLabels('x', (labels) => {
      expect(labels, 'the cropped H axis').not.to.include(-10);
      expect(reach(labels), 'the cropped H axis reaches past its limits').to.be.lessThan(reach(beforeCropping));
    });

    // and the crop is plotted as a heat map, not as a narrow strip in the middle of one
    expectPlottedWidth(0.7);
  });

  it('limits an axis whose scale is written as bin edges, the way NeXus energy axes are', () => {
    mountNxHeatmap();
    setAxis('y', 'E'); // four edges bound its three bins, which used to make it unlimitable

    openLimits();
    typeLimit('lower', 'E (meV)', '20');
    typeLimit('upper', 'E (meV)', '70');

    // 30 and 60 are the bins whose centres lie in 20 to 70; the lowest energy bin is outside it
    cy.contains('2 of 3 px, 30 to 60');

    cy.contains('button', 'Limits').click();

    expectAxisLabels('y', (labels) => {
      expect(labels, 'the cropped energy axis').not.to.include(0);
    });
  });

  it('remembers the limits of each axis separately, and says so when they miss', () => {
    mountNxHeatmap();

    openLimits();
    // 900 is never a usable limit, however many digits of it have been typed.
    cy.get('[aria-label="lower H (rtu) limit"]').clear();
    cy.get('[aria-label="lower H (rtu) limit"]').type('900');

    cy.get('[role="alert"]').should('contain.text', 'H (rtu) has no values in that range');
    cy.get('[aria-label="Reset H (rtu) limits"]').should('be.disabled');

    expectAxisLabels('x', (labels) => {
      expect(labels, 'nothing was cropped').to.include(-10);
    });

    // A limit that does work is applied, and can be handed back to the data again.
    cy.get('[aria-label="lower H (rtu) limit"]').clear();
    cy.get('[aria-label="lower H (rtu) limit"]').type('-5');
    cy.get('[aria-label="Reset H (rtu) limits"]').should('be.enabled');
    expectAxisLabels('x', (labels) => {
      expect(labels, 'the cropped H axis').not.to.include(-10);
    });

    cy.get('[aria-label="Reset H (rtu) limits"]').click();
    expectAxisLabels('x', (labels) => {
      expect(labels, 'the H axis, back to the data').to.include(-10);
    });

    // K, the other plotted axis, was never touched.
    cy.get('[aria-label="lower K (rtu) limit"]').should('have.value', '');
    cy.get('[aria-label="Reset K (rtu) limits"]').should('be.disabled');
  });
});
