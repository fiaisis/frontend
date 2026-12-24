import { basename, extname } from 'node:path';

import { encodeImage } from './encode-image.mjs';

const imageRequest = /\?fia-image=(\w+)$/;
const assetId = '\0fia-image:';

/** Optimise imported raster assets for distribution. Dev and Vitest read the sources directly. */
export function imageAssetsPlugin() {
  let config;
  const emitted = new Set();
  return {
    name: 'fia:image-assets',
    enforce: 'pre',
    configResolved(resolved) {
      config = resolved;
    },
    buildStart() {
      emitted.clear();
    },
    async resolveId(source, importer) {
      const request = imageRequest.exec(source);
      if (!request) {
        return null;
      }
      const resolved = await this.resolve(source.slice(0, request.index), importer, { skipSelf: true });
      if (!resolved) {
        this.error(`Cannot resolve image ${source} from ${importer}`);
      }
      return `${assetId}${resolved.id}${request[0]}`;
    },
    async load(id) {
      if (!id.startsWith(assetId)) {
        return null;
      }
      const request = imageRequest.exec(id);
      const path = id.slice(assetId.length, request.index);
      if (config.command === 'serve') {
        return `import fallback from ${JSON.stringify(path + '?no-inline')}; export default { url: fallback };`;
      }
      this.addWatchFile(path);
      const profile = request[1];
      const stem = basename(path, extname(path));
      const { avif, webp } = await encodeImage(path, profile);

      const emit = (format, source) => {
        const name = `${stem}-${profile}.${format}`;
        const reference = this.emitFile({ type: 'asset', name, source });
        emitted.add(reference);
        return `import.meta.ROLLUP_FILE_URL_${reference}`;
      };
      return `export default { avif: ${emit('avif', avif)}, url: ${emit('webp', webp)} };`;
    },
    resolveFileUrl({ referenceId, fileName }) {
      // Rollup's default IIFE URL follows the script origin when no plugin base was specified.
      if (emitted.has(referenceId) && config.base !== './') {
        return JSON.stringify(config.base + fileName);
      }
      return null;
    },
  };
}
