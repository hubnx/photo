import { expect, it } from 'vitest';
import type { Pixels } from '../adjust';
import { revealBounds, revealLayer, trim, trimBounds } from './index';

type Rgba = readonly [number, number, number, number];

function solid(width: number, height: number, colour: Rgba): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = colour[0];
    data[i + 1] = colour[1];
    data[i + 2] = colour[2];
    data[i + 3] = colour[3];
  }
  return { width, height, data };
}

function setPixel(image: Pixels, x: number, y: number, colour: Rgba) {
  const offset = (y * image.width + x) * 4;
  image.data[offset] = colour[0];
  image.data[offset + 1] = colour[1];
  image.data[offset + 2] = colour[2];
  image.data[offset + 3] = colour[3];
}

function getPixel(image: Pixels, x: number, y: number): Rgba {
  const offset = (y * image.width + x) * 4;
  return [
    image.data[offset]!,
    image.data[offset + 1]!,
    image.data[offset + 2]!,
    image.data[offset + 3]!,
  ];
}

it('trims transparent borders around an opaque block without mutating input', () => {
  const image = solid(6, 5, [0, 0, 0, 0]);
  setPixel(image, 2, 1, [10, 20, 30, 255]);
  setPixel(image, 3, 1, [40, 50, 60, 255]);
  setPixel(image, 2, 2, [70, 80, 90, 255]);
  setPixel(image, 3, 2, [100, 110, 120, 255]);
  const snapshot = image.data.slice();

  const result = trim(image, { basedOn: 'transparent' });
  expect(result).not.toBeNull();
  expect(result!.bounds).toEqual({ x: 2, y: 1, width: 2, height: 2 });
  expect(result!.image.width).toBe(2);
  expect(result!.image.height).toBe(2);
  expect(getPixel(result!.image, 0, 0)).toEqual([10, 20, 30, 255]);
  expect(getPixel(result!.image, 1, 0)).toEqual([40, 50, 60, 255]);
  expect(getPixel(result!.image, 0, 1)).toEqual([70, 80, 90, 255]);
  expect(getPixel(result!.image, 1, 1)).toEqual([100, 110, 120, 255]);
  expect(image.data).toEqual(snapshot);
});

it('trims near-transparent borders inclusively up to tolerance', () => {
  const image = solid(5, 5, [200, 100, 50, 10]);
  setPixel(image, 1, 2, [200, 100, 50, 11]);
  setPixel(image, 3, 3, [200, 100, 50, 255]);

  const result = trim(image, { basedOn: 'transparent', tolerance: 10 });
  expect(result?.bounds).toEqual({ x: 1, y: 2, width: 3, height: 2 });
  expect(getPixel(result!.image, 0, 0)).toEqual([200, 100, 50, 11]);
  expect(getPixel(result!.image, 2, 1)).toEqual([200, 100, 50, 255]);
});

it('trims top-left, bottom-right, and explicit colour borders with tolerance', () => {
  // Noisy white border (250..255) around a 2x2 coloured centre.
  const noisyWhite = solid(4, 4, [255, 255, 255, 255]);
  setPixel(noisyWhite, 1, 0, [250, 252, 254, 255]);
  setPixel(noisyWhite, 0, 3, [255, 250, 251, 255]);
  setPixel(noisyWhite, 3, 2, [251, 253, 250, 255]);
  setPixel(noisyWhite, 1, 1, [20, 180, 90, 255]);
  setPixel(noisyWhite, 2, 2, [200, 40, 60, 255]);
  expect(trim(noisyWhite, { basedOn: 'top-left', tolerance: 5 })?.bounds).toEqual({
    x: 1, y: 1, width: 2, height: 2,
  });

  // Bottom-right corner is green; top-left is red so only bottom-right border is trimmed.
  const cornerCheck = solid(4, 3, [0, 200, 0, 255]);
  setPixel(cornerCheck, 0, 0, [220, 0, 0, 255]);
  setPixel(cornerCheck, 1, 1, [0, 0, 220, 255]);
  expect(trim(cornerCheck, { basedOn: 'bottom-right' })?.bounds).toEqual({
    x: 0, y: 0, width: 2, height: 2,
  });

  // Explicit blue colour trims only blue borders and preserves green border on the right.
  const blueBorder = solid(4, 3, [0, 0, 255, 255]);
  setPixel(blueBorder, 1, 1, [255, 255, 0, 255]);
  setPixel(blueBorder, 3, 1, [0, 255, 0, 255]);
  expect(trim(blueBorder, { basedOn: { colour: [0, 0, 255] } })?.bounds).toEqual({
    x: 1, y: 1, width: 3, height: 1,
  });
});

it('returns null when every pixel is trimmable or the image is empty', () => {
  const transparent = solid(4, 3, [0, 0, 0, 0]);
  expect(trimBounds(transparent, { basedOn: 'transparent' })).toBeNull();
  expect(trim(transparent, { basedOn: 'transparent' })).toBeNull();

  const uniform = solid(4, 3, [120, 140, 160, 255]);
  expect(trimBounds(uniform, { basedOn: 'top-left' })).toBeNull();
  expect(trim(uniform, { basedOn: 'bottom-right' })).toBeNull();
  expect(trim(uniform, { basedOn: { colour: [120, 140, 160] } })).toBeNull();

  const empty: Pixels = { width: 0, height: 0, data: new Uint8ClampedArray(0) };
  expect(trimBounds(empty, { basedOn: 'transparent' })).toBeNull();
  expect(trim(empty, { basedOn: 'transparent' })).toBeNull();
});

it('expands canvas bounds in revealBounds without ever shrinking', () => {
  const canvas = { width: 100, height: 80 };
  expect(revealBounds(canvas, [{ x: 10, y: 10, width: 20, height: 20 }])).toEqual({
    x: 0, y: 0, width: 100, height: 80,
  });

  expect(revealBounds(canvas, [
    { x: -20, y: 10, width: 50, height: 40 },
    { x: 70, y: 50, width: 60, height: 50 },
  ])).toEqual({
    x: -20, y: 0, width: 150, height: 100,
  });

  // Empty placements do not expand the canvas, and fractional placements use floor/ceil.
  expect(revealBounds(canvas, [
    { x: -50, y: -50, width: 0, height: 20 },
    { x: -0.2, y: 79.3, width: 10, height: 1 },
  ])).toEqual({
    x: -1, y: 0, width: 101, height: 81,
  });
});

it('reveals a shifted layer onto an expanded transparent canvas without mutating it', () => {
  const red: Rgba = [255, 0, 0, 255];
  const transparent: Rgba = [0, 0, 0, 0];
  const layer = solid(2, 2, red);
  const snapshot = layer.data.slice();

  const { image, bounds } = revealLayer({ width: 4, height: 4 }, layer, { x: -2, y: 3 });
  expect(bounds).toEqual({ x: -2, y: 0, width: 6, height: 5 });
  expect(image.width).toBe(6);
  expect(image.height).toBe(5);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const insideLayer = x <= 1 && y >= 3 && y <= 4;
      expect(getPixel(image, x, y)).toEqual(insideLayer ? red : transparent);
    }
  }
  expect(layer.data).toEqual(snapshot);
});
