// Run on the phone's copy of the built site, after Vite has finished.
import { hash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { bundledModelPath, canBundle, JOB_MODELS } from './models.ts';

const modelStore = join(import.meta.dirname, '../../../local/phone/models');

function writeAtomically(path: string, bytes: Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}`;
  try {
    writeFileSync(temporary, bytes);
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export async function bundleModels(site: string, {
  store = modelStore, models = Object.values(JOB_MODELS), fetchImpl = fetch,
} = {}): Promise<void> {
  // Check the entire set before publishing anything to either folder.
  const writes = new Map<string, Uint8Array>();
  for (const { job, files } of models) {
    if (!canBundle(files)) continue;
    for (const file of files) {
      const path = bundledModelPath(job, file);
      const kept = join(store, file.sha256);
      try {
        let bytes: Uint8Array;
        if (existsSync(kept)) {
          bytes = readFileSync(kept);
        } else {
          const response = await fetchImpl(new URL(file.url, 'https://photo.hubnx.com').href);
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          bytes = await response.bytes();
          writes.set(kept, bytes);
        }
        if (bytes.length !== file.expectedBytes) {
          throw new Error(`expected ${file.expectedBytes} bytes, got ${bytes.length}`);
        }
        if (hash('sha256', bytes) !== file.sha256) throw new Error('SHA-256 mismatch');
        writes.set(join(site, path), bytes);
      } catch (error) {
        throw new Error(`${path}: ${error instanceof Error ? error.message : error}`, { cause: error });
      }
    }
  }
  for (const [path, bytes] of writes) writeAtomically(path, bytes);
}

if (import.meta.main) {
  try {
    const site = process.argv[2];
    if (!site) throw new Error('Usage: node packages/picture-models/src/bundle.ts <built site>');
    await bundleModels(site);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
