import { expect, it } from 'vitest';
import type { RGB } from '../looks';
import { maskOverlay } from './index';

const red: RGB = [255, 0, 0];
const green: RGB = [0, 255, 0];

it('keeps the tint at positive coverage and rounds half coverage up for either colour', () => {
  const mask = { width: 5, height: 1, values: Uint8ClampedArray.of(0, 1, 127, 128, 255) };
  const area = { x: 0, y: 0, width: 5, height: 1 };
  for (const tint of [red, green]) {
    const patch = maskOverlay(mask, tint, area);
    expect([...patch.data]).toEqual([
      0, 0, 0, 0,
      ...tint, 1,
      ...tint, 64,
      ...tint, 64,
      ...tint, 128,
    ]);
  }
});

it('packs just the changed rectangle and matches the same rows in the full overlay', () => {
  const values = Uint8ClampedArray.from({ length: 12 }, (_, index) => index);
  const mask = { width: 4, height: 3, values };
  const patch = maskOverlay(mask, red, { x: 1, y: 1, width: 2, height: 2 });
  expect(patch).toEqual({
    width: 2,
    height: 2,
    data: Uint8ClampedArray.of(...red, 3, ...red, 3, ...red, 5, ...red, 5),
  });
  expect(patch.data.buffer.byteLength).toBe(16);

  const full = maskOverlay(mask, red, { x: 0, y: 0, width: 4, height: 3 });
  expect([...patch.data]).toEqual([
    ...full.data.subarray(5 * 4, 7 * 4),
    ...full.data.subarray(9 * 4, 11 * 4),
  ]);
});

it('returns a clear replacement for an erased mark', () => {
  const mask = { width: 1, height: 1, values: Uint8ClampedArray.of(255) };
  const area = { x: 0, y: 0, width: 1, height: 1 };
  expect([...maskOverlay(mask, red, area).data]).toEqual([...red, 128]);
  mask.values[0] = 0;
  expect([...maskOverlay(mask, red, area).data]).toEqual([0, 0, 0, 0]);
});

it('keeps the mask and tint independent of edits to the patch', () => {
  const mask = { width: 1, height: 1, values: Uint8ClampedArray.of(100) };
  const tint: RGB = [10, 20, 30];
  const patch = maskOverlay(mask, tint, { x: 0, y: 0, width: 1, height: 1 });
  expect([...patch.data]).toEqual([10, 20, 30, 50]);
  patch.data.fill(0);
  expect([...mask.values]).toEqual([100]);
  expect(tint).toEqual([10, 20, 30]);
});
