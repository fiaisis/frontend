import { JOB_ROWS_PER_PAGE_OPTIONS, JOB_TABLE_MIN_WIDTH } from '../../src/components/jobs/constants';

const baseJob = {
  start: '2025-01-01T10:00:00Z',
  end: '2025-01-01T10:15:00Z',
  state: 'SUCCESSFUL',
  status_message: '',
  runner_image: 'ghcr.io/fiaisis/runner@sha256:abc123',
  type: 'JobType.REDUCTION',
  inputs: {
    detector_mode: 'high',
  },
  outputs: "['LOQ00012345.nxs']",
  stacktrace: '',
  script: {
    value: 'print("rerun")',
  },
};

const allJobsResponse = [
  {
    ...baseJob,
    id: 101,
    run: {
      experiment_number: 12345,
      filename: '/archive/LOQ00012345.nxs',
      run_start: '2025-01-01T09:00:00Z',
      run_end: '2025-01-01T09:30:00Z',
      title: 'All instruments reduction',
      users: 'Dr. Doe',
      good_frames: 125000,
      raw_frames: 130000,
      instrument_name: 'LOQ',
    },
  },
];

const loqJobsResponse = [
  {
    ...baseJob,
    id: 202,
    run: {
      experiment_number: 67890,
      filename: '/archive/LOQ00067890.nxs',
      run_start: '2025-01-02T09:00:00Z',
      run_end: '2025-01-02T09:30:00Z',
      title: 'LOQ scoped reduction',
      users: 'Dr. Smith',
      good_frames: 98000,
      raw_frames: 101000,
      instrument_name: 'LOQ',
    },
  },
];

const imatJobsResponse = [
  {
    ...baseJob,
    id: 302,
    outputs: '/output/run-302',
    run: {
      experiment_number: 24680,
      filename: '/archive/IMAT00000302.raw',
      run_start: '2025-01-03T09:00:00Z',
      run_end: '2025-01-03T09:30:00Z',
      title: 'Newest IMAT stack',
      users: 'Dr. Curie',
      good_frames: 500,
      raw_frames: 500,
      instrument_name: 'IMAT',
    },
  },
  {
    ...baseJob,
    id: 301,
    outputs: '/output/run-301',
    run: {
      experiment_number: 13579,
      filename: '/archive/IMAT00000301.raw',
      run_start: '2025-01-02T09:00:00Z',
      run_end: '2025-01-02T09:30:00Z',
      title: 'Older IMAT stack',
      users: 'Dr. Franklin',
      good_frames: 500,
      raw_frames: 500,
      instrument_name: 'IMAT',
    },
  },
];

const tableContainerSelector = '[data-testid="reduction-history-table-container"]';
const tableScrollSelector = '[data-testid="reduction-history-table-scroll"]';
const paginationFooterSelector = '[data-testid="reduction-history-pagination-footer"]';
const scrollableOverflowValues = new Set(['auto', 'scroll', 'overlay']);

const findScrollableAncestor = (element: HTMLElement | null): HTMLElement | null => {
  let currentElement = element;
  const ownerDocument = element?.ownerDocument;

  while (
    currentElement &&
    currentElement !== ownerDocument?.body &&
    currentElement !== ownerDocument?.documentElement
  ) {
    if (scrollableOverflowValues.has(getComputedStyle(currentElement).overflowY)) {
      return currentElement;
    }

    currentElement = currentElement.parentElement;
  }

  return null;
};

