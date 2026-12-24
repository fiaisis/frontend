# AGENTS.md

Guidance for coding agents working in this repository.

## What this repo is

`frontend` is the React/TypeScript/Vite micro-frontend plugin for the Flexible Interactive
Automation (FIA) system (see `README.md`). It is built as an IIFE bundle (`build/main.js`) that
exposes `window.fia`, and is loaded as a plugin by `scigateway`'s micro-frontend host shell at
runtime — it is **not** a standalone deployable web app on its own. It lets users browse and manage
instrument runs/reductions, view NeXus/HDF5 data (via the `h5web` git submodule), view IMAT image
stacks, and view live-reduction logs/plots.

## Position in the FIA service

### Overarching FIA architecture

FIA is a multi-repository system (all checked out as siblings under the same parent workspace
directory) that automatically reduces instrument data, and also lets users browse, plot, and rerun
that data interactively:

```text
[ISIS Instrument Archive (/archive, /imat) & lastrun.txt]
        │
        ▼
  file-watcher (Kopf Operator + Per-Instrument Watcher Pods)
        │  publishes file path to RabbitMQ: `watched-files`
        ▼
  run-detection ◄──── fetches instrument rules (`GET /instrument/{inst}/specification`) ────► FIA-API
        │  ingests .nxs metadata, verifies rules, publishes JobRequest JSON
        │  to RabbitMQ: `scheduled-jobs` (or retries via `failed-watched-files`)
        ▼
  jobcontroller (job_creator) ◄──── requests PreScript (`GET /script/{inst}`) & posts Job ──► FIA-API ◄──► autoreduction-scripts
        │  spawns Kubernetes Job in cluster:
        ├──► Main container: runners (`ghcr.io/fiaisis/mantid` or `mantid-imaging`) -> writes reduced data to `/ceph`
        └──► Sidecar container: jobcontroller (job_watcher) -> updates job status/outputs in FIA-API (`PATCH /job/{id}`)

[Interactive / Web & Live Data Paths]
  scigateway (Host App) ──► frontend (THIS REPO) (FIA React Plugin)
                                ├──► fia-auth (UOWS login, JWT verify/refresh, `/experiments` RB lookup)
                                ├──► FIA-API (runs, jobs, scripts, specifications, reruns -> `watched-files` / `scheduled-jobs`)
                                └──► plotting-service (h5grove NeXus/HDF5 & IMAT image serving from `/ceph` & `/imat`)

  Kafka (`<INST>_events`, `<INST>_sampleEnv`, `<INST>_runInfo`)
        └──► live-data (Live Data Operator + Mantid Live Data Processor fetching `/live-data/{inst}/script` from FIA-API)

  LLSP (Long Lived Script Processors: `LLSP-API` + RabbitMQ + Celery `LLSP-Worker` built on `ghcr.io/fiaisis/mantid`)

[Infrastructure & Deployment]
  k8s (Terraform + Ansible for OpenStack clusters, Redpanda, local Minikube)
  gitops (ArgoCD App-of-Apps & Kustomize `base`/`envs`/`variants` manifests for all FIA services)
```

### This repository's location (upstream, downstream & siblings)

- **Role**: The only user-facing web UI in FIA; everything else in the system exists to produce
  data or answer API calls this plugin makes on the user's behalf.
- **Hosted by**: `scigateway` (`../scigateway`, upstream `ral-facilities/scigateway`) — the
  micro-frontend shell application. **Do not develop inside `../scigateway` itself**; this repo's
  `container/` directory (below) is the sanctioned place to customize scigateway's *deployed*
  appearance for FIA.
