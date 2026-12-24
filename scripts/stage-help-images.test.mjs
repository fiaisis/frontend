import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { JSDOM } from 'jsdom';
import sharp from 'sharp';

import { stageHelpImages } from './stage-help-images.mjs';

async function fixture(t, contents) {
  const root = await mkdtemp(join(tmpdir(), 'fia-help-test-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const source = join(root, 'source');
  const target = join(root, 'target');
  const images = join(source, 'images');
  await mkdir(join(images, 'guides'), { recursive: true });
  const sample = sharp({ create: { width: 16, height: 8, channels: 4, background: '#2e2d62' } });
  await sample.clone().webp().toFile(join(images, 'monkey.webp'));
  await sample
    .clone()
    .png()
    .toFile(join(images, 'guides', 'run details.png'));
  await sample
    .clone()
    .png()
    .toFile(join(images, 'guides', 'existing.png'));
  await writeFile(
    join(source, 'default.json'),
    JSON.stringify({ 'help-page': { contents }, other: { title: 'Other' } })
  );
  return { source, target };
}

test('stages Help variants from HTML and preserves their nested URLs and image attributes', async (t) => {
  const { source, target } = await fixture(
    t,
    '<p><img alt="Run details" src = "/res/images/guides/run%20details.png?v=2#preview" width="16"></p>'
  );
  await stageHelpImages(source, target);

  const strings = JSON.parse(await readFile(join(target, 'default.json'), 'utf8'));
  assert.deepEqual(strings.other, { title: 'Other' });

  const help = JSDOM.fragment(strings['help-page'].contents);
  const avif = help.querySelector('p > picture > source:first-child[type="image/avif"]');
  const fallback = help.querySelector('p > picture > img:last-child');
  assert.equal(avif.getAttribute('srcset'), '/res/images/guides/run%20details.png.avif?v=2#preview');
  assert.equal(fallback.getAttribute('src'), '/res/images/guides/run%20details.png.webp?v=2#preview');
  assert.equal(fallback.alt, 'Run details');
  assert.equal(fallback.width, 16);

  const folder = join(target, 'images', 'guides');
  assert.equal((await sharp(join(folder, 'run details.png.avif')).metadata()).compression, 'av1');
  assert.equal((await sharp(join(folder, 'run details.png.webp')).metadata()).format, 'webp');
  assert.deepEqual(
    await readFile(join(target, 'images', 'monkey.webp')),
    await readFile(join(source, 'images', 'monkey.webp'))
  );
});

test('stages the files used by an existing picture and preserves its source candidates', async (t) => {
  const srcset = '/res/images/guides/existing.png?v=1,2 1x, /res/images/guides/run%20details.png 2x';
  const { source, target } = await fixture(
    t,
    `<picture><source srcset="${srcset}"><img src="/res/images/guides/existing.png"></picture>` +
      '<img src="https://example.invalid/res/images/external.png">'
  );
  await stageHelpImages(source, target);

  const strings = JSON.parse(await readFile(join(target, 'default.json'), 'utf8'));
  const help = JSDOM.fragment(strings['help-page'].contents);
  assert.equal(help.querySelectorAll('picture').length, 1);
  assert.equal(help.querySelector('source').getAttribute('srcset'), srcset);

  for (const filename of ['existing.png', 'run details.png']) {
    assert.deepEqual(
      await readFile(join(target, 'images', 'guides', filename)),
      await readFile(join(source, 'images', 'guides', filename))
    );
  }
});

test('fails staging when a local image candidate is missing', async (t) => {
  const { source, target } = await fixture(
    t,
    '<picture><source srcset="/res/images/missing.avif"><img src="/res/images/guides/existing.png"></picture>'
  );
  await assert.rejects(stageHelpImages(source, target), {
    code: 'ENOENT',
    path: join(source, 'images', 'missing.avif'),
  });
  await assert.rejects(readFile(join(target, 'default.json')), { code: 'ENOENT' });
});
