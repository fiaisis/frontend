import assert from 'node:assert/strict';
import { test } from 'node:test';

import sharp from 'sharp';

import { encodeImage } from './encode-image.mjs';

function transparentFixture(width, height) {
  return sharp({
    create: { width, height, channels: 4, background: { r: 20, g: 45, b: 200, alpha: 0.5 } },
  })
    .png()
    .toBuffer();
}

test('encodes both formats, caps instrument width and preserves aspect ratio and alpha', async () => {
  const source = await transparentFixture(1200, 600);
  const { avif, webp } = await encodeImage(source, 'instrument');
  for (const [buffer, expectedFormat] of [
    [avif, 'heif'],
    [webp, 'webp'],
  ]) {
    const { width, height, format, hasAlpha } = await sharp(buffer).metadata();
    assert.deepEqual(
      { width, height, format, hasAlpha },
      { width: 600, height: 300, format: expectedFormat, hasAlpha: true }
    );
  }
  assert.equal((await sharp(avif).metadata()).compression, 'av1');
});

test('does not enlarge a source image', async () => {
  const source = await transparentFixture(24, 12);
  const { avif } = await encodeImage(source, 'help');
  assert.equal((await sharp(avif).metadata()).width, 24);
});

test('rejects unknown processing profiles', async () => {
  await assert.rejects(encodeImage(Buffer.alloc(0), 'unknown'), /Unknown image profile/);
});