- **Downstream callees (what `frontend` calls)**, all via `src/lib/` API clients:
  - `FIA-API` (`../FIA-API`) — runs, jobs, scripts, specifications, and rerun/resubmit requests, at
    `VITE_FIA_REST_API_URL` (proxied to `/api` in dev).
  - `plotting-service` (`../plotting-service`) — H5Web/NeXus data, IMAT image stacks, and live-data
    SSE streams, at `VITE_FIA_PLOTTING_API_URL` (proxied to `/plottingapi` in dev).
  - `fia-auth` (`../fia-auth`) — indirectly: authentication itself is owned by `scigateway`/`fia-auth`
    (`authUrl` in SciGateway's `settings.json`), and this plugin only reads the resulting
    `scigateway:token` from `localStorage` (see "Auth & API client conventions" below).
- **Sibling repositories to check when changing contracts**: `../FIA-API` (REST response shapes
  consumed by `src/lib/api.ts` and page components), `../plotting-service`
  (`src/lib/plottingServiceAPI.ts`, `src/lib/useLiveDataSSE.ts`), `../fia-auth` /
  `../scigateway` (auth token storage key and refresh event contract), and `../gitops`
  (`components/frontend/` and `components/scigateway/` deployment manifests).

### Core technologies
- **React 18** + **TypeScript** + **Vite**: SPA framework, language, and build tool (see
  `package.json` / `vite.config.ts` for exact pinned versions — do not hardcode versions here).
- **MUI** (`@mui/material`, `@mui/icons-material`, `@mui/system`, `@mui/x-date-pickers`): the sole
  component library. The legacy `@material-ui/core`/`@material-ui/icons` (MUI v4) packages have been
  removed from `package.json` (they were unused dependencies) — do not reintroduce them.
- **h5web** (`src/h5web/`, a **git submodule** pinned to a specific branch/tag — see
  `src/.gitmodules`): low-level HDF5/NeXus viewer components, aliased in `vite.config.ts` so the
  `@h5web/*` npm packages' supporting code is used alongside the submodule's source for internal
  viewer components.
- **Monaco Editor** (`@monaco-editor/react`, `monaco-editor`): embedded script editor. Monaco is **served
  by this plugin, not loaded from a CDN** — `scripts/copy-monaco.mjs` copies the AMD build of the
  `monaco-editor` package into `public/monaco/vs`, and is registered in `vite.config.ts` as
  `monacoAssetsPlugin()` so it runs whenever Vite resolves its config (dev, build, Vitest and the
  Cypress component dev server — CI invokes Cypress directly rather than through a `package.json`
  script); `yarn copy-monaco` runs it by hand, and the directory is generated and gitignored.
  `src/lib/monaco.ts` points the loader at it via `loader.config({ paths: { vs } })`, with the path
  resolved in `src/lib/monaco.ts` so the assets follow `main.js` rather than the page (see "Plugin
  assets come from the plugin's origin" under "General working practices").
  `cypress/component/MonacoSelfHosted.cy.tsx` guards this: it fails if Monaco is fetched from
  `cdn.jsdelivr.net` again, or if those assets stop being served as scripts — but it serves everything
  from one origin, so it cannot catch a cross-origin path bug (`src/lib/monaco.test.ts` does).
  Always use the Monaco
  instance given to `onMount(editor, monaco)`; a value import of `monaco-editor` bundles a second,
  disconnected copy (type-only imports are fine). See `README.md` for details.
- **i18next** / **react-i18next**: internationalization.
- **Axios**: HTTP client (`src/lib/api.ts`).
- **Vitest** (not Jest, despite `@types/jest` and `setupTests.ts` lingering in the tree — see
  "Testing" below): unit/component test runner, configured in `vitest.config.ts`.
- **Cypress**: component and E2E browser testing.
- **ESLint** + **Prettier** + **Husky** + **lint-staged**: linting, formatting, and pre-commit hooks.

---

## Repository structure

```
src/                          Application source
  components/                 Reusable UI components (config settings drawer, data viewer, IMAT
                               stack viewer, experiment viewer, job table, navigation, etc.)
  pages/                      Top-level routed pages (Homepage, Instruments, Jobs, DataViewer,
                               ExperimentViewer, IMATViewer, LiveData, ValueEditor, LiveValueEditor,
                               PageChrome)
  lib/                        API clients and hooks (FIA-API and plotting-service Axios clients,
                               SciGateway auth-token wiring, live-data SSE / live-log hooks,
                               instrument metadata/support)
  h5web/                      Git submodule (silx-kit/h5web) providing low-level HDF5/NeXus viewer
                               internals aliased in `vite.config.ts`
  images/                     Per-instrument images used on the Instruments page
  (top-level files)           App shell, routing, global styles, and the micro-frontend entrypoint
                               that registers `window.fia` via single-spa-react

cypress/                      Cypress test suite
  component/                  Component tests (Vite dev server)
  e2e/                        End-to-end tests (run against a live `yarn start` dev server)
  fixtures/                   Binary/data fixtures for viewer tests

server/                       Standalone Node/Express server (`yarn serve:backend`)
scripts/                      Build-time helper scripts run from `package.json` (currently
                               `copy-monaco.mjs`, which stages the self-hosted Monaco assets — also
                               imported by `vite.config.ts` as a plugin, so nothing else has to invoke it)
container/                    Deployment assets for two separate images — one Dockerfile that builds
                               and serves this plugin via nginx (`ghcr.io/fiaisis/frontend`), and a
                               second Dockerfile + JSON/HTML/image overrides that layer FIA branding,
                               help pages, and default plugin settings onto the upstream SciGateway
                               host image (`ghcr.io/fiaisis/scigateway`); see "Container images"
                               below before touching this directory
.github/workflows/            CI workflows: build & unit tests, Cypress tests, container build/push,
                               scorecard, and Trivy scanning
Root config files             `package.json` (source of truth for dependencies, scripts, Yarn pin,
                               and Node `engines` range) plus Vite, Vitest, and Cypress configs
```

---

## `package.json` — read this first

`package.json` is the single source of truth for dependencies, scripts, and the required Node/Yarn
versions. Read it before adding dependencies or changing build/test/lint commands:

- `engines.node` constrains the supported Node.js version range — check it (not this document)
  before assuming a Node version.
- **Yarn, not npm**, for all dependency management. Note that the Yarn version actually used is
  **Berry 3.3.0**, pinned by `yarnPath` in `.yarnrc.yml` (with `nodeLinker: node-modules` and a Berry
  format `yarn.lock`) — the `packageManager: yarn@1.22.22` field in `package.json` is stale and is not
  what `yarn --version` reports. Two practical consequences: CI's `yarn install --immutable` is a Berry
  flag, and **Berry does not run `pre<script>`/`post<script>` lifecycle hooks**, so work that must
  happen around a build cannot rely on a `prebuild` hook. This is one reason the Monaco asset staging
  is a Vite plugin (`monacoAssetsPlugin` in `vite.config.ts`) rather than a script or hook: it also
  covers tools invoked directly, such as CI's Cypress component run.
- The `scripts` block is the authoritative list of available commands (`start`/`dev`, `build`,
  `build:standalone`, `test`, `cypress:*`, `lint:js`, `format`, etc.) — prefer running these over
  invoking the underlying tools (`vite`, `vitest`, `cypress`, `eslint`) directly with ad hoc flags.
- `react-scripts`, the CRA-era `eslintConfig: { extends: "react-app" }` block, the `"eject"` script,
  and `src/react-app-env.d.ts` have been removed as unused leftovers from before the Vite migration
  — the actual build/dev/test tooling is Vite + Vitest + the `lint:js` ESLint invocation (config in
  `.eslintrc.js`), not CRA. Don't reintroduce CRA-specific tooling or assume CRA behavior.
- `resolutions` pins `@types/react` and the TypeScript ESLint packages — be aware of these when
  debugging version-mismatch dependency issues.
- As with `pyproject.toml` in the Python FIA repos, `package.json` is the single source of truth for
  dependency versions and which packages are actually included — do not hardcode package versions in
  this document (the `h5web` git submodule is the one exception: its version is tracked via
  `src/.gitmodules`, not `package.json`).

---

## Setup: submodule, Node, and dependencies

This repo embeds `h5web` as a **git submodule** at `src/h5web`, pinned to a specific branch/tag in
`src/.gitmodules`. Submodule contents must be present before `yarn install`/`yarn build` will work.

1. **Clone with submodules** (or initialize them afterwards):
   ```shell
   git clone --recurse-submodules https://github.com/fiaisis/frontend.git
   # or, in an existing checkout:
   git submodule update --init --recursive
   ```
2. **Install dependencies** (matches CI's `yarn install --immutable`):
   ```shell
   yarn install
   ```
3. Do not assume `node_modules`/`yarn.lock` are in a good state across branch switches — if you hit
   odd dependency/type errors after switching branches, per `README.md`:
   ```shell
   rm -rf node_modules && yarn cache clean && rm -f yarn.lock && yarn install
   ```

### Running the FIA plugin standalone vs. inside SciGateway

**For manual testing of anything that has to show real data, use Mode 2 (`yarn run-frontend`).** It is the
only one of the two that authenticates: the host sends the browser to `authUrl`
(`https://dev.reduce.isis.cclrc.ac.uk/auth`), and the JWT that comes back is stored on the
`http://localhost:3000` origin under `scigateway:token` — which is exactly what the production plugin build
from `yarn build` reads (see "Auth & API client conventions"). Mode 1 is still the right tool for layout work
because it hot-reloads, but against the hosted backends it shows no data at all — see the caveat under Mode 1
before concluding that an empty table means an empty environment. A FIA-API you run yourself is the exception,
because it can answer without a token.

As shipped, both modes talk to the **staging** deployment: FIA's gitops environments are named `staging` and
`production`, and the staging ingress host is `dev.reduce.isis.cclrc.ac.uk` (production is
`reduce.isis.cclrc.ac.uk`), so "the dev backend" named in `vite.config.ts` and `.env` *is* staging rather than
a third environment to go looking for. Pointing a mode at a locally-run service is still supported —
`../FIA-API` and `../plotting-service` are siblings, the proxy targets are in `vite.config.ts`, the baked URLs
are `VITE_FIA_REST_API_URL`/`VITE_FIA_PLOTTING_API_URL` in `.env`, and a FIA-API started with `DEV_MODE=True`
serves without auth and with `root_path=/` (see `../FIA-API/README.md`). Check the live mapping with
`kubectl get httproute -A --context staging` (see "Kubernetes commands") if you need to be sure which build is
answering.

#### Mode 1: Standalone dev server (`http://localhost:3000`, no SciGateway) — layout/HMR only
```shell
yarn start
```
In dev mode, Vite proxies `/api`, `/auth`, `/plottingapi`, and `/data-viewer` to
`https://dev.reduce.isis.cclrc.ac.uk` (see `vite.config.ts`) unless you point those services at
something else — this requires site VPN access for the proxied dev backend.

**Why Mode 1 shows no data against the hosted backends, in case the empty table surprises you:** `isDev` makes
`src/lib/api.ts` send `Authorization: Bearer ` with an empty token, and the Vite proxy injects no auth of its
own, so staging answers every `/api/...` request with `401 {"detail":"Not authenticated"}` — verify with
`curl -i http://localhost:3000/api/instrument/IMAT/jobs?limit=25&offset=0`. `useFetchJobs` and
`useFetchTotalCount` in `src/lib/hooks.ts` swallow that into `console.error`, so the visible symptom is a
fully-rendered page with an **empty table** and no on-page error, on every page that lists jobs or files
(`/fia/reduction-history/<INSTRUMENT>`, the stack viewer, the experiment viewer). None of that applies to a
locally-run FIA-API in `DEV_MODE`, which never looks at the header, so check the Network tab before blaming
the token. Use Mode 1 for styling, layout and hot reload; use Mode 2, or the `cy.intercept(...)` stubs in
`cypress/e2e/`, the moment the test involves real runs against staging.

Port `3000` is also the port the SciGateway host uses in Mode 2, so the two modes are mutually
exclusive. Check nothing is already listening (`ss -ltn | grep -E ':3000|:5001'`) before starting
either; a stale instance from a previous session is the usual cause of a "blank plugin" or an
`EADDRINUSE` failure.

#### Mode 2: Running FIA inside the `scigateway` host application (the way to test manually)

This is the setup that matches how the plugin is really deployed, and the only one with a working login. Note
that once you are logged in the plugin does **not** go through the Vite proxy: `yarn build` bakes the absolute
`VITE_FIA_REST_API_URL`/`VITE_FIA_PLOTTING_API_URL` values from `.env`
(`https://dev.reduce.isis.cclrc.ac.uk/api` and `.../plottingapi`) into `build/main.js`, so the calls are
cross-origin from the host on `:3000` to staging — which works because staging's CORS allowlist admits
`http://localhost:3000` with an `authorization` header (`curl -X OPTIONS` that host with those headers to
confirm if it ever stops working). Site VPN is still required.

1. **Locate or clone `scigateway`**:
   - Check whether `scigateway` is already present at the same directory level (`../scigateway`).
   - If `../scigateway` does not exist, search for an existing checkout or **ask the user** where
     `scigateway` lives (or confirm before cloning it into `../scigateway`):
     ```shell
     git clone https://github.com/ral-facilities/scigateway.git ../scigateway
     ```
2. **Apply the required local (gitignored) configuration in `scigateway`**:
   `scigateway` requires two gitignored JSON files copied and modified from their tracked
   `*.example.json` counterparts (you can inspect existing local changes at any time with
   `git -C ../scigateway status --ignored` and `diff -u` against the `.example.json` files):
   - **`../scigateway/public/settings.json`** (copied from `public/settings.example.json`):
     Replace the `demo_plugin` entry in `"plugins"` and point `"authUrl"` at the FIA dev auth
     service (optionally adding `"homepageUrl": "/fia"`):
     ```json
     "plugins": [
       {
         "name": "fia",
         "src": "http://localhost:5001/main.js",
         "enable": true,
         "location": "main"
       }
     ],
     "ui-strings": "res/default.json",
     "auth-provider": "jwt",
     "authUrl": "https://dev.reduce.isis.cclrc.ac.uk/auth",
     ```
   - **`../scigateway/micro-frontend-tools/dev-plugin-settings.json`** (copied from
     `micro-frontend-tools/dev-plugin-settings.example.json`):
     Point the static plugin server on port `5001` to the absolute path of this repo's `build/`
     directory:
     ```json
     {
       "plugins": [
         {
           "type": "static",
           "location": "/absolute/path/to/frontend/build",
           "port": 5001
         }
       ]
     }
     ```
3. **Install `scigateway` dependencies (first time only)**:
   ```shell
   cd ../scigateway && yarn install
   ```
   *(This also runs `scigateway`'s `postinstall` hook `yarn copy-cdn-fallbacks`, which copies
   `react.production.min.js` and `react-dom.production.min.js` into `public/` so externals resolve.)*
4. **Build `frontend` and launch `scigateway`** — `yarn run-frontend` is the preferred command for a
   working local instance, and it is the command to re-run after every change to `frontend` sources
   (it always rebuilds first):

   ```shell
   yarn run-frontend   # runs: yarn build && cd ../scigateway && yarn dev
   ```

   `yarn dev` in `scigateway` uses `concurrently` to start three processes: `yarn serve:plugins`
   (a static server for `frontend/build/`, so `build/main.js` is served on
   `http://localhost:5001/main.js`), `node server/auth-server.js`, and the SciGateway Vite host on
   `http://localhost:3000`. To reuse an existing `build/` instead of rebuilding, run the two steps
   separately:

   ```shell
   yarn build
   cd ../scigateway && yarn dev
   ```

   Because `serve:plugins` serves `build/` from disk on every request, a plain `yarn build` followed
   by a browser reload is enough to pick up `frontend` changes without restarting `scigateway` (on
   Windows, stop `scigateway` before rebuilding if `serve:plugins` locks files in `build/`).
   `yarn build:standalone` additionally bundles React/ReactDOM into `build/main.js` for hosts that
   do not provide them as externals (the default `yarn build` treats `react` and `react-dom` as
   externals provided by `scigateway`).

   One of the three processes is meant to exit: with `authUrl` pointed at the real FIA dev auth
   service, `node server/auth-server.js` prints `authUrl is not set to example auth server URL so not
   starting example auth server` and exits with code `0`. That is SciGateway's bundled example auth
   server standing down rather than a crash — the plugin server on `5001` and the host on `3000` are
   the two processes that have to stay up.

#### Endpoints to test a running instance

Both origins have to be up at once: the host on `:3000` fetches `http://localhost:5001/main.js` and
mounts `window.fia` under the `/fia` router basename in `src/App.tsx`. **Browse the plugin through
`:3000`** — `:5001` serves only the bundle (no SPA fallback, no host chrome), which is the local
equivalent of the rule in "Plugin assets come from the plugin's origin" below. A request to `:5001`
that does not return `200` means the `location` in `dev-plugin-settings.json` is wrong or `yarn build`
never wrote `build/main.js`.

| URL | What it is |
| --- | --- |
| `http://localhost:5001/main.js` | The bundle currently on disk — use it to confirm the host is loading *your* latest `yarn build` |
| `http://localhost:3000/` | SciGateway host shell; sends you to the `authUrl` login (`dev.reduce.isis.cclrc.ac.uk/auth`), so live data needs site VPN and RAL credentials |
| `http://localhost:3000/fia/` | FIA plugin home (`Homepage`) |
| `http://localhost:3000/fia/instruments` | Instruments page |
| `http://localhost:3000/fia/reduction-history` | Reduction history across instruments |
| `http://localhost:3000/fia/reduction-history/<INSTRUMENT>` | Per-instrument jobs/reductions table |
| `http://localhost:3000/fia/reduction-history/IMAT/stack-viewer?jobId=<ID>` | IMAT stack viewer; `&imageIndex=<n>` selects the frame, `&viewerSize=fit\|small\|medium\|large\|full` the preset |
| `http://localhost:3000/fia/reduction-history/IMAT/latest-image` | The reduction-history page's "Latest image" tab for IMAT |
| `http://localhost:3000/fia/experiment-viewer` | Experiment (reduction outputs) viewer |
| `http://localhost:3000/fia/live-data/<INSTRUMENT>` | Live-reduction logs and plots |
| `http://localhost:3000/fia/data-viewer/view/<INSTRUMENT>/<EXPERIMENT>/<FILE.nxs>` | H5Web NeXus/HDF5 viewer for one reduced file |

Routes are SPA routes: `curl`ing any `/fia/...` path returns the host's `index.html` with a `200`
regardless of whether the route exists, so use that only to check the host is serving — confirm
real behaviour in the browser or with the Cypress specs in `cypress/e2e/`.

### Environment variables (`VITE_*`)
Read via `import.meta.env` and documented in `.env` (not readable by this agent due to sandbox
policy — treat `.env` and `README.md` as the source of truth, and re-verify directly if unsure):
- `VITE_FIA_REST_API_URL` — base URL for `FIA-API` calls in `src/lib/api.ts` / `useLiveLogs.ts`
  (proxied to `/api` in dev via `isDev`).
- `VITE_FIA_PLOTTING_API_URL` — base URL for `plotting-service` calls in `src/lib/api.ts`,
  `plottingServiceAPI.ts`, `useLiveDataSSE.ts`, and `pages/DataViewer.tsx` (proxied to
  `/plottingapi` in dev).
- `VITE_DEV_MODE` — when `"true"`, forces the same dev-proxy/no-auth code paths as Vite's own `DEV`
  flag (`isDev` in `src/lib/api.ts`, `useLiveDataSSE.ts`, `useLiveLogs.ts`).
- `VITE_H5GROVE_BATCH_SIZE` — batch size for H5Grove dataset fetches in `plottingServiceAPI.ts`
  (defaults to `50` if unset/invalid).
- `VITE_PLUGIN_URL` — not referenced in `src/`, but is consumed by `scigateway` (`../scigateway`)
  for certain asset URLs when hosting this plugin; keep it defined in
  `container/frontend.dockerfile` even though this repo's own code doesn't read it directly.
  (`VITE_FIA_DATA_VIEWER_URL` was a stale, unused env var and has been removed from
  `container/frontend.dockerfile` and `README.md`.)
- In production (`container/frontend.dockerfile`), `VITE_*` values are baked in as Vite **build-time**
  envs — changing one requires rebuilding the Docker image, not just restarting the container.

---

## Auth & API client conventions (`src/lib/api.ts`)

- The access token is **not** owned by this repo: it is read from `localStorage.getItem('scigateway:token')`
  and attached as `Authorization: Bearer <token>` on every `fiaApi`/`h5Api` request (skipped in dev
  mode, where the dev proxy handles auth).
- On a `403` response, the request is queued and a `scigateway` custom DOM event
  (`detail.type === 'scigateway:api:invalidate_token'`) is dispatched to ask the SciGateway host to
  refresh the token; `retryFailedAuthRequests()` / `clearFailedAuthRequestsQueue()` are the
  corresponding hooks SciGateway is expected to call back into. Preserve this contract exactly if
  you touch auth/interceptor code — it is the one concrete coupling point with `../scigateway` and
  `../fia-auth`'s refresh flow.

## Container images — two separate, differently-triggered builds

`.github/workflows/build-push-action.yml` builds **two independent images** from this repo, and
only one of them is "this plugin":

1. **`ghcr.io/fiaisis/frontend`** (`container/frontend.dockerfile`) — always built on every push to
   `main`. This is the actual FIA plugin bundle served by nginx. It needs no extra steps for the
   self-hosted Monaco assets: the Dockerfile copies all of `build/`, which already contains
   `build/monaco/vs` (adds roughly 24 MB to the image).
2. **`ghcr.io/fiaisis/scigateway`** (`container/scigateway.dockerfile`) — only rebuilt when specific
   paths change (`container/scigateway.dockerfile`, `container/scigateway-page-title.js`,
   `container/settings.json`, `container/default.json`, `container/images/**`,
   `container/favicon.ico`, `container/index.html`, checked via `dorny/paths-filter`). This image
   layers FIA's branding/default settings/help pages
   on top of the **upstream** SciGateway application — it does **not** contain this repo's own
   plugin code, and editing it is **not** the same as developing inside `../scigateway`'s own
   source (which `README.md` explicitly warns against). Only touch these `container/` files when
   asked to change SciGateway's *deployed configuration/branding* for FIA, not its behavior.

Both images, once built, have their staging manifests (`components/frontend/` and
`components/scigateway/`) automatically updated in `../gitops` by this workflow.

---

## Testing

- **Unit/component tests run under Vitest, not Jest** (`vitest.config.ts` merges `vite.config.ts`
  and sets `environment: 'jsdom'`, `setupFiles: ['./src/setupTests.js']`). `src/setupTests.ts`
  (TypeScript, near-identical content) appears to be an unused leftover — the configured entrypoint
  is `setupTests.js`. `@types/jest` is present as a dependency but is not the active test runner.
  ```shell
  yarn test            # vitest run --coverage
  yarn test:watch      # vitest (watch mode)
  ```
  Coverage excludes `src/h5web/**`, `cypress/**`, and a handful of entrypoint/setup files — see
  `vitest.config.ts` for the exact list before assuming a file should/shouldn't be covered.
- **Never import the `@mui/icons-material` barrel** — take each icon from its own module
  (`import Edit from '@mui/icons-material/Edit'`), which is what the rest of the app already does.
  The barrel re-exports ~10,600 components: Rollup tree-shakes it happily in `yarn build`, but Vitest
  walks it module by module, which measured **177 s before a test file ran its first test** with the
  worker sitting idle. That is enough to make a page spec look hung — switching six files to deep
  imports took `src/pages/LiveData.test.tsx` from ~166 s per run to 16 s — and `.eslintrc.js` now
  blocks the barrel with `no-restricted-imports`. The same caution applies to any dependency whose
  barrel is thousands of small modules: check the `import` figure in Vitest's `Duration` line before
  blaming a test.
- **Run tests in narrow, time-boxed batches while iterating.** Slow imports and tests waiting on
  mocked backend requests can both make a suite appear stalled. Prefer running just the files
  affected by the change, with an explicit shell timeout below the cumulative worst case of
  `vitest.config.ts`'s 15 s `testTimeout`/`hookTimeout`:
  ```shell
  # the file under test, plus the specs that cover the components it changed
  timeout 240 npx vitest run --no-coverage src/components/experimentViewer/Viewer2D.test.tsx
  ```
  Save the full `yarn test` (with coverage, for the coverage-parity check below) for once the change
  is otherwise complete, and time-box it from a terminal you can interrupt.
- **Read Vitest's `Duration` line, and do not trust an oversubscribed batch.** It reports
  `transform`/`setup`/`import`/`tests`: a big `import` points to the module graph (see the icon-barrel
  warning above), while a big `tests` figure means time spent executing tests. Specs mounting H5Web
  (three.js) or MUI menus can be timing-sensitive, so running many files in parallel can cause
  failures in files nothing you touched — observed on a 23-file batch: nine failures in `Viewer2D`,
  `jobs/Filters` and `jobs/InstrumentSelector` that all passed when run individually. Re-run any
  file a batch blames on its own, or use `--no-file-parallelism`, before chasing a regression:
  ```shell
  timeout 240 npx vitest run --no-coverage --no-file-parallelism src/components/jobs/Row.test.tsx
  ```
  If an isolated run still appears hung, compare it against `main` before attributing the problem
  to your change. The previous apparent hangs in `LiveData.test.tsx` and `ExperimentViewer.test.tsx`
  were traced to the icon-barrel import; `ExperimentViewer` also has substantial test execution
  time after that import is fixed.
- **Cypress component tests** (Vite dev server, no running app needed):
  ```shell
  yarn cypress:run:component
  timeout 600 npx cypress run --component --spec cypress/component/ColourBarLimits.cy.tsx  # one spec
  ```
  As with Vitest, prefer a single `--spec` (and a shell `timeout`) while iterating — a component spec
  starts a Vite dev server per run and retries every failing command for 4 s, so whole-suite runs are
  slow and a spec stuck on a missing element is slow in the same way.
- **Cypress E2E tests** (require a running dev server at `http://127.0.0.1:3000`, matching
  `cypress.config.ts`'s `baseUrl`; CI starts one via `yarn start --host 127.0.0.1 --port 3000 --strictPort`):
  ```shell
  yarn start &   # or let `cypress-io/github-action`'s `start`/`wait-on` handle this in CI
  yarn cypress:run:e2e
  ```
  E2E specs stub backend responses with `cy.intercept(...)` (per `README.md`) rather than requiring
  live SciGateway-backed auth, so they don't need `VITE_FIA_REST_API_URL`/auth to be real.
- **Build verification**: CI's `yarn_build.yml` also runs `yarn build` and `yarn test --passWithNoTests`
  on every push — a change that breaks the production build is a CI failure even if tests pass.

## Requirements for code changes

Only run tests, linters, and builds when they are **relevant to the files you actually changed** —
if a change only touches documentation (e.g. `.md` files), skip `yarn test`, `yarn lint:js`,
`yarn build`, and Cypress. When you do change TypeScript/JavaScript source, `package.json`, or
configuration, before considering the change complete:
1. **Add or update unit/component tests** (Vitest `*.test.{ts,tsx}` alongside the file you changed,
   or a Cypress component spec under `cypress/component/`) for any new or changed behavior.
2. **Add or update Cypress E2E specs** under `cypress/e2e/` when the change affects a user-facing
   flow that suite already exercises (stub backend calls with `cy.intercept(...)` as existing specs
   do).
3. **Run the linter and build** (`yarn lint:js`, `yarn build`) and fix everything reported. No CI
   workflow runs `lint:js` or `format:check` at all — CI builds, unit-tests and runs Cypress — so
   those checks only happen when someone runs them, and the `prettier/prettier` ESLint rule (which
   runs with `endOfLine: 'auto'`) is the formatting signal to trust. Three gotchas:
   - `yarn lint:js` only covers `./src`; lint specs under `cypress/` by passing their paths to
     `npx eslint` explicitly.
   - Husky's `lint-staged` hook *does* run `eslint --fix` and `prettier --config .prettierrc --write`
     over staged `src/**` and `cypress/**` files and re-stages them, so committed code ends up
     formatted even if you skipped the checks — expect commit-time edits and re-run anything the hook
     reformatted.
   - `yarn format:check` reports **every** tracked file as unformatted because `.prettierrc` pins
     `endOfLine: "crlf"` while the checkout is LF. Treat that as a repo-wide baseline failure rather
     than a signal about your change, and do not "fix" it with `yarn format`: `.gitattributes`
     (`* text=auto`) normalises the index to LF anyway, so the only result is a working tree of
     CRLF files that differs from the rest of the checkout.
4. **Run the full test suite with coverage** (`yarn test`, time-boxed as described under "Testing")
   and confirm coverage has not regressed compared to `main` (CI uploads `coverage/lcov.info` to
   Codecov; locally, compare the terminal coverage table `yarn test` prints before and after your
   change). Also run the Cypress component and E2E suites (`yarn cypress:run:component`,
   `yarn cypress:run:e2e`) for UI-affecting changes.

---

## The `h5web` submodule & related Dependabot constraints

- `src/h5web` is pinned to a specific branch/tag in `src/.gitmodules` — bumping it is a **manual,
  coordinated** action (update the submodule pointer *and* the `@h5web/*` npm package versions in
  `package.json` together, then validate the viewer still works), not something Dependabot should
  do alone.
- `.github/dependabot.yml` reflects this explicitly: it **ignores** `*react*` packages, `@h5web/*`
  packages, and `three` versions `>=0.183.0` (the bundled H5Web zoom implementation depends on
  camera-scaling behavior removed in Three.js r183). Any Dependabot PR attempting one of these
  updates should **not** be approved/merged through the normal playbook below — close it or flag it
  for manual, validated coordination with the submodule/React version instead.

## Managing issues

Do **not** create a new issue on your own (e.g. just to have a number to put in a PR's `Closes #`
line) unless the user explicitly asks you to create one. If no existing issue number is evident for
a PR, ask the user what issue or epic reference to put in the PR description instead.

When the user *does* ask you to create an issue, this repo has no local `.github/ISSUE_TEMPLATE/`;
GitHub serves the org-wide default template from `fiaisis/.github` instead. Always use it rather
than inventing an ad hoc issue format:

```shell
gh issue create --template Issue
```

Check `gh issue list` / `gh issue view <number>` first to avoid duplicates.

## Branch naming

Branches use `snake_case` descriptions of the work being done, without category prefixes like
`feature/` or `fix/` — the same convention used across the rest of the FIA organization. (Recent
`main` history also shows some `kebab-case`/slash-style branch names, e.g.
`fix-nested-specification-rendering`, `fix/reduction-viewer-shortcut`; follow the `snake_case`,
 no-prefix convention for new work regardless.)

## Commit messages

`main`'s history (`git log --oneline main`) is predominantly **squash merges**: one commit per PR,
titled `<PR title> (#<PR number>)`, e.g. `Fix plugin height issue (#813)`. This has two practical
consequences:

- **The PR title is what actually survives into permanent history.** Individual commits on a working
  branch are squashed on merge, so getting the PR title right (see "Pull request process" below)
  matters more than crafting a commit-by-commit history.
- **Individual commit messages still matter for review and for the squash commit body.** By default,
  GitHub's squash merge concatenates every commit subject on the branch into the squashed commit's
  body. Write each commit as a focused, reviewable unit of work with a clear, imperative-mood
  summary line — avoid noise like `wip` or `fix` that would leak into the squashed body. Leave
  auto-generated Dependabot commit messages as-is.

## Pull request process

1. **Local validation** before opening a PR (when source, config, or `package.json` files are
   changed; skip for `.md`-only changes):
   ```shell
   yarn install
   yarn build
   yarn test --passWithNoTests
   yarn lint:js
   yarn cypress:run:component
   yarn cypress:run:e2e   # requires a running `yarn start` dev server
   ```
   This matches the checks CI runs across `yarn_build.yml` and `cypress_tests.yml`. There is no
   formatting/linting bot auto-committing fixes for this repo (unlike the Python services); run
   `yarn format` / `yarn lint:js` yourself before pushing.
2. **PR title**: a clear, concise description in normal grammar/sentence case (e.g. `Fix plugin
   height issue`, `Add more icon to reduction outputs`). Do not use `snake_case` for PR titles.
3. **PR description**: use the org-wide default template from `fiaisis/.github`
   (`.github/pull_request_template.md` — no local override in this repo), which is just
   `Closes # <Issue Number>` followed by a `## Description` section. If no existing issue number is
   evident from the task, ask the user what issue or epic reference to use — do **not** create an
   issue that doesn't exist just to link it.
4. **AI-assistance label**: attach the `AI` label to the PR indicating that it was made with the
   assistance of AI, via `gh pr create --label AI` or `gh pr edit <number> --add-label AI`. Check
   existing labels first with `gh label list`: `AI_code` is an **old, archived label** that still
   appears on historical PRs — do not apply it to new PRs. If the repo does not have an `AI` label
   yet, create one first
   (`gh label create "AI" --description "Created with the assistance of AI"`).

## Handling Dependabot PRs

Dependabot creates daily PRs grouped as `JS-packages` (npm/yarn, **excluding** `*react*`,
`@h5web/*`, and `three>=0.183.0` — see above), `action-packages` (GitHub Actions), and
`docker-packages` per `.github/dependabot.yml`. When asked to handle these:

1. **List and identify**: `gh pr list` to find open Dependabot PRs.
2. **Review changes**: `gh pr diff <number>`, paying close attention to major version bumps in
   `package.json`, `container/*.dockerfile`, or `.github/workflows/`. Immediately flag (rather than
   fast-track) any PR touching React, `@h5web/*`, or Three.js — these are intentionally excluded
   from automatic Dependabot updates for this repo.
3. **Validate**:
   - JS/dependency changes: `gh pr checkout <number>`, `yarn install`, then `yarn build`,
     `yarn test --passWithNoTests`, `yarn lint:js`, and (if UI-affecting) the Cypress suites.
   - Docker/Action changes: verify CI checks pass with `gh pr checks <number>`.
4. **Approve and merge** once validation passes:
   ```shell
   gh pr review <number> --approve
   gh pr merge <number> --merge
   ```
   Use `--admin` if blocked by branch protection (`gh pr merge <number> --merge --admin`).
5. **Clean up**: close redundant/superseded PRs with `gh pr close <number> --delete-branch`.
6. **Final verification**: checkout `main`, pull latest changes, and re-run `yarn build && yarn test`
   to confirm `main` is green.

## Kubernetes commands

Available kubectl contexts vary per machine/operator — always run `kubectl config get-contexts`
first before targeting a cluster. Never rely on the current context; always pass `--context`
explicitly at the **end** of the command:

```shell
kubectl get pods -n fia --context <context-name>
kubectl logs deploy/frontend -n fia --context <context-name>
```

Double- and triple-check the context name before running anything against a production-like cluster.

## General working practices

- Prefer the `read` tool (with `offset`/`limit`) over `sed -n`, `cat`, or similar shell one-liners
  when inspecting file contents, and prefer the `write` and `edit` tools over `bash` (`cat <<EOF`,
  `sed -i`, `echo >`), Python one-liners, or other non-tool-based commands whenever creating or
  modifying files.
- Ask the user a clarifying question whenever a task is ambiguous — especially around: whether a
  change belongs in `container/frontend.dockerfile` (this plugin) vs. `container/scigateway.dockerfile`
  (SciGateway host branding/config — see "Container images" above), whether the `h5web` submodule
  pointer needs bumping alongside `@h5web/*` npm versions, or whether an issue number exists to
  link in a PR — rather than guessing.
- Do not edit files under `../scigateway` itself; this repo's `container/` directory is the
  sanctioned mechanism for customizing the deployed SciGateway host for FIA.
- Keep dependency versions and the `h5web` submodule pointer consistent with the existing pinning
  style in `package.json` / `src/.gitmodules`.

### Plugin assets come from the plugin's origin

In "Mode 2" (running inside SciGateway) the plugin is served by its own static server on port 5001 while
the page belongs to the host on 3000/3001, so anything this bundle lazily fetches by URL must resolve
against the plugin's own origin — port 5001 serves `build/`, which is where those assets are copied. Do
not resolve such a URL from `import.meta.env.BASE_URL`: that is relative to the *document*, which in this
setup is the host, and the host answers an unknown path with its SPA fallback — `200 OK`,
`text/html`, `index.html`. An asset failure that looks like a successful load is far harder to spot than a
404, and this already bit Monaco's AMD loader: the editor sat on "Loading…" indefinitely, with no error
in the console, while every API call on the page returned 200. `src/lib/monaco.ts` resolves against
the bundle's own URL instead (`document.currentScript`, which is populated because SciGateway loads
plugins by injecting a real `<script src>` in `state/actions/loadMicroFrontends.tsx`), falling back to
`BASE_URL` when the bundle cannot identify itself.

So when an editor hangs in this setup, check in this order — all three are doable without a browser:

1. Staging's API access log (`kubectl logs -n fia -l app=fia-api --context staging`): if the page's `GET`s
   are present and 200, the API, auth and CORS are not the problem.
2. `curl -i http://localhost:3001/<asset path>` — `text/html` means the host is serving its fallback for a
   file it does not have.
3. The same path on port 5001, which should be `application/javascript`.

### Image assets

There is intentionally **no build-time image-optimisation pipeline** (and no `sharp` dependency): static
images change rarely, and avoiding build-time transcoding keeps `yarn build`, CI, and
`container/scigateway.dockerfile` fast and decoupled from frontend dependencies. Whenever you add or
replace an image:

- **Prefer SVG for logos, icons, and vector decals** (e.g. `src/images/fia-*-text-logo.svg`,
  `src/images/decal*.svg`).
- **Commit pre-optimised `.avif` + `.webp` pairs for raster images** — do not commit raw, unoptimised
  PNG/JPEG screenshots or photos. Convert them once locally (for example with `avifenc`/`cwebp`,
  `ffmpeg`, or a one-off script — without adding encoder packages to `package.json`) and remove the
  raw source or superseded files:
  - Instrument cards (`src/images/instruments/`): max width `600px` (`4:2:0` chroma).
  - Homepage feature/hero backgrounds (`src/images/`): max width `2000px` desktop / `960px` mobile for
    full-width heroes, `1200px` for half-width photos (`4:2:0` chroma).
  - SciGateway Help screenshots (`container/images/`): max width `1800px` with `4:4:4` chroma (higher
    quality so UI text stays crisp).
- **Plugin images (`src/images/`)**:
  - Reference both files with `new URL('../images/<name>.{avif,webp}?no-inline', import.meta.url).href`
    (see `src/lib/instrumentData.ts`, `src/pages/Homepage.tsx`, and `src/routes.tsx`) so Vite emits
    external assets into `build/images/` and resolves them from the plugin's own origin.
  - Render `<picture><source srcSet={avif} type="image/avif" /><img src={webp} ... /></picture>` for
    `<img>` elements (`src/pages/Instruments.tsx`) and `image-set(...)` behind `@supports` for CSS
    backgrounds (`imageBackground()` in `src/pages/Homepage.tsx`).
- **SciGateway Help images (`container/images/` & `container/default.json`)**:
  - Wrap each Help image in `<picture><source type='image/avif' srcset='/res/images/<name>.avif'><img src='/res/images/<name>.webp' ...></picture>`
    and verify every `/res/images/...` path exists on disk.
  - Delete any image from `container/images/` that is no longer referenced in `container/default.json`
    (or `src/`, e.g. `monkey.webp`) — `container/scigateway.dockerfile` copies the directory verbatim.
- Both `container/frontend.dockerfile` (via `container/frontend-mime.conf`) and
  `container/scigateway.dockerfile` already configure `.avif` and `.webp` MIME types.

## Keeping this document up to date

If a change you make would make any information in this `AGENTS.md` inaccurate or incomplete —
e.g. a new environment variable, a changed build/test command, a changed `container/` layout or
image-build trigger, a new/renamed CI workflow, an updated Dependabot grouping or ignore list, a new
sibling-repo contract, or an `h5web` submodule bump — update the relevant section of this file as
part of the same change. Treat it the same way you would treat `README.md`: documentation that goes
stale is worse than no documentation, so don't leave it to a future agent or PR to notice the drift.
