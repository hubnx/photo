import { unzipSync, zipSync } from 'fflate';
import type { Pixels } from '../adjust';
import type { StepName } from '../core/types';
import { sizeWarning } from '../open/size';

/** The current 8-bit sRGB picture and its applied step names, in order. */
export type Work = { name: string; pixels: Pixels; steps: readonly StepName[] };

const version = 1;
const manifestFile = 'work.json';
const pixelsFile = 'pixels.rgba';
const maxManifestBytes = 64 * 1024;
const maxSnapshotBytes = 201_000_000;

// Only our own errors are safe to show. ZIP and JSON errors can quote private contents.
class SnapshotError extends Error {}

function checkPixels(width: number, height: number, byteLength: number) {
  if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1 ||
      sizeWarning({ width, height }) || byteLength !== width * height * 4) {
    throw new SnapshotError('Invalid work snapshot dimensions or pixel count.');
  }
}

function checkSnapshotSize(bytes: number) {
  if (bytes > maxSnapshotBytes) throw new SnapshotError('Work snapshot is too large.');
}

export function packWork({ name, pixels, steps }: Work): Blob {
  const { width, height, data } = pixels;
  checkPixels(width, height, data.byteLength);
  const manifest = new TextEncoder().encode(JSON.stringify({ version, name, width, height, steps }));
  if (manifest.byteLength > maxManifestBytes) throw new SnapshotError('Work snapshot manifest is too large.');
  const bytes = zipSync({
    [manifestFile]: manifest,
    [pixelsFile]: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
  }, { level: 0 });
  checkSnapshotSize(bytes.byteLength);
  return new Blob([bytes], { type: 'application/zip' });
}

export async function unpackWork(blob: Blob): Promise<Work> {
  checkSnapshotSize(blob.size);
  const remaining = new Set([manifestFile, pixelsFile]);
  try {
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()), {
      filter({ name, compression, size, originalSize }) {
        if (!remaining.delete(name) || compression !== 0 || size !== originalSize ||
            size > blob.size || (name === manifestFile && size > maxManifestBytes)) {
          throw new SnapshotError('Invalid work snapshot entry.');
        }
        return true;
      },
    });
    const manifest = files[manifestFile];
    const rgba = files[pixelsFile];
    if (!manifest || !rgba) throw new SnapshotError('Incomplete work snapshot.');

    const json = new TextDecoder('utf-8', { fatal: true }).decode(manifest);
    const { version: savedVersion, name, width, height, steps } = JSON.parse(json);
    if (savedVersion !== version || typeof name !== 'string' ||
        !Array.isArray(steps) || !steps.every(step => typeof step === 'string')) {
      throw new SnapshotError('Invalid work snapshot manifest.');
    }
    checkPixels(width, height, rgba.byteLength);
    // unzipSync already copied the stored bytes into a fresh buffer.
    const data = new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength);
    return { name, pixels: { width, height, data }, steps };
  } catch (error) {
    if (error instanceof SnapshotError) throw error;
    throw new SnapshotError('Invalid work snapshot.');
  }
}
