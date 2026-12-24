import { isolation } from './isolation';
import type { buildPrecache } from '../precache';

declare const PRECACHE: ReturnType<typeof buildPrecache>;
/** What it uses of a service worker's own scope. TypeScript's library for workers can't stand beside the page's. */
interface LifeEvent { waitUntil(work: Promise<unknown>): void }
interface AskEvent { request: Request; respondWith(answer: Promise<Response>): void }
declare const self: {
  location: Location;
  clients: { claim(): Promise<void> };
  addEventListener(kind: 'install' | 'activate', heard: (event: LifeEvent) => void): void;
  addEventListener(kind: 'fetch', heard: (event: AskEvent) => void): void;
};

const prefix = 'hubnx-photo-';
const cacheName = prefix + PRECACHE.version;
const paths = new Set([...PRECACHE.paths, ...PRECACHE.lazy]);

async function install() {
  const cache = await caches.open(cacheName);
  // Only Vite's hashed assets can skip revalidation.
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

function isRuntime(response: Response | undefined): response is Response {
  const mediaType = response?.headers.get('content-type')?.split(';', 1)[0];
  return response?.status === 200 && mediaType?.trim().toLowerCase() === 'application/wasm';
}

async function oldCaches() {
  const names = await caches.keys();
  return names.filter(name => name.startsWith(prefix) && name !== cacheName);
}

// Vite hashes the runtime URL, so an exact match survives unrelated app changes.
async function previousRuntime(path: string, names: string[]) {
  for (const name of names) {
    const runtime = await caches.match(path, { cacheName: name });
    if (isRuntime(runtime)) return { name, runtime };
  }
}

async function activate() {
  await self.clients.claim();
  const old = await oldCaches();
  if (!old.length) return;
  const obsolete = new Set(old);
  const cache = await caches.open(cacheName);
  for (const path of PRECACHE.lazy) {
    const previous = await previousRuntime(path, old);
    if (!previous) continue;
    try {
      await cache.put(path, previous.runtime);
    } catch (error) {
      // Quota may only allow one copy. Keep it readable until a later activation.
      obsolete.delete(previous.name);
      console.warn('sw.runtime-cache-failed', { path, error });
    }
  }
  await Promise.all(Array.from(obsolete, name => caches.delete(name)));
}

async function fetchRuntime(request: Request) {
  try {
    return await fetch(request);
  } catch (error) {
    // A job started before claim() can leave the runtime only in the HTTP cache.
    // The hashed URL still identifies it even if it needs revalidation offline.
    const cached = await fetch(request, { mode: 'same-origin', cache: 'only-if-cached' });
    if (isRuntime(cached)) return cached;
    throw error;
  }
}

async function serve(path: string, request: Request): Promise<Response> {
  const lazy = PRECACHE.lazy.includes(path);
  // A cache that can't be read (storage cleared or full) falls back to the network.
  let cache: Cache | undefined;
  let cached: Response | undefined;
  try {
    cache = await caches.open(cacheName);
    const match = await cache.match(path);
    if (!lazy || isRuntime(match)) cached = match;
    else cached = (await previousRuntime(path, await oldCaches()))?.runtime;
  } catch (error) {
    console.warn('sw.cache-read-failed', { path, error });
  }
  const response = cached ?? await (lazy ? fetchRuntime(request) : fetch(request));
  if (!cached && cache && lazy && isRuntime(response)) {
    try {
      await cache.put(path, response.clone());
    } catch (error) {
      console.warn('sw.cache-write-failed', { path, error });
    }
  }
  const copy = new Response(response.body, response);
  for (const [name, value] of Object.entries(isolation)) copy.headers.set(name, value);
  return copy;
}

self.addEventListener('install', event => event.waitUntil(install()));

// Let the browser wait until all tabs using the previous build have closed.
self.addEventListener('activate', event => event.waitUntil(activate()));

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  // A page's address ends in / (/, /about/); its file is that folder's index.html.
  const path = url.pathname.endsWith('/') ? `${url.pathname}index.html` : url.pathname;
  if (paths.has(path)) event.respondWith(serve(path, request));
});
