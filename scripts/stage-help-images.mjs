import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

import { encodeImage } from './encode-image.mjs';

const [source, target] = process.argv.slice(2);
const resourcePath = '/res/images/';
const imageTag = /<img\b[^>]*?\bsrc=(['"])\/res\/images\/([\w-][\w.-]*)\1[^>]*>/gi;
const strings = JSON.parse(await readFile(join(source, 'default.json'), 'utf8'));
const help = strings['help-page'];
const images = new Map();
await mkdir(join(target, 'images'), { recursive: true });

// This image is used by the plugin's data-viewer fallback, not by the help page.
await copyFile(join(source, 'images', 'monkey.webp'), join(target, 'images', 'monkey.webp'));

for (const filename of new Set(Array.from(help.contents.matchAll(imageTag), (match) => match[2]))) {
  const input = join(source, 'images', filename);
  const extension = extname(filename);
  if (!/^\.(png|jpe?g)$/i.test(extension)) {
    await copyFile(input, join(target, 'images', filename));
    continue;
  }
  const { avif, webp } = await encodeImage(input, 'help');
  await writeFile(join(target, 'images', `${filename}.avif`), avif);
  await writeFile(join(target, 'images', `${filename}.webp`), webp);
  images.set(filename, { avif: `${filename}.avif`, webp: `${filename}.webp` });
}

help.contents = help.contents.replaceAll(imageTag, (tag, quote, filename) => {
  const variants = images.get(filename);
  if (!variants) {
    return tag;
  }
  const fallback = tag.replace(resourcePath + filename, resourcePath + variants.webp);
  return `<picture><source type="image/avif" srcset="${resourcePath}${variants.avif}">${fallback}</picture>`;
});
await writeFile(join(target, 'default.json'), JSON.stringify(strings));
