import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildPrecache } from '../precache';

const files = {
  'index.html': 'page',
  'assets/editor-a1.js': 'app',
  'assets/worker-b2.js': 'worker',
  'assets/runtime-c3.wasm': new Uint8Array([1]),
  'manifest.webmanifest': '{}',
  'icon-192.png': new Uint8Array([2]),
  'sw.js': 'service worker',
  'models/upscale/model.onnx': 'weights',
  'models/upscale/model.data': 'data',
};
const precache = buildPrecache(files);

it('precaches the app including the runtime, leaving model downloads and worker updates to their owners', () => {
  expect(precache.paths).toEqual([
    '/assets/editor-a1.js', '/assets/runtime-c3.wasm', '/assets/worker-b2.js',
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
const worker = new EventTarget();
const cache = { addAll: vi.fn(), match: vi.fn() };
const storage = { open: vi.fn(async () => cache), keys: vi.fn(), delete: vi.fn() };
const skipWaiting = vi.fn();

beforeEach(async () => {
  vi.stubGlobal('PRECACHE', precache);
  vi.stubGlobal('caches', storage);
  vi.stubGlobal('self', Object.assign(worker, { location: { origin }, skipWaiting }));
  vi.stubGlobal('fetch', vi.fn());
  await import('./sw');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function lifecycle(type: string) {
  const waitUntil = vi.fn();
  worker.dispatchEvent(Object.assign(new Event(type), { waitUntil }));
  await waitUntil.mock.calls[0]![0];
}

it('keeps the old build during install and deletes only obsolete app caches on activation', async () => {
  await lifecycle('install');
  const current = 'hubnx-photo-' + precache.version;
  expect(storage.open).toHaveBeenCalledWith(current);
  const requests: Request[] = cache.addAll.mock.calls[0]![0];
  expect(requests.map(request => request.url)).toEqual(precache.paths.map(path => origin + path));
  expect(requests.find(request => request.url.endsWith('/index.html'))?.cache).toBe('no-cache');
  expect(skipWaiting).not.toHaveBeenCalled();
  expect(storage.delete).not.toHaveBeenCalled();

  storage.keys.mockResolvedValue(['hubnx-photo-old', current, 'picture-models-v1']);
  await lifecycle('activate');
  expect(storage.delete).toHaveBeenCalledExactlyOnceWith('hubnx-photo-old');
});

function request(url: string) {
  const respondWith = vi.fn();
  worker.dispatchEvent(Object.assign(new Event('fetch'), { request: new Request(url), respondWith }));
  return respondWith.mock.calls[0]?.[0] as Promise<Response> | undefined;
}

it('serves the home page cache-first and copies headers and status while enforcing isolation', async () => {
  const cached = new Response('page', {
    status: 203, statusText: 'Cached',
    headers: { 'Content-Type': 'text/html', 'Cross-Origin-Embedder-Policy': 'unsafe-none' },
  });
  cache.match.mockResolvedValueOnce(cached);
  const response = (await request(origin + '/'))!;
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

it('keeps isolation on a network fallback when an app file is missing from the cache', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response('runtime'));
  const response = (await request(origin + '/assets/runtime-c3.wasm'))!;
  expect(await response.text()).toBe('runtime');
  expect(response.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
  expect(response.headers.get('Cross-Origin-Embedder-Policy')).toBe('require-corp');
});

it('passes through local model downloads and other origins', () => {
  expect(request(origin + '/models/upscale/model.onnx')).toBeUndefined();
  expect(request('https://other.test/index.html')).toBeUndefined();
});

it('refuses an install whose page comes from another build, keeping the old one', async () => {
  cache.match.mockResolvedValueOnce(new Response('<script src="/assets/editor-z9.js"></script>'));
  await expect(lifecycle('install')).rejects.toThrow('another build');
  expect(storage.delete).toHaveBeenCalledExactlyOnceWith('hubnx-photo-' + precache.version);
});

it('falls back to the network when the cache cannot be read', async () => {
  cache.match.mockRejectedValueOnce(new Error('storage cleared'));
  vi.mocked(fetch).mockResolvedValueOnce(new Response('page'));
  const response = (await request(origin + '/'))!;
  expect(await response.text()).toBe('page');
});
