import { setImmediate } from 'node:timers/promises';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildPrecache } from '../precache';

const runtimeFile = 'assets/runtime-c3.wasm';
const files = {
  'index.html': 'page',
  'assets/editor-a1.js': 'app',
  'assets/worker-b2.js': 'worker',
  [runtimeFile]: new Uint8Array([1]),
  'manifest.webmanifest': '{}',
  'icon-192.png': new Uint8Array([2]),
  'sw.js': 'service worker',
  'models/upscale/model.onnx': 'weights',
  'models/upscale/model.data': 'data',
};
const precache = buildPrecache(files);

it('precaches the app, leaving model downloads and worker updates to their owners', () => {
  expect(precache.paths).toEqual([
    '/assets/editor-a1.js', '/assets/worker-b2.js',
    '/icon-192.png', '/index.html', '/manifest.webmanifest',
  ]);
});

it('versions the cache by build contents, including changes at stable URLs', () => {
  const reversed = Object.fromEntries(Object.entries(files).reverse());
  expect(buildPrecache(reversed)).toEqual(precache);
  expect(buildPrecache({ ...files, 'index.html': 'new' }).version).not.toBe(precache.version);
  expect(buildPrecache({ ...files, 'sw.js': 'new' }).version).not.toBe(precache.version);
});

const origin = 'https://photo.test';
const runtimePath = '/' + runtimeFile;
const current = 'hubnx-photo-' + precache.version;
const worker = new EventTarget();
const cache = { addAll: vi.fn(), match: vi.fn(), put: vi.fn() };
const storage = { open: vi.fn(async () => cache), keys: vi.fn(), match: vi.fn(), delete: vi.fn() };
const clients = { claim: vi.fn() };
const skipWaiting = vi.fn();

function wasm(status = 200) {
  return new Response('runtime', { status, headers: { 'Content-Type': 'application/wasm' } });
}

