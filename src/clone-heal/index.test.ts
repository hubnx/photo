import { expect, it } from 'vitest';
import type { Pixels } from '../adjust';
import { cloneStamp, dabCoverage } from './index';

type RGBA = readonly [number, number, number, number];

function fill(width: number, height: number, colour: RGBA): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(colour, i);
  return { width, height, data };
}

function setPixel(image: Pixels, x: number, y: number, colour: RGBA) {
  image.data.set(colour, (y * image.width + x) * 4);
}

function getPixel(image: Pixels, x: number, y: number): number[] {
  const i = (y * image.width + x) * 4;
  return [...image.data.subarray(i, i + 4)];
}

it('returns a fresh byte-identical copy on empty centres or zero opacity without mutating input', () => {
  const image = fill(4, 4, [10, 20, 30, 255]);
  const snapshot = image.data.slice();

  const empty = cloneStamp(image, [], { sourceOffset: { x: 1, y: 0 }, size: 5 });
  expect(empty.data).not.toBe(image.data);
  expect(empty.data).toEqual(snapshot);

  const transparent = cloneStamp(image, [{ x: 2, y: 2 }], { sourceOffset: { x: -1, y: 0 }, size: 5, opacity: 0 });
  expect(transparent.data).not.toBe(image.data);
  expect(transparent.data).toEqual(snapshot);
  expect(image.data).toEqual(snapshot);
});

it('clones a circular hard patch without touching pixels outside the radius or the source patch', () => {
  const image = fill(12, 12, [0, 0, 255, 255]);
  for (let y = 1; y <= 5; y++) {
    for (let x = 1; x <= 5; x++) setPixel(image, x, y, [255, 0, 0, 255]);
  }
  const original = image.data.slice();

  const result = cloneStamp(image, [{ x: 8, y: 8 }], {
    sourceOffset: { x: -5, y: -5 }, size: 5, hardness: 1, opacity: 1,
  });

  expect(image.data).toEqual(original);
  expect(getPixel(result, 8, 8)).toEqual([255, 0, 0, 255]);
  expect(getPixel(result, 6, 8)).toEqual([255, 0, 0, 255]);
  // Corner of the 5x5 square around (8, 8) is at distance sqrt(8) > 2.5.
  expect(getPixel(result, 6, 6)).toEqual([0, 0, 255, 255]);
  expect(getPixel(result, 10, 10)).toEqual([0, 0, 255, 255]);
  for (let y = 1; y <= 5; y++) {
    for (let x = 1; x <= 5; x++) expect(getPixel(result, x, y)).toEqual([255, 0, 0, 255]);
  }
});

it('produces a smooth falloff gradient with a soft brush', () => {
  const image = fill(20, 20, [0, 0, 200, 255]);
  const source = fill(20, 20, [200, 0, 0, 255]);
  const result = cloneStamp(image, [{ x: 10, y: 10 }], {
    sourceOffset: { x: 0, y: 0 }, size: 11, hardness: 0, opacity: 1, source,
  });

  expect(getPixel(result, 10, 10)).toEqual([200, 0, 0, 255]);
  const reds = [0, 1, 2, 3, 4, 5].map(dx => getPixel(result, 10 + dx, 10)[0]!);
  for (let i = 1; i < reds.length; i++) expect(reds[i]!).toBeLessThan(reds[i - 1]!);
  expect(reds[5]!).toBeGreaterThan(0);
  expect(getPixel(result, 16, 10)).toEqual([0, 0, 200, 255]);
});

