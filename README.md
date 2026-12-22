# Flexible Interactive Automation frontend

[![Test Build](https://github.com/fiaisis/frontend/actions/workflows/yarn_build.yml/badge.svg?branch=main)](https://github.com/fiaisis/frontend/actions/workflows/yarn_build.yml) [![Cypress Tests](https://github.com/fiaisis/frontend/actions/workflows/cypress_tests.yml/badge.svg?branch=main)](https://github.com/fiaisis/frontend/actions/workflows/cypress_tests.yml) [![codecov](https://codecov.io/gh/fiaisis/frontend/branch/main/graph/badge.svg)](https://codecov.io/gh/fiaisis/frontend) [![code style: Prettier](https://img.shields.io/badge/code_style-Prettier-F7B93E?logo=prettier)](https://prettier.io/) [![License: GPL-3.0](https://img.shields.io/github/license/fiaisis/frontend)](LICENSE)

This repository is for the frontend web application side of [FIA](https://github.com/fiaisis). It uses [Yarn](https://yarnpkg.com/), [React](https://react.dev/), [TypeScript](https://www.typescriptlang.org/), [Vite](https://vite.dev/), [Material UI](https://mui.com/material-ui/), and serves as a plugin for [SciGateway](https://github.com/ral-facilities/scigateway). The application allows users to view and manage runs and reductions performed by ISIS instruments.

## Starting development

### Downloading the code

To get started developing for the frontend, first you will need to have [Node.js](https://nodejs.org/en/download/package-manager) and [Yarn](https://classic.yarnpkg.com/en/docs/install) installed and set-up on your machine. When following the install wizards just keep to default settings. You will then want to clone the [SciGateway](https://github.com/ral-facilities/scigateway) repository. From now on stick to SciGateway's `release/v4.1.1` branch (worth noting that `develop` is the repository's default branch instead of "main" or "master").

With that done, you can now clone the FIA frontend repository. This repo includes the `src/h5web` git submodule, which is required for low-level H5Web components.

Clone with submodules (recommended):

```bash
git clone --recurse-submodules https://github.com/fiaisis/frontend.git
```

Or, if you already cloned the repo:

```bash
git submodule update --init --recursive
```

### Setting up FIA as a plugin

The frontend works by building the project and then running it through SciGateway as a plugin. You will want to create a `settings.json` file in SciGateway's `public` folder. Do this by simply duplicating [`settings.example.json`](https://github.com/ral-facilities/scigateway/blob/release/v4.1.0/public/settings.example.json) and renaming it. A few adjustments will need to be made, like adding FIA as a plugin, setting `"homepageUrl"` to `"/fia"`, and pointing the `"authUrl"` to `"https://dev.reduce.isis.cclrc.ac.uk/auth"`. The `"auth-provider"` can be set to `null` or `"jwt"`. Aside from that, keep everything else as is:

```json
// settings.json
"plugins": [
  {
    "name": "fia",
    "src": "http://localhost:5001/main.js",
    "enable": true,
    "location": "main"
  }

  "auth-provider": null,
  "authUrl": "https://dev.reduce.isis.cclrc.ac.uk/auth",
  "homepageUrl": "/fia"
]
```

A `dev-plugin-settings.json` file is also needed in SciGateway's `micro-frontend-tools` folder. Like before, simply duplicate [`dev-plugin-settings.example.json`](https://github.com/ral-facilities/scigateway/blob/release/v4.1.0/micro-frontend-tools/dev-plugin-settings.example.json), rename it, and add the path to the FIA frontend build folder:

```json
// dev-plugin-settings.json
"plugins": [
  {
    "type": "static",
    "location": "C:\\[path]\\[to]\\frontend\\build", // Replace [path] and [to] with the actual path
    "port": 5001
  }
]
```

### Specifying environment variables

Unless you have a working API and data viewer set up locally, point the frontend at the staging services (requires site VPN). Vite uses `VITE_*` environment variables. See [`.env`](.env) for examples:

- `VITE_FIA_REST_API_URL`
- `VITE_PLUGIN_URL` (used by SciGateway for certain asset URLs)
- `VITE_DEV_MODE` (optional)

If you want to run the experiment viewer, you must have the plotting service running locally as remote server restricts access from the outside.
To control where the plotting service is running, set `VITE_FIA_PLOTTING_API_URL` in your `.env` file.

### Comparing GEM detector banks

Open a focused GEM NeXus output in the Experiment Viewer's **1D view**. The **Banks** panel
selects all available banks by default. Clear **All banks** and tick the banks you want to
compare. **X-axis** switches between d-spacing (Å), time of flight (µs) and index. Choose
**Dataset** to browse other arrays. Comparing a bank with an ordinary dataset uses index.

Each bank uses its own coordinates. For a standard `GEM104005.nxs` output with time of flight
in NeXus, the plotting service must also be able to find files such as `GEM104005-b_1-d.dat`
under the same experiment's reduction directory to display d-spacing. A warning identifies
any banks that cannot be plotted on the chosen axis.

## Running the frontend for the first time

Assuming all the previous steps have been completed, you can now use these commands in the terminal to get the web application running.

### `yarn install`

Installs the necessary dependencies for the project. Run this after adding new dependencies or switching to branches with a modified [`package.json`](package.json).

### `yarn build`

Builds the app with Vite into `build/` for use as a SciGateway plugin. Do this whenever the frontend changes; `build/` is not tracked by Git and SciGateway serves this folder.

Notes:

- The default build expects React and ReactDOM to be provided by the host (externals). If your host does not provide them, use `yarn build:standalone` to bundle React into `build/main.js`.
- The Monaco AMD build is copied into `build/monaco/vs` as part of the build (see [Monaco editor assets](#monaco-editor-assets)); this adds around 24 MB to `build/` and to the container image.
- On Windows, SciGateway may lock files in `build/` while serving them. Stop SciGateway before rebuilding to avoid `EPERM` errors.

### `yarn start`

Runs the Vite dev server on http://localhost:3000.

- For quick standalone development (no SciGateway), the web app will be hosted at http://localhost:3000 by default.
- For testing as a plugin for SciGateway, build with `yarn build` and start SciGateway. The plugin will be available at the route configured in SciGateway.

#### Other useful dev commands:

- `yarn preview`: Serves the built `build/` output for local checks.
- `yarn serve:build`: Builds and previews on port 5001.

### Monaco editor assets

The script editors (reduction scripts and live-data scripts) use Monaco. By default
[`@monaco-editor/react`](https://github.com/suren-atoyan/monaco-react) loads Monaco from the jsDelivr
CDN, which would mean a third party decides which Monaco version users get (the loader pins its own
version, independent of our `monaco-editor` dependency) and the editors break whenever that CDN is
unreachable. Instead, we serve the AMD build of the `monaco-editor` package we already depend on.

- `scripts/copy-monaco.mjs` copies `node_modules/monaco-editor/min/vs` to `public/monaco/vs`. It is
  registered in `vite.config.ts` as `monacoAssetsPlugin()`, so it runs whenever Vite resolves its
  config — `vite dev`, `vite build`, Vitest and the Cypress component dev server all get the assets
  without any `package.json` wiring (CI starts Cypress directly). It can also be run on its own with
  `yarn copy-monaco`. It is a no-op when the copy already matches the installed package version, and
  `public/monaco` is generated, so it is not tracked by Git. Staging happens at config-resolution
  time rather than in `buildStart`, because the Cypress component dev server serves as soon as it
  listens and a request arriving mid-copy gets the SPA fallback HTML instead of the script.
- `src/lib/monaco.ts` points the loader at that copy (`loader.config({ paths: { vs } })`) and is imported
  for its side effect from `src/index.tsx`. The path is resolved in the same module: the assets
  follow `main.js` rather than the page, because they are copied into `build/` beside it. So it is
  `/monaco/vs` standalone, `/f-i-a/monaco/vs` inside a deployed SciGateway, and
  `http://localhost:5001/monaco/vs` when a SciGateway on one port loads a locally built plugin from
  another (`VITE_PLUGIN_URL`, if set to an absolute URL, still wins). Resolving against the page instead
  is what makes "Running inside SciGateway" hang: the host has no such file and answers with its SPA
  fallback — `200 OK`, `index.html` — so the loader never defines `monaco` and the editor sits on its
  loading placeholder without ever raising an error.
- Nothing is downloaded until an editor actually mounts, so pages without an editor pay nothing.
- `cypress/component/MonacoSelfHosted.cy.tsx` fails if Monaco is ever fetched from the CDN again. It
  serves everything from one origin, so it cannot see the cross-origin case above; `src/lib/monaco.test.ts`
  covers that instead.
- When editing code that touches the editor, use the Monaco instance passed to
  `onMount(editor, monaco)`. Do not `import * as monaco from 'monaco-editor'` in application code: a
  value import bundles a second copy of Monaco and gives you an instance that cannot see the models the
  editor is displaying. Type-only imports (`import type * as monaco from 'monaco-editor'`) are fine.

## Container files

Certain features of the frontend such as the help page are handled by files in SciGateway which are overwritten during production to display the correct information to users. Files for this purpose are stored in the [`container`](https://github.com/fiaisis/frontend/tree/main/container) folder. Any changes made locally to this folder won't be visible when running the web application using `yarn start`. So to test changes, you either need to modify SciGateway's files or create a container image. To do this we recommend installing and using [Docker](https://www.docker.com/).

#### To build the frontend:

```bash
docker build . -t ghcr.io/fiaisis/frontend -f ./frontend.dockerfile
```

#### To build SciGateway (NOTE: the working directory needs to be in the container folder for this):

```bash
docker build . -t ghcr.io/fiaisis/scigateway -f ./scigateway.dockerfile
```

#### To run the frontend container:

```bash
docker run --rm -it -p 8080:80 ghcr.io/fiaisis/frontend
```

#### To run the SciGateway container (NOTE: without the frontend running on the same local network this will not display the plugin):

```bash
docker run --rm -it -p 8080:80 ghcr.io/fiaisis/scigateway
```

To access the websites made by the above containers navigate to http://localhost:8080.

<span style="color:red">BEWARE:</span> this can give false positives. Do not push changes to SciGateway as we do not develop in that repo.

## Package issues

H5Web is intentionally pinned to `17.0.0-beta.1`. Vite and TypeScript resolve H5Web imports to the source in the `src/h5web` submodule so our custom viewers can access internal components and styles. The installed `@h5web/app` and `@h5web/lib` packages supply supporting dependencies and must be pinned to that same exact version.

Dependabot updates for H5Web and incompatible Three.js versions are held while this source version is in use. For a future H5Web upgrade, update the submodule commit and both package pins together, regenerate `yarn.lock`, review the Dependabot restrictions, and run the build and viewer tests.

Keep `three` pinned to `0.182.0` while using the current H5Web submodule. H5Web implements plot zoom with camera scaling, which [Three.js r183 removed from the view matrix](https://github.com/mrdoob/three.js/releases/tag/r183). Newer versions let axes change while the plotted data stays at its original size. Run `cypress/component/ViewerZoom.cy.tsx` when updating H5Web or Three.js to check rendered zoom, pan, and reset behavior.

When adding new dependencies to [`package.json`](package.json) or switching between branches with different dependencies, run `yarn install` to update the `node_modules` folder.

Occasionally there are issues with package conflicts that require `node_modules` and `yarn.lock` to be deleted and the cache cleared. You can do this with the following command:

```bash
rm -rf node_modules && yarn cache clean && rm -f yarn.lock && yarn install
```

## Writing browser tests

The FIA frontend uses [Cypress](https://www.cypress.io/) for end-to-end and component testing. These tests run in a [workflow](.github/workflows/cypress_tests.yml) whenever a commit is pushed or a pull request is merged. Tests can also be run locally.

For writing your own tests, follow the guide [here](https://docs.cypress.io/guides/end-to-end-testing/writing-your-first-end-to-end-test). Component examples live in [`cypress/component`](cypress/component), and e2e examples live in [`cypress/e2e`](cypress/e2e).

The e2e tests are written to work in plugin-style routing (`/fia/...`) and stub API responses with `cy.intercept(...)` so they do not require live SciGateway-backed authentication data.

## Additional scripts

Here are a few other scripts to be aware of:

### `yarn cypress open`

Opens the Cypress Test Runner. This provides a graphical display for running end-to-end and component tests within a browser.

### `yarn cypress run`

Runs Cypress tests headlessly in the terminal.

### `yarn cypress:run:e2e`

Runs only end-to-end specs.

### `yarn cypress:run:component`

Runs only component specs.

### `yarn run-frontend`

A helper script which builds the frontend and then navigates to the `SciGateway` folder (assuming it's in an adjacent directory) and runs `yarn start` there.

## Learn more

- [TypeScript documentation](https://www.typescriptlang.org/docs/)
- [React documentation](https://react.dev/)
- [Yarn documentation](https://classic.yarnpkg.com/en/docs/)
- [Vite documentation](https://vite.dev/guide/)
- [Material UI documentation](https://mui.com/material-ui/getting-started/overview/)
- [Cypress documentation](https://docs.cypress.io/guides/overview/why-cypress)
- [Docker documentation](https://docs.docker.com/get-started/)
