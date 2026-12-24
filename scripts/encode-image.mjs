import sharp from 'sharp';

const profiles = {
  instrument: { width: 600, avifQuality: 52, webpQuality: 70, chromaSubsampling: '4:2:0' },
  hero: { width: 2000, avifQuality: 58, webpQuality: 75, chromaSubsampling: '4:2:0' },
  heroMobile: { width: 960, avifQuality: 58, webpQuality: 75, chromaSubsampling: '4:2:0' },
  facility: { width: 1200, avifQuality: 58, webpQuality: 75, chromaSubsampling: '4:2:0' },
  decoration: { avifQuality: 65, webpQuality: 82 },
  help: { width: 1800, avifQuality: 77, webpQuality: 90, chromaSubsampling: '4:4:4' },
};

export async function encodeImage(input, profile) {
  if (!Object.hasOwn(profiles, profile)) {
    throw new Error(`Unknown image profile: ${profile}`);
  }
  const { width, avifQuality, webpQuality, chromaSubsampling } = profiles[profile];
  const image = sharp(input).autoOrient();
  if (width) {
    image.resize({ width, withoutEnlargement: true });
  }
  const avif = await image.clone().avif({ quality: avifQuality, effort: 7, chromaSubsampling }).toBuffer();
  const webp = await image.webp({ quality: webpQuality, effort: 5 }).toBuffer();
  return { avif, webp };
}
