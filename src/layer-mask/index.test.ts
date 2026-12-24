import { expect, it } from 'vitest';
import type { Pixels } from '../adjust';
import { invert, rectangle, type Mask } from '../selection';
import { maskedLayer } from './index';

function makeLayer(width: number, height: number, alphas?: readonly number[]): Pixels {
  const count = width * height;
  const data = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i++) {
    const offset = i * 4;
    data[offset] = (i * 29 + 11) % 256;
    data[offset + 1] = (i * 53 + 23) % 256;
    data[offset + 2] = (i * 71 + 37) % 256;
    data[offset + 3] = alphas ? alphas[i]! : 255;
  }
  return { width, height, data };
}

function makeMask(width: number, height: number, values: readonly number[]): Mask {
  return { width, height, values: new Uint8ClampedArray(values) };
}

function alphasOf(image: Pixels): number[] {
  const result: number[] = [];
  for (let i = 3; i < image.data.length; i += 4) result.push(image.data[i]!);
  return result;
}

function rgbOf(image: Pixels): number[] {
  const result: number[] = [];
  for (let i = 0; i < image.data.length; i += 4) {
    result.push(image.data[i]!, image.data[i + 1]!, image.data[i + 2]!);
  }
  return result;
}

it('scales alpha at origin zero, preserves hidden RGB and leaves both inputs untouched', () => {
  const image = makeLayer(2, 2, [255, 128, 64, 0]);
  const mask = makeMask(2, 2, [0, 128, 255, 255]);
  const imageSnapshot = image.data.slice();
  const maskSnapshot = mask.values.slice();

  const result = maskedLayer(image, { x: 0, y: 0 }, mask);

  expect(result.width).toBe(2);
  expect(result.height).toBe(2);
  expect(result.data).not.toBe(image.data);
  expect(alphasOf(result)).toEqual([0, 64, 64, 0]);
  expect(rgbOf(result)).toEqual(rgbOf(image));
  expect(image.data).toEqual(imageSnapshot);
  expect(mask.values).toEqual(maskSnapshot);
});

it('masks only the overlapping pixels for offset layers and zeros outside the mask', () => {
  const layer = makeLayer(3, 2);
  const mask = makeMask(2, 2, [10, 20, 30, 40]);

  const topRight = maskedLayer(layer, { x: -1, y: 1 }, mask);
  expect(topRight.width).toBe(3);
  expect(topRight.height).toBe(2);
  expect(topRight.data).not.toBe(layer.data);
  expect(alphasOf(topRight)).toEqual([
    0, 30, 40,
    0, 0, 0,
  ]);
  expect(rgbOf(topRight)).toEqual(rgbOf(layer));

  const bottomLeft = maskedLayer(layer, { x: 1, y: -1 }, mask);
  expect(bottomLeft.width).toBe(3);
  expect(bottomLeft.height).toBe(2);
  expect(bottomLeft.data).not.toBe(layer.data);
  expect(alphasOf(bottomLeft)).toEqual([
    0, 0, 0,
    20, 0, 0,
  ]);
  expect(rgbOf(bottomLeft)).toEqual(rgbOf(layer));
});

it('zeros all four border strips when the mask sits inside a larger layer', () => {
  const layer = makeLayer(4, 4);
  const mask = makeMask(2, 2, [50, 100, 150, 200]);

  const result = maskedLayer(layer, { x: -1, y: -1 }, mask);

  expect(result.width).toBe(4);
  expect(result.height).toBe(4);
  expect(alphasOf(result)).toEqual([
    0, 0, 0, 0,
    0, 50, 100, 0,
    0, 150, 200, 0,
    0, 0, 0, 0,
  ]);
  expect(rgbOf(result)).toEqual(rgbOf(layer));
});

it('returns hidden pixels with preserved RGB and layer dimensions when there is no overlap', () => {
  const layer = makeLayer(3, 2, [255, 200, 150, 100, 50, 10]);
  const fullMask = rectangle(2, 2, { x: 0, y: 0, width: 2, height: 2 });

  for (const origin of [
    { x: -3, y: 0 },
    { x: 2, y: 0 },
    { x: 0, y: -2 },
    { x: 0, y: 2 },
  ]) {
    const result = maskedLayer(layer, origin, fullMask);
    expect(result.width).toBe(3);
    expect(result.height).toBe(2);
    expect(result.data).not.toBe(layer.data);
    expect(alphasOf(result)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(rgbOf(result)).toEqual(rgbOf(layer));
  }
});

it('preserves all pixel values in a separate buffer under full coverage', () => {
  const layer = makeLayer(3, 2, [0, 64, 128, 192, 255, 42]);
  const mask = rectangle(5, 4, { x: 0, y: 0, width: 5, height: 4 });

  const result = maskedLayer(layer, { x: 1, y: 1 }, mask);

  expect(result.width).toBe(3);
  expect(result.height).toBe(2);
  expect(result.data).not.toBe(layer.data);
  expect(result.data).toEqual(layer.data);
});

it('supports inverted masks for the opposite selection while keeping off-mask pixels hidden', () => {
  const layer = makeLayer(3, 2);
  const selection = makeMask(2, 2, [255, 100, 0, 200]);
  const opposite = invert(selection);

  const forward = maskedLayer(layer, { x: 0, y: 0 }, selection);
  const inverted = maskedLayer(layer, { x: 0, y: 0 }, opposite);

  expect(alphasOf(forward)).toEqual([
    255, 100, 0,
    0, 200, 0,
  ]);
  expect(alphasOf(inverted)).toEqual([
    0, 155, 0,
    255, 55, 0,
  ]);
  expect(rgbOf(inverted)).toEqual(rgbOf(layer));
});

it('can be applied twice independently to the same original with separate storage', () => {
  const original = makeLayer(3, 2, [255, 255, 128, 128, 64, 0]);
  const snapshot = original.data.slice();
  const leftHalf = rectangle(3, 2, { x: 0, y: 0, width: 1, height: 2 });
  const rightHalf = rectangle(3, 2, { x: 2, y: 0, width: 1, height: 2 });

  const first = maskedLayer(original, { x: 0, y: 0 }, leftHalf);
  const second = maskedLayer(original, { x: 0, y: 0 }, rightHalf);

  expect(alphasOf(first)).toEqual([255, 0, 0, 128, 0, 0]);
  expect(alphasOf(second)).toEqual([0, 0, 128, 0, 0, 0]);
  expect(first.data).not.toBe(original.data);
  expect(second.data).not.toBe(original.data);
  expect(first.data).not.toBe(second.data);

  first.data[0] = (first.data[0]! + 1) % 256;
  expect(original.data).toEqual(snapshot);
  expect(second.data[0]).toBe(snapshot[0]);
});
