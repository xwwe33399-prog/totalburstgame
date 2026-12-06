const CACHE_NAME = 'totalburst-assets-v1';

async function openAssetCache() {
  try { return 'caches' in globalThis ? await caches.open(CACHE_NAME) : null; }
  catch { return null; }
}

export async function fetchAssetArrayBuffer(url, onProgress = () => {}) {
  const assetUrl = typeof url === 'string' ? url : url.href;
  const cache = await openAssetCache();
  let response = null;
  try { response = await cache?.match(assetUrl) || null; } catch {}

  if (response) {
    const data = await response.arrayBuffer();
    const total = Number(response.headers.get('content-length')) || data.byteLength;
    onProgress({ loaded: data.byteLength, total, complete: true, cached: true });
    return data;
  }

  response = await fetch(assetUrl);
  if (!response.ok) throw new Error(`Asset request failed (${response.status}): ${assetUrl}`);
  const cacheWrite = cache && response.type !== 'opaque'
    ? cache.put(assetUrl, response.clone()).catch(() => {})
    : Promise.resolve();
  const declaredTotal = Number(response.headers.get('content-length')) || 0;
  if (!response.body?.getReader) {
    const data = await response.arrayBuffer();
    await cacheWrite;
    onProgress({ loaded: data.byteLength, total: declaredTotal || data.byteLength, complete: true, cached: false });
    return data;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let loaded = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress({ loaded, total: declaredTotal, complete: false, cached: false });
  }
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  await cacheWrite;
  onProgress({ loaded, total: declaredTotal || loaded, complete: true, cached: false });
  return bytes.buffer;
}

