import { createHash } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

export function buildPrecache(files: Record<string, string | Uint8Array>) {
  const names = Object.keys(files).filter(name => !name.startsWith('models/')).sort();
  // Give each worker its own cache even when only a file at a stable URL changed.
  const hash = createHash('sha256');
  for (const name of names) hash.update(name).update(files[name]!);
  const paths = names.filter(name => name !== 'sw.js').map(name => '/' + name);
  return { version: hash.digest('hex'), paths };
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