describe('Reduction history page', () => {
  beforeEach(() => {
    cy.intercept('GET', /\/api\/jobs\/runners$/, (req) => {
      expect(req.headers.authorization).to.match(/^Bearer(?: .+)?$/);
      req.reply({
        statusCode: 200,
        body: { 'sha256:abc123': 'Mantid 6.9.0' },
      });
    }).as('getRunners');
  });

  it('opens only the selected reduction and automatically plots its first supported output', () => {
    cy.viewport(1280, 720);
    const job = { ...allJobsResponse[0], outputs: '["report.txt", "first.nxs", "second.nxs"]' };
    cy.intercept('GET', /\/api\/jobs\/count\?.*$/, { body: { count: 1 } }).as('historyCount');
    cy.intercept('GET', /\/api\/jobs\?.*$/, { body: [job] }).as('historyJobs');
    cy.intercept('GET', '**/api/job/101', { body: job }).as('selectedReduction');
    cy.intercept('GET', '**/find_file/**', (request) => {
      request.reply({ body: `/data/${request.query.filename}` });
    });
    cy.intercept({ method: 'GET', pathname: '/plottingapi/paths' }, { body: ['/primary'] });
    cy.intercept(
      { method: 'GET', pathname: '/plottingapi/meta' },
      {
        body: {
          kind: 'dataset',
          name: 'primary',
          path: '/primary',
          shape: [3],
          type: { class: 'Float', size: 32 },
          attributes: [{ name: 'signal', value: 1 }],
        },
      }
    );
    cy.intercept({ method: 'GET', pathname: '/plottingapi/data' }, { body: [1, 2, 3] }).as('plotData');

    cy.visitFia('/fia/reduction-history');
    cy.wait(['@getRunners', '@historyCount', '@historyJobs']);
    cy.contains('All instruments reduction').click();
    cy.get('[data-testid="reduction-details-modal"]').within(() => {
      cy.contains('a', 'Experiment viewer')
        .should('have.attr', 'href', '/fia/experiment-viewer?instrument=LOQ&experiment=12345&jobId=101')
        .click();
    });

    cy.wait('@selectedReduction');
    cy.wait('@plotData').then(({ request }) => {
      expect(request.query.file).to.equal('/data/first.nxs');
      expect(request.query.path).to.equal('/primary');
    });
    cy.location('search').should('eq', '?instrument=LOQ&experiment=12345&jobId=101');
    cy.get('aside[aria-label="Experiment viewer files"]').within(() => {
      cy.contains('button', '/archive/LOQ00012345.nxs')
        .should('have.attr', 'aria-expanded', 'true')
        .and('have.attr', 'aria-current', 'true');
      cy.contains('label', 'first.nxs').find('input[type="checkbox"]').should('be.checked');
      cy.contains('label', 'second.nxs').find('input[type="checkbox"]').should('not.be.checked');
    });
    cy.contains('Opened reduction').should('not.exist');
    cy.contains('Experiment reductions').should('not.exist');
    cy.contains('No jobs listed').should('not.exist');
    cy.contains('Select a file to view 1D data').should('not.exist');
    cy.get('[aria-label="Experiment viewer job pages"]').should('not.exist');
    cy.get('@historyCount.all').should('have.length', 1);
    cy.get('@historyJobs.all').should('have.length', 1);
    cy.get('@plotData.all').should('have.length', 1);
  });

  it('loads with mocked auth-aware API responses and supports instrument scoping', () => {
    cy.intercept('GET', /\/api\/jobs\/count\?.*$/, (req) => {
      expect(req.headers.authorization).to.match(/^Bearer(?: .+)?$/);
      req.reply({
        statusCode: 200,
        body: { count: allJobsResponse.length },
      });
    }).as('getAllCount');

    cy.intercept('GET', /\/api\/jobs\?.*$/, (req) => {
      expect(req.headers.authorization).to.match(/^Bearer(?: .+)?$/);
      req.reply({
        statusCode: 200,
        body: allJobsResponse,
      });
    }).as('getAllJobs');

    cy.intercept('GET', /\/api\/instrument\/LOQ\/jobs\/count\?.*$/, (req) => {
      expect(req.headers.authorization).to.match(/^Bearer(?: .+)?$/);
      req.reply({
        statusCode: 200,
        body: { count: loqJobsResponse.length },
      });
    }).as('getLoqCount');

    cy.intercept('GET', /\/api\/instrument\/LOQ\/jobs\?.*$/, (req) => {
      expect(req.headers.authorization).to.match(/^Bearer(?: .+)?$/);
      req.reply({
        statusCode: 200,
        body: loqJobsResponse,
      });
    }).as('getLoqJobs');

    cy.visitFia('/fia/reduction-history');
    cy.title().should('eq', 'Reduction history | FIA');

    cy.wait('@getRunners');
    cy.wait('@getAllCount');
    cy.wait('@getAllJobs');

    cy.get('[data-testid="reduction-history-page-header"]').find('[aria-label="breadcrumb"]').should('be.visible');
    cy.contains('All instruments reduction').should('be.visible');

    cy.get('[role="group"][aria-label="Page controls"]').within(() => {
      cy.get('#instrument-selector-button').should('contain', 'Browse instruments').click();
    });
    cy.contains('[role="menuitem"]', 'View all reductions').should('not.exist');
    cy.get('input[aria-label="Search for instrument"]').type('LOQ');
    cy.contains('[role="menuitem"]', 'LOQ').click();

    cy.wait('@getLoqCount');
    cy.wait('@getLoqJobs');

    cy.location('pathname').should('eq', '/fia/reduction-history/LOQ');
    cy.title().should('eq', 'Reduction history | FIA');
    cy.get('[aria-label="breadcrumb"]').within(() => {
      cy.contains('[aria-current="page"]', 'LOQ').should('be.visible');
    });
    cy.get('[role="group"][aria-label="Page controls"]').within(() => {
      cy.get('#instrument-selector-button').should('contain', 'Browse instruments').and('not.contain', 'LOQ');
    });
    cy.get('[data-testid="reduction-history-page-header"]').find('[aria-label="breadcrumb"]').should('be.visible');
    cy.contains('LOQ scoped reduction').should('be.visible');

    cy.get(tableContainerSelector).scrollTo('right');
    cy.contains('LOQ scoped reduction').should('be.visible').click();
    cy.location('search').should('include', 'reductionId=202');
    cy.get('[data-testid="reduction-details-modal"]')
      .should('be.visible')
      .within(() => {
        cy.contains('[role="tab"]', 'Reduction outputs').click();
        cy.contains('a', 'Experiment viewer')
          .should('be.visible')
          .within(() => {
            cy.get('[data-testid="VisibilityIcon"]').should('exist');
            cy.get('[data-testid="OpenInNewIcon"]').should('not.exist');
          });
      });
    cy.get('[data-testid="reduction-details-backdrop"]').should(($backdrop) => {
      const bounds = $backdrop[0].getBoundingClientRect();

      expect(bounds.top).to.equal(0);
      expect(bounds.left).to.equal(0);
      expect(bounds.right).to.equal(Cypress.config('viewportWidth'));
      expect(bounds.bottom).to.equal(Cypress.config('viewportHeight'));
    });

    cy.contains('LOQ scoped reduction').should('exist');
    cy.get('[aria-label="Close reduction details"]').click();
    cy.get('[data-testid="reduction-details-modal"]').should('not.exist');
    cy.location('search').should('not.include', 'reductionId');
    cy.contains('LOQ scoped reduction').should('be.visible');
  });

  it('updates the footer and pagination when staff switch to View as user', () => {
    cy.intercept('GET', /\/api\/jobs\/count\?.*$/, (req) => {
      req.reply({ count: req.query.as_user === 'true' ? 0 : 104182 });
    });
    cy.intercept('GET', /\/api\/jobs\?.*$/, (req) => {
      req.reply(req.query.as_user === 'true' ? [] : allJobsResponse);
    });

    cy.visitFia('/fia/reduction-history');
    cy.contains('All instruments reduction').should('be.visible');
    cy.get(paginationFooterSelector).should('contain.text', 'of 104182 reductions');

    cy.get('button[aria-label="Filters"]').click();
    cy.get('input[aria-label="View as user"]').click();
    cy.get('[role="dialog"]').contains('button', 'Close').click();

    cy.contains('No reductions found').should('be.visible');
    cy.get(paginationFooterSelector).should('contain.text', 'Showing 0-0 of 0 reductions');
    cy.get('nav[aria-label="Reduction history pages"] button[aria-label="Go to next page"]').should('be.disabled');

    cy.get('[aria-label="Remove filter View as user"]').click();
    cy.contains('All instruments reduction').should('be.visible');
    cy.get(paginationFooterSelector).should('contain.text', 'of 104182 reductions');
  });

  it('opens GEM configuration with its file upload controls', () => {
    cy.intercept('GET', /\/api\/instrument\/GEM\/jobs\/count\?.*$/, { count: 0 });
    cy.intercept('GET', /\/api\/instrument\/GEM\/jobs\?.*$/, []);
    cy.intercept('GET', /\/api\/instrument\/GEM\/specification$/, { enabled: true }).as('getGemSpecification');

    cy.visitFia('/fia/reduction-history/GEM');
    cy.get('button[aria-label="Open instrument config"]').should('be.enabled').click();
    cy.wait('@getGemSpecification');
    cy.get('#instrument-config-drawer')
      .should('be.visible')
      .within(() => {
        cy.contains('GEM config settings').should('be.visible');
        cy.contains('label', 'Upload file').should('be.visible');
        cy.get('input[type="file"]')
          .should('not.be.disabled')
          .selectFile(
            { contents: Cypress.Buffer.from('test calibration'), fileName: 'calibration.dat' },
            { force: true }
          );
        cy.get('[role="status"]').should('contain', 'Selected file: calibration.dat');
      });
  });

  it('wraps table controls while keeping column headers horizontally scrollable on narrow screens', () => {
    cy.viewport(700, 900);

    cy.intercept('GET', /\/api\/jobs\/count\?.*$/, (req) => {
      expect(req.headers.authorization).to.match(/^Bearer(?: .+)?$/);
      req.reply({
        statusCode: 200,
        body: { count: 74082 },
      });
    }).as('getAllCount');

    cy.intercept('GET', /\/api\/jobs\?.*$/, (req) => {
      expect(req.headers.authorization).to.match(/^Bearer(?: .+)?$/);
      req.reply({
        statusCode: 200,
        body: allJobsResponse,
      });
    }).as('getAllJobs');

    cy.visitFia('/fia/reduction-history');

    cy.wait('@getRunners');
    cy.wait('@getAllCount');
    cy.wait('@getAllJobs');

    cy.contains('All instruments reduction').should('exist');

    cy.get(tableContainerSelector).scrollTo('right');
    cy.get('[data-testid="rows-per-page-controls"]').within(() => {
      cy.contains('button', '50').should('be.visible').click();
    });

    cy.wait('@getAllCount');
    cy.wait('@getAllJobs');

    cy.get(tableContainerSelector).scrollTo('right');
    cy.contains('Showing 1-50 of 74082 reductions').should('be.visible');

    cy.get(tableContainerSelector).should(($container) => {
      const container = $container[0];

      expect(container.scrollWidth).to.be.greaterThan(container.clientWidth);
    });

    cy.get('[data-testid="reduction-history-page"]').then(($page) => {
      const pageRect = $page[0].getBoundingClientRect();

      cy.get('[data-testid="reduction-history-table-paper"]').should(($paper) => {
        const paperRect = $paper[0].getBoundingClientRect();

        expect(paperRect.left).to.be.closeTo(pageRect.left + 16, 1);
        expect(paperRect.right).to.be.closeTo(pageRect.right - 16, 1);
      });
    });

    cy.get('[data-testid="reduction-history-table-toolbar"]').should(($toolbar) => {
      const toolbar = $toolbar[0];

      expect(toolbar.getBoundingClientRect().width).to.be.at.least(JOB_TABLE_MIN_WIDTH);
      expect(getComputedStyle(toolbar).flexWrap).to.equal('wrap');
    });

    cy.get('[data-testid="reduction-history-table-toolbar"]')
      .children()
      .should(($groups) => {
        expect($groups).to.have.length(2);

        const [selectionControls, tableControls] = $groups.toArray();

        expect(getComputedStyle(selectionControls).flexWrap).to.equal('nowrap');
        expect(getComputedStyle(tableControls).flexWrap).to.equal('wrap');
      });

    cy.get(paginationFooterSelector).within(() => {
      cy.get('[data-testid="rows-per-page-controls"]').should('be.visible');
      cy.get('[data-testid="reduction-history-page-selector"]').should('be.visible');
      cy.get('[data-testid="reduction-history-displayed-rows"]').should('be.visible');
      cy.get('nav[aria-label="Reduction history pages"]').should('exist');
    });

    cy.get('[data-testid="reduction-history-table-toolbar"] [data-testid="rows-per-page-controls"]').should(
      'not.exist'
    );

    cy.get(tableContainerSelector).should(($container) => {
      expect(getComputedStyle($container[0]).overflowX).to.equal('auto');
      expect(getComputedStyle($container[0]).overflowY).to.equal('hidden');
    });

    cy.get(tableScrollSelector).should(($tableScroll) => {
      expect(getComputedStyle($tableScroll[0]).overflowY).to.equal('scroll');
      expect($tableScroll.find('thead')).to.have.length(0);
    });

    cy.get('[data-testid="reduction-history-table-header"]').should(($tableHeader) => {
      expect($tableHeader.find('thead')).to.have.length(1);
    });

    cy.get('[data-testid="reduction-history-table-toolbar"]').should(($toolbar) => {
      const styles = getComputedStyle($toolbar[0]);

      expect(styles.position).to.equal('sticky');
      expect(styles.top).to.equal('0px');
    });

    cy.get(paginationFooterSelector).should(($footer) => {
      const footer = $footer[0];
      const viewportWindow = footer.ownerDocument.defaultView;
      expect(viewportWindow).not.to.equal(null);

      const viewportHeight = viewportWindow?.innerHeight ?? 0;
      const scrollContainer = findScrollableAncestor(footer.parentElement);
      const contentBottom = scrollContainer
        ? Math.min(scrollContainer.getBoundingClientRect().bottom, viewportHeight)
        : viewportHeight;

      expect(footer.getBoundingClientRect().bottom).to.be.closeTo(contentBottom - 16, 1);
    });

    cy.get('.tour-job-table-adv-filters').should(($toolbarControls) => {
      expect(getComputedStyle($toolbarControls[0]).flexWrap).to.equal('wrap');
      expect(getComputedStyle($toolbarControls[0]).columnGap).to.equal('32px');
    });

    cy.get('[data-testid="rows-per-page-controls"]').within(() => {
      cy.contains('Rows per page').should('be.visible');
      cy.get('button').should('have.length', JOB_ROWS_PER_PAGE_OPTIONS.length);
      JOB_ROWS_PER_PAGE_OPTIONS.forEach((option) => {
        cy.contains('button', option.toString()).should('be.visible');
      });
      cy.contains('button', /^10$/).should('not.exist');
      cy.get('button[aria-pressed="true"]').should('have.length', 1).and('have.text', '50');
      cy.get('[role="combobox"]').should('not.exist');
    });

    cy.get(tableScrollSelector).should(($tableScroll) => {
      const viewport = $tableScroll[0];
      const header = viewport.ownerDocument.querySelector('[aria-label="Reduction history column headers"]')!;
      const rows = $tableScroll.find('table')[0];

      // Native scrollbar widths vary; both tables must fill the actual space available for rows.
      expect(rows.getBoundingClientRect().width).to.be.closeTo(viewport.clientWidth, 1);
      expect(header.getBoundingClientRect().width).to.be.closeTo(viewport.clientWidth, 1);
    });

    cy.get(tableContainerSelector).scrollTo('left');
    cy.contains('th', 'Experiment number').should(($header) => {
      expect(getComputedStyle($header[0]).whiteSpace).to.equal('nowrap');
    });
  });

  it('switches IMAT views with a breadcrumb dropdown on desktop and mobile', () => {
    cy.viewport(1280, 720);
    cy.intercept('GET', '**/plottingapi/imat/latest-image', {
      statusCode: 500,
      body: 'No image in this navigation test',
    });
    cy.intercept('GET', /\/api\/instrument\/IMAT\/jobs\/count\?.*$/, (req) => {
      expect(req.headers.authorization).to.match(/^Bearer(?: .+)?$/);
      req.reply({
        statusCode: 200,
        body: { count: 0 },
      });
    }).as('getImatCount');

    cy.intercept('GET', /\/api\/instrument\/IMAT\/jobs\?.*$/, (req) => {
      expect(req.headers.authorization).to.match(/^Bearer(?: .+)?$/);
      req.reply({
        statusCode: 200,
        body: [],
      });
    }).as('getImatJobs');

    cy.visitFia('/fia/reduction-history/IMAT');

    cy.wait('@getRunners');
    cy.wait('@getImatCount');
    cy.wait('@getImatJobs');

    cy.get('[aria-label="breadcrumb"]').within(() => {
      cy.contains('a', 'IMAT').should('have.attr', 'href', '/fia/reduction-history/IMAT');
      cy.get('[role="combobox"][aria-label="IMAT view"]')
        .should('contain', 'Reduction history')
        .and('have.attr', 'aria-current', 'page');
    });
    cy.get('[role="group"][aria-label="Page controls"]').within(() => {
      cy.get('#instrument-selector-button').should('contain', 'Browse instruments');
      cy.get('[aria-label="IMAT view"]').should('not.exist');
    });

    const viewSelect = '[role="combobox"][aria-label="IMAT view"]';
    cy.screenshot('imat-header-desktop', { capture: 'viewport' });
    cy.get(viewSelect).click();
    cy.get('[role="option"]').should('have.length', 3);
    cy.contains('[role="option"]', 'Reduction history').should('have.attr', 'aria-selected', 'true');
    cy.screenshot('imat-view-menu-desktop', { capture: 'viewport' });
    cy.contains('[role="option"]', 'Stack viewer').click();
    cy.location('pathname').should('eq', '/fia/reduction-history/IMAT/stack-viewer');
    cy.title().should('eq', 'IMAT stack viewer | FIA');
    cy.get(viewSelect).should('contain', 'Stack viewer').click();
    cy.contains('[role="option"]', 'Latest image').click();
    cy.location('pathname').should('eq', '/fia/reduction-history/IMAT/latest-image');
    cy.title().should('eq', 'IMAT latest image | FIA');
    cy.get(viewSelect).should('contain', 'Latest image').click();
    cy.contains('[role="option"]', 'Reduction history').click();
    cy.location('pathname').should('eq', '/fia/reduction-history/IMAT');
    cy.title().should('eq', 'Reduction history | FIA');

    cy.viewport(375, 812);
    cy.get('[role="group"][aria-label="Page controls"]').should(($controls) => {
      const controls = $controls[0];
      const breadcrumb = controls.ownerDocument.querySelector('[aria-label="breadcrumb"]')!;
      expect(controls.getBoundingClientRect().top).to.be.greaterThan(breadcrumb.getBoundingClientRect().bottom);
      expect(controls.getBoundingClientRect().right).to.be.at.most(375);
    });
    cy.get(viewSelect).scrollIntoView();
    cy.get(viewSelect).focus();
    cy.get(viewSelect).should('have.focus').trigger('keydown', { key: 'ArrowDown' });
    cy.get('[role="listbox"]').should('be.visible');
    cy.get('[role="option"]').each(($option) => {
      expect($option[0].getBoundingClientRect().right).to.be.at.most(375);
      cy.wrap($option).should('be.visible');
    });
    cy.screenshot('imat-view-menu-mobile', { capture: 'viewport' });
    cy.get('[role="listbox"]').trigger('keydown', { key: 'Escape' });
    cy.get(viewSelect).should('have.focus');
  });

  it('defaults an IMAT rerun to the original runner and lets the user switch families', () => {
    cy.viewport(1280, 720);
    const job = { ...imatJobsResponse[0], runner_image: 'ghcr.io/fiaisis/mantid@sha256:abc123' };
    cy.intercept('GET', /\/api\/instrument\/IMAT\/jobs\/count\?.*$/, { body: { count: 1 } });
    cy.intercept('GET', /\/api\/instrument\/IMAT\/jobs\?.*$/, { body: [job] });
    cy.intercept('GET', /\/api\/job\/302$/, { body: job });
    cy.intercept('GET', /\/api\/jobs\/runners$/, {
      body: { 'sha256:newer': '6.10.0', 'sha256:abc123': '6.9.0' },
    });
    cy.intercept('GET', /\/api\/jobs\/runners\/mantidimaging$/, {
      body: { 'sha256:abc123': '3.1.0' },
    }).as('getImagingRunners');
    cy.intercept('POST', /\/api\/script\/analyse$/, (req) => {
      req.reply({ body: { content_hash: req.body.content_hash, parses: true, diagnostics: [], truncated: false } });
    });
    cy.intercept('POST', /\/api\/job\/rerun$/, { body: 303 }).as('rerunImatJob');
    cy.intercept('GET', /\/api\/job\/303$/, { body: { ...job, id: 303 } }).as('newReduction');

    cy.visitFia('/fia/reduction-history/IMAT');
    cy.get('tr[aria-label="View reduction 302 details"]').click();
    cy.get('[data-testid="reduction-details-modal"]').contains('a', 'Value editor').click();
    cy.location('pathname').should('eq', '/fia/reduction-history/IMAT/value-editor-302');

    cy.wait('@getImagingRunners');
    cy.get('#runner-version').should('contain.text', 'Mantid 6.9.0').click();
    cy.contains('[role="option"]', 'Mantid Imaging 3.1.0').click();
    cy.contains('button', 'Rerun with changes').should('be.enabled').click();

    cy.wait('@rerunImatJob').its('request.body').should('deep.equal', {
      job_id: '302',
      runner_image: 'ghcr.io/fiaisis/mantidimaging@sha256:abc123',
      script: job.script.value,
    });

    cy.contains('[role="alert"]', 'Rerun started successfully for reduction 303.')
      .contains('a', 'View reduction')
      .click();
    cy.location('pathname').should('eq', '/fia/reduction-history/IMAT');
    cy.location('search').should((search) => {
      const params = new URLSearchParams(search);
      expect(params.get('filters')).to.equal(JSON.stringify({ filename: job.run.filename }));
      expect(params.get('reductionId')).to.equal('303');
    });
    cy.wait('@newReduction');
    cy.get('[data-testid="reduction-details-modal"]').contains('h2', 'Reduction 303').should('be.visible');
  });

  it('opens a generic IMAT stack viewer and loads stacks only after selection', () => {
    cy.viewport(1280, 720);
    cy.intercept('GET', /\/api\/instrument\/IMAT\/jobs\?.*$/, {
      statusCode: 200,
      body: imatJobsResponse,
    }).as('getImatStacks');

    cy.intercept('GET', /\/plottingapi\/find_file\/instrument\/IMAT\/experiment_number\/\d+\?.*$/, {
      statusCode: 200,
      body: '/data/imat',
    }).as('findImatStack');

    cy.intercept('GET', /\/plottingapi\/imat\/list-images\?.*$/, (req) => {
      const path = String(req.query.path);
      req.reply({
        statusCode: 200,
        body: [path.includes('run-302') ? 'newest-frame.tif' : 'older-frame.tif'],
      });
    }).as('listImatImages');

    cy.intercept('GET', /\/plottingapi\/imat\/image\?.*$/, {
      statusCode: 500,
      body: 'Image rendering is outside this navigation test',
    });

    cy.visitFia('/fia/reduction-history/IMAT/stack-viewer');

    cy.get('[aria-label="Stack viewer controls"]')
      .should('be.visible')
      .within(() => {
        cy.get('input[aria-label="Stack image"]').should('be.disabled');
        cy.get('button[aria-label="fit"]').should('be.disabled');
        cy.contains('Image 0 of 0').should('be.visible');
      });
    cy.contains('Select a stack to view its images').should('be.visible');
    cy.location('search').should('eq', '');
    cy.get('@getImatStacks.all').should('have.length', 0);
    cy.get('@findImatStack.all').should('have.length', 0);
    cy.get('@listImatImages.all').should('have.length', 0);
    cy.screenshot('imat-stack-generic', { capture: 'viewport' });
    cy.get('aside[aria-label="IMAT stack jobs"]').contains('button', 'Search').click();
    cy.wait('@getImatStacks');
    cy.contains('[role="button"]', 'Experiment 24680').click();
    cy.contains('[role="button"]', 'IMAT00000302').click();
    cy.location('search').should('include', 'jobId=302').and('include', 'experiment=24680');
    cy.wait('@findImatStack');
    cy.wait('@listImatImages');
    cy.contains('newest-frame.tif').should('be.visible');
    cy.get('button[aria-label="fit"]').should('be.enabled');

    cy.contains('[role="button"]', 'Experiment 13579').click();
    cy.contains('[role="button"]', 'IMAT00000301').click();

    cy.location('search').should('include', 'jobId=301').and('include', 'experiment=13579');
    cy.wait('@findImatStack');
    cy.wait('@listImatImages');
    cy.contains('older-frame.tif').should('be.visible');
    cy.go(-2);
    cy.location('search').should('eq', '');
    cy.contains('Select a stack to view its images').should('be.visible');
    cy.get('[aria-label="Successful IMAT stacks"] [aria-current="true"]').should('not.exist');
    cy.get('[aria-label="Stack viewer controls"]').should('be.visible');
    cy.get('button[aria-label="fit"]').should('be.disabled');
  });

  it('selects different IMAT stacks from the job tree after searching', () => {
    cy.intercept('GET', /\/api\/instrument\/IMAT\/jobs\?.*$/, {
      statusCode: 200,
      body: imatJobsResponse,
    }).as('getImatStacks');

    cy.intercept('GET', /\/plottingapi\/find_file\/instrument\/IMAT\/experiment_number\/\d+\?.*$/, {
      statusCode: 200,
      body: '/data/imat',
    }).as('findImatStack');

    cy.intercept('GET', /\/plottingapi\/imat\/list-images\?.*$/, (req) => {
      const path = String(req.query.path);
      req.reply({
        statusCode: 200,
        body: [path.includes('run-302') ? 'newest-frame.tif' : 'older-frame.tif'],
      });
    }).as('listImatImages');

    cy.intercept('GET', /\/plottingapi\/imat\/image\?.*$/, {
      statusCode: 500,
      body: 'Image rendering is outside this navigation test',
    });

    cy.visitFia('/fia/reduction-history/IMAT/stack-viewer');

    cy.get('aside[aria-label="IMAT stack jobs"]').should('be.visible');
    cy.get('@getImatStacks.all').should('have.length', 0);
    cy.get('aside[aria-label="IMAT stack jobs"]').contains('button', 'Search').click();
    cy.wait('@getImatStacks');
    cy.location('search').should('not.include', 'jobId=');
    cy.contains('[role="button"]', 'Experiment 24680').click();
    cy.contains('[role="button"]', 'IMAT00000302').click();
    cy.location('search').should('include', 'jobId=302').and('include', 'experiment=24680');
    cy.wait('@findImatStack');
    cy.wait('@listImatImages');
    cy.contains('newest-frame.tif').should('be.visible');

    cy.contains('[role="button"]', 'Experiment 13579').click();
    cy.contains('[role="button"]', 'IMAT00000301').click();

    cy.location('search').should('include', 'jobId=301').and('include', 'experiment=13579');
    cy.wait('@findImatStack');
    cy.wait('@listImatImages');
    cy.contains('older-frame.tif').should('be.visible');
  });
});
