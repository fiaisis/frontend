import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { JSDOM } from 'jsdom';

import { encodeImage } from './encode-image.mjs';

const helpOrigin = 'https://help.invalid';
const resourcePath = '/res/images/';

function localImage(reference) {
  const url = new URL(reference, helpOrigin);
  if (url.origin !== helpOrigin || !url.pathname.startsWith(resourcePath)) {
    return undefined;
  }

  const segments = url.pathname.slice(resourcePath.length).split('/').map(decodeURIComponent);
  if (segments.some((segment) => !segment || segment === '..' || /[\\/\\\\\0]/.test(segment))) {
    throw new Error(`Invalid Help image path: ${reference}`);
  }
  return { filename: segments.join('/'), url };
}

function srcsetUrls(srcset) {
  const urls = [];
  let remaining = srcset;
  while (remaining) {
    const token = /^[,\s]*([^,\s]\S*)/.exec(remaining);
    if (!token) break;

    const url = token[1];
    urls.push(url.replace(/,+$/, ''));
    remaining = remaining.slice(token[0].length);

    // A trailing comma ends a candidate without a descriptor. Commas inside URLs are preserved.
    if (!url.endsWith(',')) {
      const separator = remaining.indexOf(',');
      remaining = separator === -1 ? '' : remaining.slice(separator + 1);
    }
  }
  return urls;
}

export async function stageHelpImages(source, target) {
  const strings = JSON.parse(await readFile(join(source, 'default.json'), 'utf8'));
  const help = strings['help-page'];
  const fragment = JSDOM.fragment(help.contents);
  const targetImages = join(target, 'images');
  const staged = new Set();
  const sourceImage = (filename) => join(source, 'images', filename);

  async function stage(filename, write) {
    if (staged.has(filename)) return;
    const output = join(targetImages, filename);
    await mkdir(dirname(output), { recursive: true });
    await write(output);
    staged.add(filename);
  }

  // The FIA plugin references this image directly from its data-viewer fallback.
  await stage('monkey.webp', (output) => copyFile(sourceImage('monkey.webp'), output));

  const converted = new Set();
  for (const img of fragment.querySelectorAll('img[src]')) {
    const image = localImage(img.getAttribute('src'));
    if (
      !image ||
      !/^[.](png|jpe?g)$/i.test(extname(image.filename)) ||
      img.closest('picture') ||
      img.hasAttribute('srcset')
    ) {
      continue;
    }

    const { filename, url } = image;
    if (!converted.has(filename)) {
      const { avif, webp } = await encodeImage(await readFile(sourceImage(filename)), 'help');
      await stage(`${filename}.avif`, (output) => writeFile(output, avif));
      await stage(`${filename}.webp`, (output) => writeFile(output, webp));
      converted.add(filename);
    }

    const picture = img.ownerDocument.createElement('picture');
    const avif = img.ownerDocument.createElement('source');
    avif.setAttribute('type', 'image/avif');
    avif.setAttribute('srcset', `${url.pathname}.avif${url.search}${url.hash}`);
    img.setAttribute('src', `${url.pathname}.webp${url.search}${url.hash}`);
    img.replaceWith(picture);
    picture.append(avif, img);
  }

  // Stage any local references left in the final markup, including author-provided picture sources.
  // A missing file rejects the build before the rewritten configuration is published.
  for (const element of fragment.querySelectorAll('img[src], img[srcset], picture > source[srcset]')) {
    const references = srcsetUrls(element.getAttribute('srcset') ?? '');
    if (element.hasAttribute('src')) references.push(element.getAttribute('src'));
    for (const reference of references) {
      const image = localImage(reference);
      if (image) await stage(image.filename, (output) => copyFile(sourceImage(image.filename), output));
    }
  }

  const template = fragment.ownerDocument.createElement('template');
  template.content.append(fragment);
  help.contents = template.innerHTML;
  await writeFile(join(target, 'default.json'), JSON.stringify(strings));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [source, target] = process.argv.slice(2);
  await stageHelpImages(source, target);
}
