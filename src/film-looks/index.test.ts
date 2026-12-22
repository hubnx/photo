import { expect, it } from 'vitest';
import type { Pixels } from '../adjust';
import { bloom, grain, halation, lightLeak, vignette } from './index';

function solid(width: number, height: number, r: number, g: number, b: number, a = 255): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([r, g, b, a], i);
  return { width, height, data };
}

function pixelAt({ width, data }: Pixels, x: number, y: number) {
  const i = (y * width + x) * 4;
  return [data[i]!, data[i + 1]!, data[i + 2]!, data[i + 3]!];
}

function halfWhite(): Pixels {
  const image = solid(21, 21, 0, 0, 0);
  for (let y = 0; y < 21; y++) {
    for (let x = 0; x < 10; x++) image.data.set([255, 255, 255], (y * 21 + x) * 4);
  }
  return image;
}

function rmsDeviation({ width, height, data }: Pixels, baseline: number) {
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) sum += (data[i + c]! - baseline) ** 2;
  }
  return Math.sqrt(sum / (width * height * 3));
}

it('returns fresh byte-identical copies at amount 0 and preserves alpha at amount > 0', () => {
  const source: Pixels = {
    width: 3,
    height: 1,
    data: new Uint8ClampedArray([240, 240, 240, 17, 120, 80, 40, 200, 10, 20, 30, 255]),
  };
  const original = source.data.slice();

  for (const result of [
    halation(source, { amount: 0 }),
    bloom(source, { amount: 0 }),
    grain(source, { amount: 0, seed: 1 }),
    lightLeak(source, { amount: 0 }),
    vignette(source, { amount: 0 }),
  ]) {
    expect(result.data).not.toBe(source.data);
    expect(result.data).toEqual(original);
  }

  for (const result of [
    halation(source, { amount: 1 }),
    bloom(source, { amount: 1 }),
    grain(source, { amount: 1, seed: 1 }),
    lightLeak(source, { amount: 1 }),
    vignette(source, { amount: 1 }),
  ]) {
    expect(result.data).not.toBe(source.data);
    expect([result.data[3], result.data[7], result.data[11]]).toEqual([17, 200, 255]);
  }
  expect(source.data).toEqual(original);
});

it('adds a warm red-orange halo beside highlights in halation and leaves dark frames unchanged', () => {
  const [r, g, b, a] = pixelAt(halation(halfWhite(), { amount: 1 }), 10, 10);
  expect(r).toBeGreaterThan(g!);
  expect(g).toBeGreaterThan(b!);
  expect(b).toBeGreaterThan(0);
  expect(r).toBeGreaterThan(80);
  expect(a).toBe(255);

  const dark = solid(9, 9, 100, 100, 100);
  expect(halation(dark, { amount: 1 })).toEqual(dark);
});

it('adds a neutral halo beside highlights in bloom and leaves dark frames unchanged', () => {
  const [r, g, b, a] = pixelAt(bloom(halfWhite(), { amount: 1 }), 10, 10);
  expect(r).toBe(g);
  expect(g).toBe(b);
  expect(r).toBeGreaterThan(80);
  expect(a).toBe(255);

  const dark = solid(9, 9, 100, 100, 100);
  expect(bloom(dark, { amount: 1 })).toEqual(dark);
});

it('applies deterministic, monochrome or colour, midtone-weighted grain', () => {
  const grey = solid(32, 32, 128, 128, 128);
  const first = grain(grey, { amount: 1, seed: 42 });
  expect(grain(grey, { amount: 1, seed: 42 })).toEqual(first);
  expect(grain(grey, { amount: 1, seed: 99 })).not.toEqual(first);

  for (let i = 0; i < first.data.length; i += 4) {
    expect(first.data[i]).toBe(first.data[i + 1]);
    expect(first.data[i + 1]).toBe(first.data[i + 2]);
  }

  const colour = grain(grey, { amount: 1, seed: 42, monochrome: false });
  expect(Array.from({ length: 32 * 32 }, (_, p) => p * 4).some(
    i => colour.data[i] !== colour.data[i + 1] || colour.data[i + 1] !== colour.data[i + 2],
  )).toBe(true);

  const midRms = rmsDeviation(first, 128);
  expect(midRms).toBeGreaterThan(rmsDeviation(grain(solid(32, 32, 10, 10, 10), { amount: 1, seed: 42 }), 10));
  expect(midRms).toBeGreaterThan(rmsDeviation(grain(solid(32, 32, 245, 245, 245), { amount: 1, seed: 42 }), 245));
});

it('washes a warm light leak from the chosen edge and mirrors opposite edges byte-for-byte', () => {
  const base = solid(20, 10, 20, 20, 20);
  const left = lightLeak(base, { amount: 1, edge: 'left' });
  const [r, g, b] = pixelAt(left, 0, 5);
  expect(r).toBeGreaterThan(g!);
  expect(g).toBeGreaterThan(b!);
  expect(b).toBeGreaterThan(20);
  expect(pixelAt(left, 19, 5)).toEqual([20, 20, 20, 255]);

  const right = lightLeak(base, { amount: 1, edge: 'right' });
  const top = lightLeak(base, { amount: 1, edge: 'top' });
  const bottom = lightLeak(base, { amount: 1, edge: 'bottom' });
  for (let y = 0; y < 10; y++) {
    for (let x = 0; x < 20; x++) {
      expect(pixelAt(right, x, y)).toEqual(pixelAt(left, 19 - x, y));
      expect(pixelAt(bottom, x, y)).toEqual(pixelAt(top, x, 9 - y));
    }
  }
});

it('keeps the vignette centre untouched and darkens all four corners symmetrically', () => {
  const result = vignette(solid(21, 21, 255, 255, 255), { amount: 1 });
  expect(pixelAt(result, 10, 10)).toEqual([255, 255, 255, 255]);
  const corners = [[0, 0], [20, 0], [0, 20], [20, 20]].map(([x, y]) => pixelAt(result, x!, y!));
  for (const corner of corners) {
    expect(corner).toEqual(corners[0]);
    expect(corner[0]).toBeLessThan(128);
  }
});
