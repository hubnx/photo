import { expect, it } from 'vitest';
import type { Pixels } from '../adjust';
import { feather, rectangle } from '../selection';
import { bucketMask, fillArea, type Paint } from './index';

function gray(width: number, ...values: number[]): Pixels {
  const data = new Uint8ClampedArray(values.flatMap(value => [value, value, value, 255]));
  return { width, height: values.length / width, data };
}

function fullMask({ width, height }: Pixels) {
  return rectangle(width, height, { x: 0, y: 0, width, height });
}

const seed = { x: 0, y: 0 };
const options = { tolerance: 10, contiguous: true, antiAlias: false };

it('includes the tolerance boundary and reaches disconnected matches only in global mode', () => {
  const image = gray(4, 10, 20, 21, 10);
  expect([...bucketMask(image, seed, options).values]).toEqual([255, 255, 0, 0]);
  const global = bucketMask(image, seed, { ...options, contiguous: false });
  expect([...global.values]).toEqual([255, 255, 0, 255]);
});

it('rejects a match in RGB alone when alpha differs by more than the tolerance', () => {
  const image = gray(2, 10, 10);
  image.data[7] = 244;
  expect([...bucketMask(image, seed, options).values]).toEqual([255, 0]);
});

it('keeps diagonal matches isolated and returns an empty mask for an outside seed', () => {
  const image = gray(2, 10, 21, 21, 10);
  expect([...bucketMask(image, seed, options).values]).toEqual([255, 0, 0, 0]);
  expect([...bucketMask(image, { x: 2, y: 0 }, options).values]).toEqual([0, 0, 0, 0]);
});

it('feathers the finished region once without flooding across a one-pixel gap', () => {
  const image = gray(8, 10, 10, 10, 10, 21, 10, 10, 10);
  const hard = bucketMask(image, seed, options);
  const soft = bucketMask(image, seed, { ...options, antiAlias: true });
  expect(soft).toEqual(feather(hard, 0.5));
  expect(soft.values[0]).toBe(255);
  expect(soft.values[3]).toBeLessThan(255);
  expect(soft.values[4]).toBeGreaterThan(0);
  expect(soft.values[7]).toBe(0);
});

it('paints the bucket region without changing the original image', () => {
  const image = gray(4, 10, 20, 21, 10);
  const paint: Paint = { kind: 'solid', color: [60, 60, 60] };
  const filled = fillArea(image, bucketMask(image, seed, options), paint);
  expect(filled).toEqual(gray(4, 60, 60, 21, 10));
  expect(filled.data).not.toBe(image.data);
  expect(image).toEqual(gray(4, 10, 20, 21, 10));
});

const gradient = {
  kind: 'linear', start: { x: 0.5, y: 0.5 }, end: { x: 2.5, y: 0.5 },
  from: [0, 0, 0], to: [255, 255, 255],
} as const;

it('samples a linear gradient at pixel centers and holds the last stop past the end', () => {
  const image = gray(4, 10, 10, 10, 10);
  expect(fillArea(image, fullMask(image), gradient)).toEqual(gray(4, 0, 128, 255, 255));
});

it('keeps fractional stop colors until after blending through the mask', () => {
  const image = gray(3, 10, 1, 10);
  const mask = { width: 3, height: 1, values: new Uint8ClampedArray([0, 128, 255]) };
  const paint: Paint = { ...gradient, from: [255, 0, 0], to: [0, 0, 255] };
  expect([...fillArea(image, mask, paint).data]).toEqual([
    10, 10, 10, 255,  64, 0, 64, 255,  0, 0, 255, 255,
  ]);
});

it('projects onto a diagonal and holds the first stop before the start', () => {
  const image = gray(3, 0, 0, 0, 0, 0, 0);
  const paint: Paint = {
    ...gradient, start: { x: 1.5, y: 0.5 }, end: { x: 2.5, y: 1.5 },
    from: [40, 40, 40], to: [200, 200, 200],
  };
  expect(fillArea(image, fullMask(image), paint)).toEqual(gray(3, 40, 40, 120, 40, 120, 200));
});

it('uses the same radial color at equal distances in every direction', () => {
  const image = gray(3, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  const paint: Paint = { ...gradient, kind: 'radial', start: { x: 1.5, y: 1.5 }, end: { x: 3.5, y: 1.5 } };
  expect(fillArea(image, fullMask(image), paint)).toEqual(gray(3,
    180, 128, 180,
    128,   0, 128,
    180, 128, 180,
  ));
});

it.each(['linear', 'radial'] as const)('uses the first stop for a collapsed %s gradient', kind => {
  const image = gray(2, 1, 2);
  const paint: Paint = { ...gradient, kind, end: gradient.start, from: [30, 30, 30] };
  expect(fillArea(image, fullMask(image), paint)).toEqual(gray(2, 30, 30));
});

it('composites straight RGBA and preserves hidden bytes at zero coverage', () => {
  const image = { width: 4, height: 1, data: new Uint8ClampedArray([
    0, 0, 255, 255,  0, 0, 255, 0,  0, 0, 255, 128,  3, 4, 5, 0,
  ]) };
  const mask = { width: 4, height: 1, values: new Uint8ClampedArray([128, 128, 128, 0]) };
  const filled = fillArea(image, mask, { kind: 'solid', color: [255, 0, 0] });
  expect([...filled.data]).toEqual([
    128, 0, 127, 255,  255, 0, 0, 128,  170, 0, 85, 192,  3, 4, 5, 0,
  ]);
  expect([...mask.values]).toEqual([128, 128, 128, 0]);
});
