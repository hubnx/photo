import { expect, it } from 'vitest';
import { layerThumbnail } from './index';

it.each([
  [5, 2, 3, 1],
  [2, 5, 1, 3],
  [1, 9, 1, 3],
  [4, 2, 3, 2],
])('fits %i × %i into three pixels on the longest side', (width, height, expectedWidth, expectedHeight) => {
  const data = new Uint8ClampedArray(width * height * 4);
  const result = layerThumbnail({ width, height, data }, 3);
  expect(result).toMatchObject({ width: expectedWidth, height: expectedHeight });
  expect(result.data).toHaveLength(expectedWidth * expectedHeight * 4);
});

it('copies a smaller layer into an independent buffer, including hidden colors', () => {
  const data = new Uint8ClampedArray([16, 32, 48, 0, 23, 45, 67, 255]);
  const source = { width: 2, height: 1, data };
  const result = layerThumbnail(source, 3);
  expect(result).toEqual(source);
  expect(result.data.buffer).not.toBe(data.buffer);
});

it('keeps opaque red bright beside transparent blue and leaves the layer untouched', () => {
  const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 0]);
  const original = data.slice();
  const result = layerThumbnail({ width: 2, height: 1, data }, 1);
  expect([...result.data]).toEqual([255, 0, 0, 128]);
  expect(data).toEqual(original);
});

it.each([0, 1])('leaves transparent black when an alpha of %i over three pixels rounds to zero', alpha => {
  const data = new Uint8ClampedArray([255, 0, 0, alpha, 0, 255, 0, 0, 0, 0, 255, 0]);
  expect([...layerThumbnail({ width: 3, height: 1, data }, 1).data]).toEqual([0, 0, 0, 0]);
});

it('splits the middle gray pixel equally along either axis', () => {
  const data = new Uint8ClampedArray([0, 0, 0, 255, 90, 90, 90, 255, 240, 240, 240, 255]);
  const expected = new Uint8ClampedArray([30, 30, 30, 255, 190, 190, 190, 255]);
  expect(layerThumbnail({ width: 3, height: 1, data }, 2)).toEqual({ width: 2, height: 1, data: expected });
  expect(layerThumbnail({ width: 1, height: 3, data }, 2)).toEqual({ width: 1, height: 2, data: expected });
});

it('weights colors by both overlap and unrounded alpha, rounding half bytes up', () => {
  const data = new Uint8ClampedArray([10, 255, 0, 1, 11, 0, 255, 3, 0, 0, 0, 0, 0, 0, 0, 0]);
  const result = layerThumbnail({ width: 4, height: 1, data }, 3);
  expect([...result.data]).toEqual([11, 128, 128, 2, 11, 0, 255, 2, 0, 0, 0, 0]);
});

it('uses the rounded output dimensions for overlaps on both axes', () => {
  const data = new Uint8ClampedArray(4 * 3 * 4);
  data[(4 + 1) * 4 + 3] = 255;
  const result = layerThumbnail({ width: 4, height: 3, data }, 3);
  const alpha = result.data.filter((_, index) => index % 4 === 3);
  expect([...alpha]).toEqual([21, 43, 0, 21, 43, 0]);
});

it('preserves a constant translucent field across fractional footprints', () => {
  const color = [63, 150, 237, 17];
  const data = new Uint8ClampedArray(Array(7 * 5).fill(color).flat());
  const result = layerThumbnail({ width: 7, height: 5, data }, 3);
  expect(result).toEqual({ width: 3, height: 2, data: new Uint8ClampedArray(Array(6).fill(color).flat()) });
});