it('blends halfway at opacity 0.5 and handles transparent pixels without dark fringing', () => {
  const source = fill(5, 5, [200, 0, 0, 255]);
  const half = cloneStamp(fill(5, 5, [0, 100, 0, 255]), [{ x: 2, y: 2 }], {
    sourceOffset: { x: 0, y: 0 }, size: 3, hardness: 1, opacity: 0.5, source,
  });
  expect(getPixel(half, 2, 2)).toEqual([100, 50, 0, 255]);

  const clear = fill(3, 3, [0, 0, 0, 0]);
  const red = fill(3, 3, [255, 0, 0, 255]);
  const opts = { sourceOffset: { x: 0, y: 0 }, size: 3, hardness: 1, opacity: 0.5 };
  expect(getPixel(cloneStamp(clear, [{ x: 1, y: 1 }], { ...opts, source: red }), 1, 1)).toEqual([255, 0, 0, 128]);
  expect(getPixel(cloneStamp(red, [{ x: 1, y: 1 }], { ...opts, source: clear }), 1, 1)).toEqual([255, 0, 0, 128]);
  expect(getPixel(cloneStamp(red, [{ x: 1, y: 1 }], { ...opts, opacity: 1, source: clear }), 1, 1)).toEqual([0, 0, 0, 0]);
});

it('reads overlapping dabs from the original snapshot without self-echoing', () => {
  const image = fill(10, 5, [0, 0, 255, 255]);
  for (let y = 0; y < 5; y++) setPixel(image, 2, y, [255, 0, 0, 255]);

  const result = cloneStamp(image, [{ x: 3, y: 2 }, { x: 4, y: 2 }, { x: 5, y: 2 }], {
    sourceOffset: { x: -1, y: 0 }, size: 3, hardness: 1, opacity: 1,
  });

  // Only x=3 had a red pixel at x-1=2 in the original snapshot; x=4 and x=5 stay blue.
  expect(getPixel(result, 3, 2)).toEqual([255, 0, 0, 255]);
  expect(getPixel(result, 4, 2)).toEqual([0, 0, 255, 255]);
  expect(getPixel(result, 5, 2)).toEqual([0, 0, 255, 255]);
});

it('skips out-of-bounds source pixels and still stamps from an off-edge dab reaching inside', () => {
  const image = fill(20, 20, [0, 0, 255, 255]);
  const skipped = cloneStamp(image, [{ x: 10, y: 10 }], {
    sourceOffset: { x: -50, y: 0 }, size: 5, hardness: 1, opacity: 1,
  });
  expect(skipped.data).toEqual(image.data);

  const offEdge = cloneStamp(image, [{ x: -1, y: 10 }], {
    sourceOffset: { x: 0, y: 0 }, size: 10, hardness: 1, opacity: 1, source: fill(20, 20, [255, 0, 0, 255]),
  });
  expect(getPixel(offEdge, 0, 10)).toEqual([255, 0, 0, 255]);
  expect(getPixel(offEdge, 4, 10)).toEqual([255, 0, 0, 255]);
  expect(getPixel(offEdge, 5, 10)).toEqual([0, 0, 255, 255]);
});

it('computes tight clamped bounds and max radial weights in dabCoverage', () => {
  expect(dabCoverage(20, 20, [{ x: 10, y: 10 }], 5, 0.5)?.bounds).toEqual({ x: 8, y: 8, width: 5, height: 5 });

  const offEdge = dabCoverage(20, 20, [{ x: -1, y: 10 }], 10, 0.5);
  expect(offEdge?.bounds).toEqual({ x: 0, y: 5, width: 5, height: 11 });

  expect(dabCoverage(20, 20, [{ x: -50, y: 10 }], 10, 0.5)).toBeNull();
  expect(dabCoverage(20, 20, [{ x: -50, y: 10 }, { x: 10, y: 10 }], 5, 0.5)?.bounds)
    .toEqual({ x: 8, y: 8, width: 5, height: 5 });

  // Overlapping soft dabs use max weight rather than cumulative flow.
  const single = dabCoverage(20, 20, [{ x: 8, y: 10 }], 8, 0)!;
  const pair = dabCoverage(20, 20, [{ x: 8, y: 10 }, { x: 12, y: 10 }], 8, 0)!;
  const singleAt10 = single.weights[(10 - single.bounds.y) * single.bounds.width + (10 - single.bounds.x)];
  const pairAt10 = pair.weights[(10 - pair.bounds.y) * pair.bounds.width + (10 - pair.bounds.x)];
  expect(pairAt10).toBeCloseTo(0.5, 6);
  expect(pairAt10).toBe(singleAt10);
});
