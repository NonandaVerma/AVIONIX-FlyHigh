/**
 * XYZ tile overlay with transparent per-tile fallback for regional providers.
 *
 * Regional government orthophotos (e.g. Austria's `basemap.at`) omit `z0` or
 * tiles outside national borders (`HTTP 404 text/html`). Without fallback, a
 * 404 HTML response fails `createImageBitmap` and stalls root/horizon terrain
 * meshes. This overlay routes failed or non-image responses to `fallbackUrl`
 * (`EOX_S2_2016`) automatically.
 */
import { XYZTilesOverlay } from '3d-tiles-renderer/plugins';
import { resolveFallbackTileUrl } from './imageryProvider.js';

export class FallbackXYZTilesOverlay extends XYZTilesOverlay {
  constructor(options = {}) {
    const { fallbackProvider = null, ...rest } = options;
    super(rest);
    this.fallbackProvider = fallbackProvider;
  }

  fetch(url, options = {}) {
    const resolvedUrl = this.preprocessURL ? this.preprocessURL(url) : url;
    const item = { priority: -performance.now() };
    return this.downloadQueue.add(
      resolvedUrl,
      item,
      async () => {
        const res = await fetch(resolvedUrl, options);
        const ct = res.headers?.get?.('content-type') || '';
        if (res.ok && (!ct || ct.startsWith('image/'))) return res;

        const fbUrl = this.fallbackProvider
          ? resolveFallbackTileUrl(this.fallbackProvider, resolvedUrl)
          : null;
        if (fbUrl) return fetch(fbUrl, options);
        return res;
      },
      options.signal,
    );
  }
}

export function createImageryOverlay(provider) {
  if (!provider?.url || !(provider.maxZoom > 0)) return null;
  const levels = provider.maxZoom + 1;
  if (provider.fallbackUrl) {
    return new FallbackXYZTilesOverlay({
      url: provider.url,
      levels,
      fallbackProvider: provider,
    });
  }
  return new XYZTilesOverlay({ url: provider.url, levels });
}
