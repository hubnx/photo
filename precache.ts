import { createHash } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import type { Plugin } from 'vite';
import { SHARE_PICTURE } from './src/site/head.ts';
import { JOB_PAGES } from './src/site/pages.ts';

export function buildPrecache(files: Record<string, string | Uint8Array>) {
  const names = Object.keys(files).filter(name => !name.startsWith('models/')).sort();
  // Give each worker its own cache even when only a file at a stable URL changed.
  const hash = createHash('sha256');
  const paths: string[] = [];
  const lazy: string[] = [];
  for (const name of names) {
    // The store links need a connection. Leave this page and its own assets off the first visit.
    if (name.startsWith('app/') || name.startsWith('assets/app-')) continue;
    if (name === SHARE_PICTURE || name.startsWith('assets/job-')) continue;
    if (JOB_PAGES.some(({ html, key }) => name === html || name.startsWith(`assets/${key}-`))) continue;
    hash.update(name).update(files[name]!);
    if (name === 'sw.js') continue;
    const list = name.endsWith('.wasm') ? lazy : paths;
    list.push('/' + name);
  }
  return { version: hash.digest('hex'), paths, lazy };
}

export const offline: Plugin = {
  name: 'photo-offline',
  apply: 'build',
  buildStart() {
    this.emitFile({ type: 'chunk', id: './src/sw.ts', fileName: 'sw.js' });
  },
  generateBundle: {
    order: 'post',
    handler(_, bundle) {
      const worker = bundle['sw.js'];
      if (worker?.type !== 'chunk') this.error('photo.missing-service-worker');
      const files: Record<string, string | Uint8Array> = {};
      for (const file of Object.values(bundle)) {
        // The phone app's own scripts: the site never loads them, and the app has no service worker.
        if (file.type === 'chunk' && file.facadeModuleId?.includes('/@hubnx/phone/')) continue;
        if (/^assets\/worker-phone(?:[-.]|$)/.test(file.fileName)) continue;
        files[file.fileName] = file.type === 'chunk' ? file.code : file.source;
      }
      // Vite copies public files separately from the bundle.
      for (const name of globSync(['*.webmanifest', '*.png'], { cwd: 'public' })) {
        files[name] = readFileSync('public/' + name);
      }
      worker.code = `const PRECACHE = ${JSON.stringify(buildPrecache(files))};\n${worker.code}`;
    },
  },
};
