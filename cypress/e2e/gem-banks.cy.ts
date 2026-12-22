const legend = '[aria-label="Plotted curves"] li';
const gemFile = 'GEM104005.nxs';
const bankRoot = (id: number): string => `/mantid_workspace_${id}/workspace/`;
const banks = [1, 2, 3, 4, 5, 6];

// All six peaks are the second sample but at different d-spacings. Look for
// the line colour at each peak so plotting by index cannot pass this check.
function checkBankPeaks(canvas: HTMLCanvasElement): void {
  const copy = canvas.ownerDocument.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext('2d')!;
  ctx.drawImage(canvas, 0, 0);
  const swatches = canvas.ownerDocument.querySelectorAll(`${legend} span`);
  expect(swatches).to.have.length(6);
  banks.forEach((id) => {
    const color = canvas.ownerDocument.defaultView!.getComputedStyle(swatches[id - 1]).backgroundColor;
    const [red, green, blue] = color.match(/\d+/g)!.map(Number);
    // The canvas extends the x domain [0.3, 2.2] by 1% and y [0, 8] by 5%.
    const x = Math.round((copy.width * ((0.25 * id) / 1.9 + 0.01)) / 1.02);
    const y = Math.round(copy.height * (1 - ((id + 2) / 8 + 0.05) / 1.1));
    const pixels = ctx.getImageData(x - 6, y - 6, 13, 13).data;
    const found = pixels.some(
      (r, i) =>
        i % 4 === 0 &&
        pixels[i + 3] > 90 &&
        Math.abs(red - r) + Math.abs(green - pixels[i + 1]) + Math.abs(blue - pixels[i + 2]) < 35
    );
    expect(found, `Bank ${id} peak at ${0.25 * id + 0.3} Å`).to.equal(true);
  });
}

const openGem = (): void => {
  cy.visitFia(`/fia/experiment-viewer?instrument=GEM&experiment=12345&jobId=7&file=${gemFile}`);
  cy.contains('[role="combobox"]', 'D-spacing (Å)').should('be.visible');
};

describe('GEM detector banks', () => {
  beforeEach(() => {
    cy.viewport(1260, 710);
    cy.intercept('GET', '**/jobs/count*', { count: 1 });
    cy.intercept({ method: 'GET', pathname: '/api/jobs' }, [
      {
        id: 7,
        state: 'SUCCESSFUL',
        outputs: JSON.stringify([gemFile, 'GEM_104005_dat_files.zip']),
        run: {
          instrument_name: 'GEM',
          experiment_number: 12345,
          filename: 'GEM00104005.nxs',
          title: 'GEM diffraction',
          run_start: '2026-01-01T10:00:00Z',
        },
      },
    ]);
    cy.intercept('GET', '**/find_file/**', { body: '/data/' + gemFile });
    const paths = banks.flatMap((id) => ['values', 'axis1', 'errors'].map((name) => bankRoot(id) + name));
    cy.intercept('GET', '**/plottingapi/paths*', [...paths, '/mantid_workspace_1/logs/test/value']);
    cy.intercept('GET', '**/plottingapi/meta*', (req) => {
      const name = String(req.query.path).split('/').pop();
      req.reply({
        kind: 'dataset',
        name,
        type: { class: 1, size: 8, order: 0 },
        shape: name === 'axis1' ? [5] : [1, 4],
        attributes: name === 'values' ? [{ name: 'signal' }] : [],
      });
    }).as('meta');
    cy.intercept('GET', '**/plottingapi/attr*', { units: 'TOF' });
    cy.intercept('GET', '**/plottingapi/data*', (req) => {
      const path = String(req.query.path);
      if (path.endsWith('axis1')) req.reply([100, 200, 400, 700, 900]);
      else {
        expect(req.query.selection).to.equal('0');
        req.reply(path.endsWith('errors') ? [0.1, 0.2, 0.2, 0.1] : [0, 2, 3, 1]);
      }
    }).as('nativeData');
    cy.intercept('GET', '**/plottingapi/text/instrument/GEM/experiment_number/12345*', (req) => {
      const bank = Number(String(req.query.filename).match(/^GEM104005-b_([1-6])-d\.dat$/)?.[1]);
      expect(bank).to.be.oneOf(banks);
      req.reply({ body: `0.3 0 0.1\n${bank * 0.25 + 0.3} ${bank + 2} 0.2\n2.2 1 0.1\n` });
    }).as('dSpacing');
  });

  it('overlays six banks, isolates one, then switches units without losing the selection', () => {
    openGem();
    cy.get(legend)
      .should('have.length', 6)
      .first()
      .should('contain.text', gemFile + ' · Bank 1');
    cy.get('canvas')
      .should('be.visible')
      .and(($canvas) => checkBankPeaks($canvas[0]));
    cy.get('@meta.all').should('have.length', 18);
    cy.get('@dSpacing.all').should('have.length', 6);
    cy.get('@nativeData.all').should('have.length', 0);
    cy.screenshot('gem-six-banks', { capture: 'viewport' });
    cy.contains('label', 'All banks').click();
    cy.contains('Select a bank to plot').should('be.visible');
    cy.contains('label', 'Bank 4').click();
    cy.get(legend).should('have.length', 1).and('contain.text', 'Bank 4');
    cy.contains('[role="combobox"]', 'D-spacing').click();
    cy.contains('[role="option"]', 'Time of flight').click();
    cy.get(legend).should('have.length', 1).and('contain.text', 'Bank 4');
    cy.get('@nativeData.all').should('have.length', 3);
    cy.contains('[role="combobox"]', 'Time of flight').click();
    cy.contains('[role="option"]', 'Index').click();
    cy.contains('label', 'Bank 2').click();
    cy.get(legend).should('have.length', 2);
    cy.contains('[role="combobox"]', 'Index').click();
    cy.contains('[role="option"]', 'D-spacing').click();
    cy.contains('label', 'All banks').click();
    cy.get(legend).should('have.length', 6);
    cy.get('@dSpacing.all').should('have.length', 6);
  });

  it('reports an unavailable bank and keeps the axis selector usable even if it is the only selection', () => {
    cy.intercept('GET', '**/plottingapi/text/*/*/*/*?filename=GEM104005-b_3-d.dat', { statusCode: 400 });
    openGem();
    cy.get(legend).should('have.length', 5);
    cy.get('[role="alert"]').should('contain.text', gemFile + ' · Bank 3');
    cy.contains('label', 'All banks').click();
    cy.contains('label', 'Bank 3').click();
    cy.contains('No banks available on this axis').should('be.visible');
    cy.contains('[role="combobox"]', 'D-spacing').click();
    cy.contains('[role="option"]', 'Time of flight').click();
    cy.get(legend).should('have.length', 1).and('contain.text', 'Bank 3');
    cy.get('[role="alert"]').should('not.exist');
  });
});
