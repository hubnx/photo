import type { PlatformSize } from '@hubnx/web-parts/platform-sizes';
import { zipSync } from 'fflate';
import type { Picture } from '../../core/types';
import { downloadName } from '../../export/export';
import { draw, type Subject } from './frame';

function hasTransparency(bitmap: ImageBitmap) {
  // Read strips so a large opaque picture doesn't need another full-sized buffer.
  const canvas = new OffscreenCanvas(bitmap.width, Math.min(256, bitmap.height));
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  for (let y = 0; y < bitmap.height; y += canvas.height) {
    const height = Math.min(canvas.height, bitmap.height - y);
    context.clearRect(0, 0, bitmap.width, height);
    context.drawImage(bitmap, 0, -y);
    const { data } = context.getImageData(0, 0, bitmap.width, height);
    for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return true;
  }
  return false;
}

async function encode(context: OffscreenCanvasRenderingContext2D, format: 'jpeg' | 'png', maxBytes = Infinity) {
  const { canvas } = context;
  let original: ImageData | undefined;
  for (let step = 0; step <= 7; step++) {
    // Canvas ignores quality for PNG. Reduce channel precision only when over the limit.
    if (format === 'png' && step) {
      original ??= context.getImageData(0, 0, canvas.width, canvas.height);
      const levels = 2 ** (8 - step) - 1;
      const reduced = new ImageData(canvas.width, canvas.height);
      for (let i = 0; i < original.data.length; i++) {
        reduced.data[i] = Math.round(original.data[i]! * levels / 255) * 255 / levels;
      }
      context.putImageData(reduced, 0, 0);
    }
    const blob = await canvas.convertToBlob({ type: `image/${format}`, quality: (92 - 10 * step) / 100 });
    if (blob.size < maxBytes) return blob;
  }
  throw new Error('resize-for-social.size_limit');
}

/** The picture in each size, by its own name. */
export async function crops({ bitmap, name }: Picture, sizes: PlatformSize[], subject: Subject | undefined,
  signal: AbortSignal): Promise<File[]> {
  const format = hasTransparency(bitmap) ? 'png' : 'jpeg';
  const files: File[] = [];
  const canvas = new OffscreenCanvas(1, 1);
  const context = canvas.getContext('2d')!;
  const white = getComputedStyle(document.documentElement).getPropertyValue('--check-a');
  for (const size of sizes) {
    signal.throwIfAborted();
    canvas.width = size.width;
    canvas.height = size.height;
    if (format === 'jpeg') {
      context.fillStyle = white;
      context.fillRect(0, 0, size.width, size.height);
    }
    draw(context, bitmap, size, subject);
    const blob = await encode(context, format, size.maxBytes);
    files.push(new File([blob], downloadName(name, format, size.id), { type: blob.type }));
  }
  signal.throwIfAborted();
  return files;
}

export async function archive(files: File[]): Promise<Blob> {
  const entries = await Promise.all(files.map(async file => [file.name, new Uint8Array(await file.arrayBuffer())] as const));
  // The images are already compressed.
  return new Blob([zipSync(Object.fromEntries(entries), { level: 0 })], { type: 'application/zip' });
}