beforeEach(async () => {
  storage.keys.mockResolvedValue([current]);
  vi.stubGlobal('PRECACHE', precache);
  vi.stubGlobal('caches', storage);
  vi.stubGlobal('self', Object.assign(worker, { location: { origin }, clients, skipWaiting }));
  vi.stubGlobal('fetch', vi.fn());
  await import('./sw');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

async function lifecycle(type: string) {
  const waitUntil = vi.fn();
  worker.dispatchEvent(Object.assign(new Event(type), { waitUntil }));
  await waitUntil.mock.calls[0]![0];
}

it('keeps the old build during install and deletes only obsolete app caches on activation', async () => {
  cache.match.mockResolvedValueOnce(new Response(`<link href="${runtimePath}">`));
  await lifecycle('install');
  expect(storage.open).toHaveBeenCalledWith(current);
  const requests: Request[] = cache.addAll.mock.calls[0]![0];
  expect(requests.map(request => request.url)).toEqual(precache.paths.map(path => origin + path));
  expect(requests.some(request => request.url.endsWith('.wasm'))).toBe(false);
  expect(requests.find(request => request.url.endsWith('/index.html'))?.cache).toBe('no-cache');
  expect(skipWaiting).not.toHaveBeenCalled();
  expect(storage.delete).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();

  storage.keys.mockResolvedValueOnce(['hubnx-photo-old', current, 'picture-models-v1']);
  await lifecycle('activate');
  expect(storage.delete).toHaveBeenCalledExactlyOnceWith('hubnx-photo-old');
  expect(cache.put).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('claims the first page without downloading WASM until a job requests it', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(wasm());
  await lifecycle('install');
  await lifecycle('activate');
  expect(clients.claim).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
  expect(cache.put).not.toHaveBeenCalled();
  const first = (await request(origin + runtimePath))!;
  expect(await first.text()).toBe('runtime');
  expect(fetch).toHaveBeenCalledOnce();
  expect(cache.put).toHaveBeenCalledExactlyOnceWith(runtimePath, expect.any(Response));
});

it('recovers a runtime downloaded before activation from the HTTP cache even when offline', async () => {
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    if (request.url === origin + runtimePath && request.cache === 'only-if-cached') return wasm();
    throw new TypeError('offline');
  });
  await lifecycle('activate');
  expect(fetch).not.toHaveBeenCalled();
  const first = (await request(origin + runtimePath))!;
  expect(await first.text()).toBe('runtime');
  expect(cache.put).toHaveBeenCalledExactlyOnceWith(runtimePath, expect.any(Response));
  vi.mocked(fetch).mockClear();
  cache.match.mockResolvedValueOnce(cache.put.mock.calls[0]![1]);
  const offline = (await request(origin + runtimePath))!;
  expect(await offline.text()).toBe('runtime');
  expect(fetch).not.toHaveBeenCalled();
});

it('copies the unchanged runtime before deleting the previous build so it still works offline', async () => {
  storage.keys.mockResolvedValueOnce(['picture-models-v1', 'hubnx-photo-old', current]);
  storage.match.mockResolvedValueOnce(wasm());
  cache.put.mockImplementationOnce(async () => {
    await setImmediate();
    expect(storage.delete).not.toHaveBeenCalled();
  });
  await lifecycle('activate');
  expect(storage.match).toHaveBeenCalledExactlyOnceWith(runtimePath, { cacheName: 'hubnx-photo-old' });
  expect(storage.open).toHaveBeenCalledWith(current);
  expect(cache.put).toHaveBeenCalledExactlyOnceWith(runtimePath, expect.any(Response));
  expect(storage.delete).toHaveBeenCalledExactlyOnceWith('hubnx-photo-old');
  cache.match.mockResolvedValueOnce(cache.put.mock.calls[0]![1]);
  const response = (await request(origin + runtimePath))!;
  expect(await response.text()).toBe('runtime');
  expect(fetch).not.toHaveBeenCalled();
});

it('keeps serving the old runtime offline when quota prevents copying it, then retries next activation', async () => {
  storage.keys.mockResolvedValue(['hubnx-photo-old', current]);
  storage.match.mockImplementation(async () => wasm());
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const error = new DOMException('Full', 'QuotaExceededError');
  cache.put.mockRejectedValueOnce(error);
  await lifecycle('activate');
  expect(warn).toHaveBeenCalledWith('sw.runtime-cache-failed', { path: runtimePath, error });
  expect(storage.delete).not.toHaveBeenCalled();
  const offline = (await request(origin + runtimePath))!;
  expect(await offline.text()).toBe('runtime');
  expect(fetch).not.toHaveBeenCalled();
  await lifecycle('activate');
  expect(cache.put).toHaveBeenCalledTimes(2);
  expect(storage.delete).toHaveBeenCalledExactlyOnceWith('hubnx-photo-old');
});

function request(url: string) {
  const respondWith = vi.fn();
  worker.dispatchEvent(Object.assign(new Event('fetch'), { request: new Request(url), respondWith }));
  return respondWith.mock.calls[0]?.[0] as Promise<Response> | undefined;
}

it.each(['/', '/?tool=upscale'])('serves %s cache-first and copies headers and status while enforcing isolation', async (path) => {
  const cached = new Response('page', {
    status: 203, statusText: 'Cached',
    headers: { 'Content-Type': 'text/html', 'Cross-Origin-Embedder-Policy': 'unsafe-none' },
  });
  cache.match.mockResolvedValueOnce(cached);
  const response = (await request(origin + path))!;
  expect(cache.match).toHaveBeenCalledWith('/index.html');
  expect(fetch).not.toHaveBeenCalled();
  expect(await response.text()).toBe('page');
  expect(response.status).toBe(203);
  expect(response.statusText).toBe('Cached');
  expect(response.headers.get('Content-Type')).toBe('text/html');
  expect(response.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
  expect(response.headers.get('Cross-Origin-Embedder-Policy')).toBe('require-corp');
  expect(cached.headers.get('Cross-Origin-Embedder-Policy')).toBe('unsafe-none');
});

it('fetches the runtime once and serves its cached copy offline, keeping both isolated', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(wasm());
  const response = (await request(origin + runtimePath))!;
  expect(await response.text()).toBe('runtime');
  expect(response.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
  expect(response.headers.get('Cross-Origin-Embedder-Policy')).toBe('require-corp');

  expect(cache.put).toHaveBeenCalledExactlyOnceWith(runtimePath, expect.any(Response));
  cache.match.mockResolvedValueOnce(cache.put.mock.calls[0]![1]);
  const second = (await request(origin + runtimePath))!;
  expect(await second.text()).toBe('runtime');
  expect(second.headers.get('Cross-Origin-Embedder-Policy')).toBe('require-corp');
  expect(cache.match).toHaveBeenLastCalledWith(runtimePath);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('never migrates or stores a 200 HTML fallback and lets the next request retry', async () => {
  const html = new Response('page', { headers: { 'Content-Type': 'text/html' } });
  storage.keys.mockResolvedValueOnce(['hubnx-photo-old', current]);
  storage.match.mockResolvedValueOnce(html.clone());
  vi.mocked(fetch).mockImplementation(async () => html.clone());
  await lifecycle('activate');
  const fallback = (await request(origin + runtimePath))!;
  expect(await fallback.text()).toBe('page');
  expect(cache.put).not.toHaveBeenCalled();
  cache.match.mockResolvedValueOnce(html);
  vi.mocked(fetch).mockResolvedValueOnce(wasm());
  const retry = (await request(origin + runtimePath))!;
  expect(await retry.text()).toBe('runtime');
  expect(cache.put).toHaveBeenCalledOnce();
});

it('caches WASM with a parameterized media type and recognizes it offline', async () => {
  const runtime = wasm();
  runtime.headers.set('Content-Type', 'Application/Wasm ; charset=binary');
  vi.mocked(fetch).mockResolvedValueOnce(runtime);
  await request(origin + runtimePath);
  expect(cache.put).toHaveBeenCalledExactlyOnceWith(runtimePath, expect.any(Response));
  cache.match.mockResolvedValueOnce(cache.put.mock.calls[0]![1]);
  const offline = (await request(origin + runtimePath))!;
  expect(await offline.text()).toBe('runtime');
  expect(fetch).toHaveBeenCalledOnce();
});

it.each([404, 206])('passes through a %i runtime response without caching it', async status => {
  vi.mocked(fetch).mockResolvedValueOnce(wasm(status));
  expect((await request(origin + runtimePath))!.status).toBe(status);
  expect(cache.put).not.toHaveBeenCalled();
});

it('waits for the runtime write and still serves the download if it fails', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const error = new Error('cache full');
  cache.put.mockImplementationOnce(async () => {
    await setImmediate();
    throw error;
  });
  vi.mocked(fetch).mockResolvedValueOnce(wasm());
  const response = (await request(origin + runtimePath))!;
  expect(warn).toHaveBeenCalledWith('sw.cache-write-failed', { path: runtimePath, error });
  expect(await response.text()).toBe('runtime');
});

it('passes through local model downloads and other origins', () => {
  expect(request(origin + '/models/upscale/model.onnx')).toBeUndefined();
  expect(request('https://other.test/index.html')).toBeUndefined();
});

it('refuses an install whose page comes from another build, keeping the old one', async () => {
  cache.match.mockResolvedValueOnce(new Response('<script src="/assets/editor-z9.js"></script>'));
  await expect(lifecycle('install')).rejects.toThrow('another build');
  expect(storage.delete).toHaveBeenCalledExactlyOnceWith(current);
});

it('falls back to the network when the cache cannot be read', async () => {
  cache.match.mockRejectedValueOnce(new Error('storage cleared'));
  vi.mocked(fetch).mockResolvedValueOnce(new Response('page'));
  const response = (await request(origin + '/'))!;
  expect(await response.text()).toBe('page');
});
