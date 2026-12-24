import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

import { JSDOM, ResourceLoader, VirtualConsole } from 'jsdom';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const vite = join(dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
const host = 'https://scigateway.invalid';
const pluginPath = '/f-i-a';
const scriptUrl = `${host}${pluginPath}/main.js`;

test(
  'the deployed plugin registers external SVGs and renders external instrument AVIF and WebP sources',
  { timeout: 180_000 },
  async (t) => {
    const outDir = await mkdtemp(join(tmpdir(), 'fia-production-assets-'));
    t.after(() => rm(outDir, { force: true, recursive: true }));

    await promisify(execFile)(process.execPath, [vite, 'build', '--outDir', outDir], {
      cwd: new URL('..', import.meta.url),
      env: { ...process.env, BUNDLE_REACT: 'false', VITEST: '', VITE_PLUGIN_URL: pluginPath },
      timeout: 150_000,
    });

    const bundle = await readFile(join(outDir, 'main.js'));
    const [react, reactDom] = await Promise.all([
      readFile(join(dirname(require.resolve('react/package.json')), 'umd', 'react.production.min.js'), 'utf8'),
      readFile(join(dirname(require.resolve('react-dom/package.json')), 'umd', 'react-dom.production.min.js'), 'utf8'),
    ]);

    class PluginResources extends ResourceLoader {
      fetch(url) {
        return url === scriptUrl ? Promise.resolve(bundle) : null;
      }
    }

    const registrations = [];
    const errors = [];
    const virtualConsole = new VirtualConsole();
    virtualConsole.on('jsdomError', (error) => errors.push(error));

    const { window } = new JSDOM(`<div id="fia"></div><script src="${scriptUrl}"></script>`, {
      url: `${host}/fia/isis-instruments`,
      resources: new PluginResources(),
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      virtualConsole,
      beforeParse(window) {
        window.TextEncoder = TextEncoder;
        window.TextDecoder = TextDecoder;
        window.WebSocket = class extends window.EventTarget {};
        window.scrollTo = () => {};
        window.eval(react);
        window.eval(reactDom);
        window.document.addEventListener('scigateway', ({ detail }) => {
          if (detail?.type === 'scigateway:api:register_route') registrations.push(detail.payload);
        });
      },
    });
    t.after(() => window.close());
    await new Promise((resolve) => window.addEventListener('load', resolve, { once: true }));

    function assetPath(reference) {
      const url = new URL(reference, window.location.href);
      assert.equal(url.origin, host, reference);
      assert.ok(url.pathname.startsWith(`${pluginPath}/images/`), reference);
      return join(outDir, url.pathname.slice(pluginPath.length + 1));
    }

    const route = registrations.find(({ link }) => link === '/fia/isis-instruments');
    assert.ok(route, 'SciGateway received the instrument route registration');
    for (const [reference, filename] of [
      [route.logoLightMode, 'fia-dark-text-logo.svg'],
      [route.logoDarkMode, 'fia-light-text-logo.svg'],
    ]) {
      const path = assetPath(reference);
      assert.equal(path, join(outDir, 'images', filename));
      assert.match(await readFile(path, 'utf8'), /<svg\b/);
    }

    await window.fia.bootstrap({});
    await window.fia.mount({});
    try {
      let pictures = window.document.querySelectorAll('[data-testid="instrument-card"] picture');
      for (let attempts = 0; pictures.length === 0 && attempts < 50; attempts++) {
        await delay(20);
        pictures = window.document.querySelectorAll('[data-testid="instrument-card"] picture');
      }
      assert.deepEqual(errors, []);
      assert.ok(pictures.length > 0, 'The production instrument route rendered picture elements');

      for (const picture of pictures) {
        const avif = picture.querySelector('source:first-child[type="image/avif"]');
        const fallback = picture.querySelector('img:last-child');
        assert.ok(avif);
        assert.ok(fallback);
        assert.equal(fallback.getAttribute('loading'), 'lazy');

        const avifFile = assetPath(avif.getAttribute('srcset'));
        const webpFile = assetPath(fallback.getAttribute('src'));
        assert.match(avifFile, /-instrument[.]avif$/);
        assert.equal(webpFile, avifFile.replace(/[.]avif$/, '.webp'));
        assert.equal((await sharp(avifFile).metadata()).compression, 'av1');
        assert.equal((await sharp(webpFile).metadata()).format, 'webp');
      }
    } finally {
      await window.fia.unmount({});
    }
  }
);
