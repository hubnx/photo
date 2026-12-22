import { expect, it } from 'vitest';
import type { Pixels } from '../adjust';
import { dropShadow, outerGlow, stroke } from './index';

const red = [255, 0, 0, 255];
const black = [0, 0, 0] as const;
const blue = [0, 0, 255] as const;

function square(): Pixels {
  return { width: 4, height: 4, data: new Uint8ClampedArray(Array(16).fill(red).flat()) };
}

function pixel(image: Pixels, x: number, y: number) {
  const i = (y * image.width + x) * 4;
  return [...image.data.slice(i, i + 4)];
}

function expectRedSquare(image: Pixels, start: number, size: number) {
  for (let y = start; y < start + size; y++) {
    for (let x = start; x < start + size; x++) expect(pixel(image, x, y)).toEqual(red);
  }
}

it('keeps the layer above a half-opacity shadow shifted down and right', () => {
  const result = dropShadow(square(), { offsetX: 3, offsetY: 2, blur: 0, colour: black, opacity: 0.5 });
  expect(result).toMatchObject({ offsetX: 0, offsetY: 0, image: { width: 7, height: 6 } });
  expectRedSquare(result.image, 0, 4);
  expect(pixel(result.image, 4, 4)).toEqual([0, 0, 0, 128]);
});

it('leaves room for the blur beyond a shadow shifted up and left', () => {
  const result = dropShadow(square(), { offsetX: -4, offsetY: -3, blur: 1, colour: black });
  expect(result).toMatchObject({ offsetX: 7, offsetY: 6, image: { width: 11, height: 10 } });
  const { image } = result;
  expect(pixel(image, 7, 6)).toEqual(red);
  for (const [x, y] of [[2, 4], [4, 2], [7, 4], [4, 7]] as const) {
    const alpha = pixel(image, x, y)[3];
    expect(alpha).toBeGreaterThan(0);
    expect(alpha).toBeLessThan(255);
  }
  expect(pixel(image, 0, 4)[3]).toBe(0);
  expect(pixel(image, 4, 0)[3]).toBe(0);
});

it('centres the glow behind the square with a halo on all four sides', () => {
  const result = outerGlow(square(), { blur: 2, colour: black, opacity: 1 });
  expect(result).toMatchObject({ offsetX: 6, offsetY: 6, image: { width: 16, height: 16 } });
  expectRedSquare(result.image, 6, 4);
  for (const [x, y] of [[5, 7], [10, 7], [7, 5], [7, 10]] as const) {
    expect(pixel(result.image, x, y)[3]).toBeGreaterThan(0);
  }
});

it('spreads only the visible shape and rounds the shadow displacement', () => {
  const layer = { width: 2, height: 1, data: new Uint8ClampedArray([...red, 255, 0, 0, 0]) };
  const { image } = dropShadow(layer, { offsetX: 1.7, offsetY: 0, spread: 1, blur: 0, colour: blue });
  expect(pixel(image, 1, 1)).toEqual([...blue, 255]);
  expect(pixel(image, 3, 1)).toEqual([...blue, 255]);
  expect(pixel(image, 4, 1)[3]).toBe(0);
});

it('paints an outside stroke with round corners and leaves the square intact', () => {
  const result = stroke(square(), { width: 2, position: 'outside', colour: blue });
  expect(result).toMatchObject({ offsetX: 2, offsetY: 2, image: { width: 8, height: 8 } });
  const { image } = result;
  expectRedSquare(image, 2, 4);
  for (const i of [0, 1, 6, 7]) {
    expect(pixel(image, i, 4)).toEqual([...blue, 255]);
    expect(pixel(image, 4, i)).toEqual([...blue, 255]);
  }
  expect(pixel(image, 0, 0)[3]).toBe(0);
  expect(pixel(image, 1, 1)).toEqual([...blue, 255]);
});

it('strokes the full perimeter inside a layer that fills the canvas', () => {
  const result = stroke(square(), { width: 1, position: 'inside', colour: [0, 255, 0] });
  expect(result).toMatchObject({ offsetX: 0, offsetY: 0, image: { width: 4, height: 4 } });
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      const edge = x === 0 || x === 3 || y === 0 || y === 3;
      expect(pixel(result.image, x, y)).toEqual(edge ? [0, 255, 0, 255] : red);
    }
  }
});

it('splits a centred stroke evenly across the edge', () => {
  const result = stroke(square(), { width: 2, position: 'centre', colour: [255, 255, 255] });
  expect(result).toMatchObject({ offsetX: 1, offsetY: 1, image: { width: 6, height: 6 } });
  expectRedSquare(result.image, 2, 2);
  expect(pixel(result.image, 1, 2)).toEqual([255, 255, 255, 255]);
  expect(pixel(result.image, 0, 2)).toEqual([255, 255, 255, 255]);
  expect(pixel(result.image, 0, 0)[3]).toBe(0);
});

it('blends translucent pixels in straight RGBA with glow behind and inside stroke above', () => {
  const layer = { width: 1, height: 1, data: new Uint8ClampedArray([255, 0, 0, 128]) };
  const original = layer.data.slice();
  const glow = outerGlow(layer, { blur: 0, colour: blue });
  const inside = stroke(layer, { width: 1, position: 'inside', colour: blue });
  expect(pixel(glow.image, 0, 0)).toEqual([170, 0, 85, 192]);
  expect(pixel(inside.image, 0, 0)).toEqual([85, 0, 170, 192]);
  expect(layer.data).toEqual(original);
});

it('returns independent copies without padding for styles that paint nothing', () => {
  const layer = square();
  const shadow = { offsetX: -3, offsetY: 2, blur: 2, colour: black, opacity: 0 };
  for (const result of [
    dropShadow(layer, shadow),
    outerGlow(layer, { blur: 2, colour: black, opacity: 0 }),
    stroke(layer, { position: 'outside', width: 2, colour: blue, opacity: 0 }),
    stroke(layer, { position: 'outside', width: 0, colour: blue }),
  ]) {
    expect(result).toEqual({ image: square(), offsetX: 0, offsetY: 0 });
    expect(result.image).not.toBe(layer);
    expect(result.image.data.buffer).not.toBe(layer.data.buffer);
  }
  expect(layer).toEqual(square());
});
