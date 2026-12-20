import { isolation } from './isolation';
import type { buildPrecache } from '../precache';

declare const PRECACHE: ReturnType<typeof buildPrecache>;
declare const self: ServiceWorkerGlobalScope;

const prefix = 'hubnx-photo-';
const cacheName = prefix + PRECACHE.version;
const paths = new Set(PRECACHE.paths);

async function install() {
  const cache = await caches.open(cacheName);
  // Only Vite's hashed assets (including the WASM runtime) can skip revalidation.
  const requests = PRECACHE.paths.map(path => new Request(new URL(path, self.location.origin), {
    cache: path.startsWith('/assets/') ? 'default' : 'no-cache',
  }));
  await cache.addAll(requests);
  // A deploy between fetching this worker and the page can bring a page from a newer
  // build. Refuse it, so the old build stays; the next visit installs the new one.
  const page = await (await cache.match('/index.html'))?.text() ?? '';
  const assets = page.match(/\/assets\/[^"'\s)]+/g) ?? [];
  if (assets.some(asset => !paths.has(asset))) {
    await caches.delete(cacheName);
    throw new Error('sw.install: the page belongs to another build');
  }
}

async function removeOldCaches() {
  const names = await caches.keys();
  const old = names.filter(name => name.startsWith(prefix) && name !== cacheName);
  await Promise.all(old.map(name => caches.delete(name)));
}

async function serve(path: string, request: Request): Promise<Response> {
  // A cache that can't be read (storage cleared or full) falls back to the network.
  const cached = await caches.open(cacheName).then(cache => cache.match(path)).catch(() => undefined);
  const response = cached ?? await fetch(request);
  const copy = new Response(response.body, response);
  for (const [name, value] of Object.entries(isolation)) copy.headers.set(name, value);
  return copy;
}

self.addEventListener('install', event => event.waitUntil(install()));

// Let the browser wait until all tabs using the previous build have closed.
self.addEventListener('activate', event => event.waitUntil(removeOldCaches()));

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  // A page's address ends in / (/, /about/); its file is that folder's index.html.
  const path = url.pathname.endsWith('/') ? `${url.pathname}index.html` : url.pathname;
  if (paths.has(path)) event.respondWith(serve(path, request));
});
