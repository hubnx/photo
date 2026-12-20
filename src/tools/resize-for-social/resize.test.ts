import { removeBackground } from '@hubnx/picture-models';
import { platformSizes } from '@hubnx/web-parts/platform-sizes';
import { unzipSync } from 'fflate';
import { afterEach, expect, it, vi } from 'vitest';
import { archive } from './archive';
import { findSubject, frame } from './frame';

vi.mock('@hubnx/picture-models', () => ({ removeBackground: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const bitmap = { width: 4, height: 2 } as ImageBitmap;
const signal = new AbortController().signal;

it('fits the inclusive mask bounds at maximum scale inside every safe area and profile circle', async () => {
  const cutout = { close: vi.fn() } as unknown as ImageBitmap;
  const values = new Uint8ClampedArray([0, 0, 0, 100, 0, 255, 0, 0]);
  vi.mocked(removeBackground).mockResolvedValueOnce({ cutout, mask: { width: 4, height: 2, values } });
  const box = (await findSubject(bitmap, signal))!;
  expect(box).toEqual({ x: 1, y: 0, width: 3, height: 2 });
  expect(cutout.close).toHaveBeenCalled();
  for (const size of platformSizes) {
    const { safe, width, height } = size;
    const { x, y, scale } = frame(bitmap, size, box);
    expect(scale).toBe(Math.min(safe.width / 3, safe.height / 2));
    expect(x + scale).toBeGreaterThanOrEqual(safe.x - 1e-9);
    expect(x + 4 * scale).toBeLessThanOrEqual(safe.x + safe.width + 1e-9);
    expect(y).toBeGreaterThanOrEqual(safe.y);
    expect(y + 2 * scale).toBeLessThanOrEqual(safe.y + safe.height);
    if (size.shape === 'circle') {
      const dx = Math.max(width / 2 - x - scale, x + 4 * scale - width / 2);
      const dy = Math.max(height / 2 - y, y + 2 * scale - height / 2);
      expect(Math.hypot(dx, dy)).toBeLessThanOrEqual(width / 2);
    }
  }
});

it('centers a covering crop on any model error', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.mocked(removeBackground).mockRejectedValueOnce(new Error('offline'));
  const size = platformSizes.find(size => size.shape === 'circle')!;
  const box = await findSubject(bitmap, signal);
  expect(frame(bitmap, size, box)).toEqual({ scale: size.width / 2, x: -size.width / 2, y: 0 });
});

it.each([[255, 'jpg'], [120, 'png']] as const)('packs the named file below the limit for alpha %i', async (alpha, extension) => {
  const data = new Uint8ClampedArray([33, 55, 77, alpha]);
  const convertToBlob = vi.fn().mockResolvedValueOnce(new Blob(['abc'])).mockResolvedValueOnce(new Blob(['ab']));
  const putImageData = vi.fn();
  vi.stubGlobal('OffscreenCanvas', class {
    height = bitmap.height;
    convertToBlob = convertToBlob;
    getContext() { return { canvas: this, getImageData: () => ({ data }), drawImage() {}, clearRect() {}, fillRect() {}, putImageData }; }
  });
  vi.stubGlobal('ImageData', class { data = new Uint8ClampedArray(4); });
  vi.stubGlobal('document', {});
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
  const size = { ...platformSizes[0]!, maxBytes: 3 };
  const zip = await archive({ bitmap, name: 'my.trip.png' }, [size], undefined, signal);
  expect(unzipSync(new Uint8Array(await zip.arrayBuffer()))).toEqual({
    [`my.trip-${size.id}.${extension}`]: new TextEncoder().encode('ab'),
  });
  expect(convertToBlob.mock.calls.map(([options]) => options.quality)).toEqual([0.92, 0.82]);
  expect(putImageData).toHaveBeenCalledTimes(extension === 'png' ? 1 : 0);
});
