import { removeBackground } from '@hubnx/picture-models';
import { platformSizes } from '@hubnx/web-parts/platform-sizes';
import { unzipSync } from 'fflate';
import { afterEach, expect, it, vi } from 'vitest';
import { archive, crops } from './archive';
import { cutOutBox, findSubject, frame } from './frame';

vi.mock('@hubnx/picture-models', () => ({ removeBackground: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const bitmap = { width: 4, height: 2 } as ImageBitmap;
const signal = new AbortController().signal;

const sizeOf = (id: string) => platformSizes.find(size => size.id === id)!;

it('takes the box around what the mask is sure of, and finds no subject when it is sure of nothing', async () => {
  const cutout = { close: vi.fn() } as unknown as ImageBitmap;
  const find = (values: number[]) => {
    vi.mocked(removeBackground).mockResolvedValueOnce({ cutout, mask: { width: 4, height: 2, values: new Uint8ClampedArray(values) } });
    return findSubject(bitmap, signal);
  };
  expect(await find([0, 0, 0, 100, 0, 255, 200, 0])).toEqual({ x: 1, y: 1, width: 2, height: 1 });
  await expect(find([0, 0, 0, 100, 0, 20, 20, 0])).rejects.toThrow('no_subject');
  expect(cutout.close).toHaveBeenCalledTimes(2);
});

it('stands a cut-out whole in every safe area and profile circle, as large as fits', () => {
  for (const size of platformSizes) {
    const { safe, width, height } = size;
    const { x, y, scale } = frame(bitmap, size, { x: 1, y: 0, width: 3, height: 2, isCutOut: true });
    expect(scale).toBe(Math.min(safe.width / 3, safe.height / 2));
    expect(x + scale).toBeGreaterThanOrEqual(safe.x - 1e-9);
    expect(x + 4 * scale).toBeLessThanOrEqual(safe.x + safe.width + 1e-9);
    expect(y).toBeGreaterThanOrEqual(safe.y - 1e-9);
    expect(y + 2 * scale).toBeLessThanOrEqual(safe.y + safe.height + 1e-9);
    if (size.shape === 'circle') {
      const dx = Math.max(width / 2 - x - scale, x + 4 * scale - width / 2);
      const dy = Math.max(height / 2 - y, y + 2 * scale - height / 2);
      expect(Math.hypot(dx, dy)).toBeLessThanOrEqual(width / 2 + 1e-9);
    }
  }
});

it('fills every frame, wherever the subject is and however large', () => {
  for (const image of [{ width: 4000, height: 3000 }, { width: 360, height: 450 }]) {
    for (const [x, y, width, height] of [[0, 0, 1, 1], [0.8, 0.7, 0.1, 0.3], [0.4, 0.4, 0.05, 0.05], [0.1, 0, 0.8, 1]] as const) {
      const subject = { x: x * image.width, y: y * image.height, width: width * image.width, height: height * image.height };
      for (const size of platformSizes) {
        const at = frame(image, size, subject);
        expect(Math.max(at.x, at.y), size.id).toBeLessThanOrEqual(0);
        expect(at.x + image.width * at.scale, size.id).toBeGreaterThanOrEqual(size.width - 1e-6);
        expect(at.y + image.height * at.scale, size.id).toBeGreaterThanOrEqual(size.height - 1e-6);
      }
    }
  }
});

it("moves the picture until its subject is in the middle, comes closer for a profile only, and keeps a figure's head", () => {
  const image = { width: 4000, height: 3000 };
  const small = { x: 2100, y: 1400, width: 200, height: 200 };
  const post = sizeOf('instagram.post-1x1'), profile = sizeOf('instagram.profile');
  const filling = post.height / image.height;
  const at = frame(image, post, small);
  expect(at.scale).toBe(filling);
  expect(at.x + 2200 * filling).toBeCloseTo(post.safe.x + post.safe.width / 2);
  // As close as the picture's own pixels, and its subject in the circle's middle.
  const near = frame(image, profile, small);
  expect(near.scale).toBe(1);
  expect([near.x + 2200, near.y + 1500]).toEqual([profile.width / 2, profile.height / 2]);

  const banner = sizeOf('youtube.banner');
  const figure = { x: 1700, y: 300, width: 600, height: 2400 };
  const head = frame(image, banner, figure);
  expect(head.y + figure.y * head.scale).toBeCloseTo(Math.min(banner.safe.y, figure.y * head.scale));
  const face = frame(image, banner, { ...figure, width: 1800 });
  expect(face.y + 1500 * face.scale).toBeCloseTo(banner.safe.y + banner.safe.height / 2);
});

it.each([
  ['a cut-out', 8, 8, (x: number, y: number) => (x >= 2 && x < 4 && y >= 3 ? 255 : 0), { x: 2, y: 3, width: 2, height: 5, isCutOut: true }],
  // Its first 102 columns are missing, which the smaller copy, 102 wide, shows as ten and a fifth.
  ['a cut-out with a tenth missing', 1020, 2560, (x: number) => (x < 10 ? 0 : x === 10 ? 204 : 255), { x: 100, y: 0, width: 920, height: 2560, isCutOut: true }],
  ['round corners', 8, 8, (x: number, y: number) => (x + y > 0 ? 255 : 0), null],
  ['a picture faint all over', 8, 8, () => 200, null],
  ['nothing at all', 8, 8, () => 0, null],
])('knows %s by its missing background', (_name, width, height, opacityAt, box) => {
  const getImageData = (_x: number, _y: number, across: number, down: number) => ({
    data: Uint8ClampedArray.from({ length: across * down * 4 }, (_, i) => (i % 4 === 3 ? opacityAt((i >> 2) % across, Math.floor((i >> 2) / across)) : 0)),
  });
  vi.stubGlobal('OffscreenCanvas', class { getContext() { return { drawImage() {}, getImageData }; } });
  expect(cutOutBox({ width, height } as ImageBitmap)).toEqual(box);
});

it('centers a covering crop while no subject is known', () => {
  const size = platformSizes.find(size => size.shape === 'circle')!;
  expect(frame(bitmap, size)).toEqual({ scale: size.width / 2, x: -size.width / 2, y: 0 });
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
  const zip = await archive(await crops({ bitmap, name: 'my.trip.png' }, [size], undefined, signal));
  expect(unzipSync(new Uint8Array(await zip.arrayBuffer()))).toEqual({
    [`my.trip-${size.id}.${extension}`]: new TextEncoder().encode('ab'),
  });
  expect(convertToBlob.mock.calls.map(([options]) => options.quality)).toEqual([0.92, 0.82]);
  expect(putImageData).toHaveBeenCalledTimes(extension === 'png' ? 1 : 0);
});
