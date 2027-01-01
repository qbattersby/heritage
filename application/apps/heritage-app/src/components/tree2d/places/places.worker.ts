/* Heirloom Family, 2026-12-28. AGPL-3.0-only. */
import { resolvePlaces, type Gazetteer, type Basemap, type Geography } from './geography';
import baseURL from './basemap.bin?url';

async function decode<T>(response: Response): Promise<T> {
  if (!response.ok || !response.body) throw Error('Map data unavailable');
  const json = response.body.pipeThrough(new DecompressionStream('deflate'));
  return new Response(json).json();
}

// Only Places needs map geometry. No label ever becomes part of a request.
async function basemap() {
  const url = new URL(baseURL, self.location.href);
  if (url.origin !== self.location.origin) throw Error('Invalid map asset');
  return decode<Basemap>(await fetch(url, { mode: 'same-origin', redirect: 'error' }));
}

type Request = { places: string[]; draw: boolean; bytes?: ArrayBuffer };
self.onmessage = async ({ data: { places, draw, bytes } }: MessageEvent<Request>) => {
  try {
    const [base, resolutions] = await Promise.all([
      draw ? basemap() : undefined,
      places.length ? decode<Gazetteer>(new Response(bytes))
        .then(names => resolvePlaces(places, names)).catch(() => null) : [],
    ]);
    if (!resolutions) return self.postMessage('invalid-names');
    const result: Partial<Geography> = { basemap: base, resolutions };
    self.postMessage(result);
  } catch {
    self.postMessage(null);
  }
};
